import { openDB, type IDBPDatabase } from 'idb';
import { create } from 'zustand';
import { isoDate } from '@/domain/templates';
import { platform } from '@/platform';
import { exportEntry } from './actions';
import { useApp } from './app-store';
import { textHash } from './disk-links';
import { editorActions } from './editor-store';
import { writeZip } from './exporter';
import { canWatchFolders } from './folder-sync';
import { BACKUP_FOLDER } from './importer';
import { ownership } from './ownership';
import { prefs } from './prefs';
import { useSettings } from './settings-store';
import { toast, toastError } from './toast-store';
import type { Workspace } from './workspace';

/**
 * Automatic daily backup: a plain zip of the open workspace, written outside the browser's
 * own storage, on every day something changed.
 *
 * - Chrome and Edge write to a folder the person picks once (File System Access API). The
 *   browser may want a click after a restart; until then the status says backups are paused.
 * - The desktop app writes to `Documents/My Doc backups` without asking.
 * - Other browsers and the phone apps can't write files on their own: they get a weekly
 *   reminder to download a backup, only when something changed.
 *
 * A backup never overwrites another one, and old ones are thinned out only after a new one
 * is safely written. `restoreBackup` in actions.ts opens one as a new workspace.
 */

export interface BackupInfo {
  /** The last automatic backup, and what the workspace looked like then. */
  at?: number;
  file?: string;
  size?: number;
  print?: number;
  /** Files that could not be read, so they are not in it. */
  missing?: string[];
  /** The last time the workspace was exported by hand. */
  exportedAt?: number;
  exportedPrint?: number;
}

interface BackupState {
  /** Name of the chosen folder; null while automatic backup is off. */
  folder: string | null;
  state: 'idle' | 'running' | 'needs-permission' | 'error';
  error?: string;
  /** About the open workspace. */
  info: BackupInfo;
}

export const useBackup = create<BackupState>(() => ({ folder: null, state: 'idle', info: {} }));
const set = useBackup.setState;

/** Where backups go: a folder handle in the browser, a fixed folder in the desktop app. */
export interface BackupTarget {
  list(): Promise<{ name: string; size: number }[]>;
  /** Starts a file; nothing under `name` counts until `close` resolves. */
  open(name: string): Promise<{
    write(chunk: Uint8Array<ArrayBuffer>): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
  }>;
  remove(name: string): Promise<void>;
}

interface DirHandle extends FileSystemDirectoryHandle {
  queryPermission?(d: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(d: { mode: 'readwrite' }): Promise<PermissionState>;
}

const DAY = 86_400_000;
const REMIND_AFTER = 7 * DAY;
const FIRST_CHECK_MS = 30_000;
const CHECK_MS = 5 * 60_000;
/** Wait after a failure, so a full disk isn't hammered with a big zip every few minutes. */
const RETRY_MS = 60 * 60_000;
const KEEP_DAYS = 7;
const KEEP_MONTHS = 12;

const DB = 'mydoc-backups';
const STORE = 'records';
let dbPromise: Promise<IDBPDatabase> | null = null;
const db = () =>
  (dbPromise ??= openDB(DB, 1, {
    upgrade(d) {
      d.createObjectStore(STORE);
    },
  }));

let picked: DirHandle | null = null;
let running = false;
let retryAt = 0;
const told = new Set<string>();

/** Whether this browser or app can write backups by itself. */
export const canBackUpAutomatically = () => platform === 'desktop' || canWatchFolders();

const workspace = () => useApp.getState().session?.workspace;

/** Changes whenever a file is added, edited, renamed, moved, trashed or restored. */
export function fingerprint(ws: Workspace): number {
  return textHash(
    ws.tree
      .liveEntries()
      .map((e) => `${e.id}|${e.parentId}|${e.name}|${e.updatedAt}|${e.size}`)
      .sort()
      .join('\n'),
  );
}

const shortId = (ws: Workspace) => ws.id.replace(/[^a-z0-9]/gi, '').slice(0, 8);

/** The workspace id is in the name: after losing site data, a new "My Workspace" is another one. */
function fileName(ws: Workspace, now: Date): string {
  const name = ws.name
    // A leading dot would make a hidden file, which the desktop app may not write.
    .replace(/^\.+|[<>:"/\\|?*]/g, '-')
    .slice(0, 80)
    .trim();
  const time = now.toTimeString().slice(0, 8).replace(/:/g, '');
  return `${name} (${shortId(ws)}) ${isoDate(now)} ${time}.zip`;
}

/**
 * Which backups of a workspace to delete: all but the newest of each of the last 7 backup
 * days and of each of the last 12 months. Files that aren't ours never match.
 */
export function expired(names: string[], id: string): string[] {
  const pattern = new RegExp(`\\(${id}\\) ((\\d{4}-\\d\\d)-\\d\\d) (\\d{6})\\.zip$`);
  const mine = names
    .flatMap((name) => {
      const m = pattern.exec(name);
      return m ? [{ name, day: m[1]!, month: m[2]!, key: m[1]! + m[3]! }] : [];
    })
    .sort((a, b) => (a.key < b.key ? 1 : -1));
  const days = new Set<string>();
  const months = new Set<string>();
  return mine
    .filter(({ day, month }) => {
      const keepDay = !days.has(day) && days.size < KEEP_DAYS;
      const keepMonth = !months.has(month) && months.size < KEEP_MONTHS;
      days.add(day);
      months.add(month);
      return !keepDay && !keepMonth;
    })
    .map((f) => f.name);
}

function folderTarget(root: DirHandle): BackupTarget {
  // Picking the backup folder itself again must not nest a second one inside it.
  const dir = async () =>
    root.name === BACKUP_FOLDER ? root : root.getDirectoryHandle(BACKUP_FOLDER, { create: true });
  return {
    async list() {
      const out = [];
      for await (const h of (await dir()).values())
        if (h.kind === 'file' && h.name.endsWith('.zip'))
          out.push({ name: h.name, size: (await h.getFile()).size });
      return out;
    },
    async open(name) {
      const d = await dir();
      const out = await (await d.getFileHandle(name, { create: true })).createWritable();
      return {
        write: (chunk) => out.write(chunk),
        close: () => out.close(),
        async abort() {
          await out.abort().catch(() => {});
          await d.removeEntry(name);
        },
      };
    },
    remove: async (name) => (await dir()).removeEntry(name),
  };
}

async function target(): Promise<BackupTarget> {
  if (platform === 'desktop') return (await import('@/platform/desktop')).backupTarget;
  return folderTarget(picked!);
}

async function allowed(ask: boolean): Promise<boolean> {
  if (platform === 'desktop') return true;
  if (!picked) return false;
  try {
    const how = ask ? picked.requestPermission : picked.queryPermission;
    return !how || (await how.call(picked, { mode: 'readwrite' })) === 'granted';
  } catch {
    // requestPermission throws without a click.
    return false;
  }
}

async function saveInfo(id: string, info: BackupInfo) {
  await (await db()).put(STORE, info, `ws:${id}`);
  if (workspace()?.id === id) set({ info });
}

function describe(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotFoundError') return 'The backup folder was moved or deleted. Choose it again.';
  if (name === 'QuotaExceededError') return 'The disk is full.';
  if (name === 'NotAllowedError' || name === 'NoModificationAllowedError')
    return 'My Doc is not allowed to write to the backup folder.';
  // The desktop app's file errors are plain strings.
  return err instanceof Error ? err.message : String(err);
}

/** Backs up the open workspace. Without `force`, does nothing if nothing changed. */
async function backUp(force: boolean): Promise<void> {
  const ws = workspace();
  if (!ws || running || !ownership.isOwner) return;
  running = true;
  set({ state: 'running', error: undefined });
  try {
    await editorActions.flushAll();
    const to = await target();
    const before = ((await (await db()).get(STORE, `ws:${ws.id}`)) as BackupInfo | undefined) ?? {};
    const print = fingerprint(ws);
    const drafts = editorActions.drafts();
    if (!force && before.print === print && !editorActions.hasUnsaved()) {
      const there = (await to.list()).some((f) => f.name === before.file && f.size === before.size);
      if (there) return set({ state: 'idle' });
    }

    const now = new Date();
    const file = fileName(ws, now);
    const out = await to.open(file);
    let result;
    try {
      result = await writeZip(ws, null, drafts, (chunk) => out.write(chunk));
      if (result.missing.length && !result.items)
        throw new Error('None of the files could be read.');
      await out.close();
    } catch (err) {
      await out.abort().catch(() => {});
      throw err;
    }
    const written = await to.list();
    if (written.find((f) => f.name === file)?.size !== result.bytes) {
      await to.remove(file).catch(() => {});
      throw new Error('The backup file was not complete on disk.');
    }

    await saveInfo(ws.id, {
      ...before,
      at: now.getTime(),
      file,
      size: result.bytes,
      print,
      missing: result.missing,
    });
    set({ state: 'idle' });
    // Files that just became unreadable may only be left in an older backup: keep them all.
    if (result.missing.every((path) => before.missing?.includes(path))) {
      // An empty file is what a closed tab leaves behind; it must not count as that day's backup.
      const empty = written.filter((f) => !f.size).map((f) => f.name);
      const good = written.filter((f) => f.size).map((f) => f.name);
      const own = empty.filter((n) => n.includes(`(${shortId(ws)}) `));
      // Never the one just written, which sorts as older if the clock was set back.
      for (const name of [...own, ...expired(good, shortId(ws))])
        if (name !== file) await to.remove(name).catch(() => {});
    }
  } catch (err) {
    console.error('Backup failed', err);
    retryAt = Date.now() + RETRY_MS;
    // The person switched workspace meanwhile: that one gets its own turn.
    if (workspace() !== ws) set({ state: 'idle' });
    else set({ state: 'error', error: describe(err) });
  } finally {
    running = false;
  }
}

/** Says something once per session: the status on Home and in Settings stays. */
function tell(key: string, show: () => void) {
  if (told.has(key)) return;
  told.add(key);
  show();
}

const REMINDED = 'mydoc:backup-reminded';

function remind(ws: Workspace, info: BackupInfo) {
  if (!useSettings.getState().backupReminders) return;
  const last = Math.max(info.at ?? 0, info.exportedAt ?? 0, ws.store.info.createdAt);
  const now = Date.now();
  if (now - last < REMIND_AFTER || now - prefs.get(REMINDED, 0) < REMIND_AFTER) return;
  const print = fingerprint(ws);
  if (print === info.exportedPrint || print === info.print) return;
  prefs.set(REMINDED, now);
  const auto = canBackUpAutomatically();
  toast({
    message: 'Your documents have no recent backup.',
    detail: auto
      ? 'My Doc can save a copy every day by itself.'
      : 'Download a copy, so you still have your files if this device or browser loses them.',
    action: auto
      ? { label: 'Set up', run: () => void backup.setUp() }
      : { label: 'Download', run: () => void exportEntry(null, 'zip') },
    duration: 20_000,
  });
}

async function check() {
  const ws = workspace();
  if (!ws || running || !ownership.isOwner || useApp.getState().phase !== 'ready') return;
  const { folder, info, state } = useBackup.getState();
  if (!folder) return remind(ws, info);
  if (!(await allowed(false))) {
    set({ state: 'needs-permission' });
    tell('permission', () =>
      toast({
        message: 'Daily backup is paused.',
        detail: `The browser needs your OK to write to "${folder}" again.`,
        action: { label: 'Allow', run: () => void backup.now() },
        duration: 20_000,
      }),
    );
    return;
  }
  if (state === 'needs-permission') set({ state: 'idle' });
  if (Date.now() < retryAt) return;
  if (info.at && isoDate(new Date(info.at)) === isoDate(new Date())) return;
  await backUp(false);
  if (useBackup.getState().state === 'error')
    tell('error', () =>
      toast({
        message: 'The daily backup failed.',
        detail: useBackup.getState().error,
        tone: 'error',
        action: { label: 'Try again', run: () => void backup.now() },
        duration: 20_000,
      }),
    );
}

export const backup = {
  /** Loads the settings for the open workspace and checks from time to time. Returns a stop function. */
  watch(): () => void {
    let stopped = false;
    const id = workspace()?.id;
    set({ folder: null, state: 'idle', error: undefined, info: {} });
    retryAt = 0;
    void (async () => {
      const store = await db();
      const [where, info] = await Promise.all([
        store.get(STORE, 'folder') as Promise<DirHandle | true | undefined>,
        store.get(STORE, `ws:${id}`) as Promise<BackupInfo | undefined>,
      ]);
      if (stopped) return;
      picked = where && where !== true ? where : null;
      set({ info: info ?? {} });
      if (!where) return;
      set({ folder: picked?.name ?? BACKUP_FOLDER });
      if (!(await allowed(false)) && !stopped) set({ state: 'needs-permission' });
    })().catch((err) => console.error('Backup settings could not be read', err));
    // Not at once: opening the app comes first.
    const first = setTimeout(() => void check(), FIRST_CHECK_MS);
    const timer = setInterval(() => void check(), CHECK_MS);
    return () => {
      stopped = true;
      clearTimeout(first);
      clearInterval(timer);
    };
  },

  /** Turns automatic backup on (asking for a folder in the browser) and makes the first one. Needs a click. */
  async setUp(): Promise<void> {
    try {
      let where: DirHandle | true = true;
      if (platform !== 'desktop') {
        where = await (
          window as unknown as {
            showDirectoryPicker(o: object): Promise<DirHandle>;
          }
        ).showDirectoryPicker({ mode: 'readwrite', id: 'mydoc-backup', startIn: 'documents' });
        picked = where;
      }
      await (await db()).put(STORE, where, 'folder');
      set({ folder: picked?.name ?? BACKUP_FOLDER, state: 'idle', error: undefined });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError'))
        toastError('Unable to use this folder for backups.', err);
      return;
    }
    await backup.now();
  },

  /** Backs up now, asking for permission first if the browser wants it. Needs a click. */
  async now(): Promise<void> {
    if (running) return;
    if (!(await allowed(true))) return set({ state: 'needs-permission' });
    await backUp(true);
    const { state, error, folder } = useBackup.getState();
    if (state === 'error') toast({ message: 'The backup failed.', detail: error, tone: 'error' });
    else if (state === 'idle') toast({ message: `Backed up to "${folder}".`, tone: 'success' });
  },

  async turnOff(): Promise<void> {
    picked = null;
    await (await db()).delete(STORE, 'folder');
    set({ folder: null, state: 'idle', error: undefined });
  },

  /** The person exported the whole workspace by hand: no reminder needed for a while. */
  async exported(ws: Workspace): Promise<void> {
    const cur = ((await (await db()).get(STORE, `ws:${ws.id}`)) as BackupInfo | undefined) ?? {};
    await saveInfo(ws.id, {
      ...cur,
      exportedAt: Date.now(),
      exportedPrint: fingerprint(ws),
    });
  },
};
