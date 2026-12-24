import { openDB, type IDBPDatabase } from 'idb';
import { create } from 'zustand';
import type { EntryId } from '@/domain/types';
import { sanitizeName } from '@/domain/names';
import { useApp } from './app-store';
import { MAX_ASK, inChunks, orTimeout, reacher } from './disk-batch';
import { confirmGone, diskLinks, isGone } from './disk-links';
import { useSettings } from './settings-store';
import {
  IGNORED_SEGMENTS,
  UNREADABLE_REASON,
  importItems,
  itemFromFileHandle,
  type ImportItem,
} from './importer';
import { dialogs } from './dialog-store';
import { pendingFor, push } from './folder-push';
import { toast, toastError } from './toast-store';

/**
 * Links between workspace folders and the folders on the user's computer they were
 * imported from (File System Access API: Chrome, Edge, the Windows desktop app). A linked
 * folder is rescanned when the window regains focus and every minute while it is open;
 * files that appeared on disk since are imported into the folder. Files removed on disk are
 * never deleted silently: `disk-links` marks them missing and `disk-removed` asks.
 * Changes to files that are already imported are handled by `disk-links`. In a folder synced
 * both ways (`since` is set) `folder-push` then makes the disk follow what changed here: new
 * files, renames, moves and deletions.
 *
 * A folder with "Sync folder in real time" on (per folder, or the global default in
 * Settings) is rescanned every few seconds instead, and as soon as the browser reports a
 * change where `FileSystemObserver` exists. A scan that takes long is repeated less often.
 *
 * Elsewhere (no folder handles) there is no link; import the folder again to add files.
 */

export type FolderLinkState =
  | 'idle'
  | 'syncing'
  | 'needs-permission'
  | 'error'
  /** The folder was deleted (or moved away) on disk; the person decides what happens to it. */
  | 'missing';

export interface FolderLink {
  /** Folder name on disk. */
  name: string;
  /** Rescan automatically (on focus and every minute). "Sync now" always works. */
  watch: boolean;
  /** Real-time sync chosen for this folder; undefined follows the global default. */
  live?: boolean;
  state: FolderLinkState;
  error?: string;
  lastSync?: number;
  /** Changes made here also go to the folder on disk. */
  twoWay?: boolean;
  /** Documents that could not be saved to disk, because another file has their name there. */
  unsent?: string[];
}

export const useFolderLinks = create<{ links: Record<EntryId, FolderLink> }>(() => ({
  links: {},
}));

export interface FolderSyncResult {
  added: number;
  /** Already imported files that had changed on disk. */
  updated: number;
  skipped: number;
  /** Files made, moved or deleted on disk. */
  sent: number;
}

interface DirHandle extends FileSystemDirectoryHandle {
  queryPermission?(d: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission?(d: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
}

interface Record_ {
  handle: DirHandle;
  watch: boolean;
  live?: boolean;
  /** Paths (relative to the folder) already looked at: a file deleted in My Doc isn't re-added. */
  seen: string[];
  lastSync?: number;
  /**
   * When sync in both directions began. Missing on folders linked before it existed: those
   * wait for the person's answer (`offerTwoWay`), because it changes files on their disk.
   */
  since?: number;
  /** The person was asked and prefers one direction. */
  declined?: boolean;
  /** Documents deleted on disk that the person chose to keep here only. */
  localOnly?: EntryId[];
}

const DB = 'mydoc-folder-links';
const STORE = 'links';
export const FOLDER_POLL_MS = 60_000;
/** Rescan interval of a live folder, and while a change observer watches it. */
export const LIVE_POLL_MS = 5_000;
const OBSERVED_POLL_MS = 30_000;
const FOCUS_MS = 10_000;

const records = new Map<EntryId, Record_>();
/** Folders with a permission prompt open, so a click can't stack a second one. */
const asking = new Set<EntryId>();
const running = new Set<EntryId>();
/** How long the last scan of each folder took, to space out scans of big folders. */
const cost = new Map<EntryId, number>();
const tried = new Map<EntryId, number>();

interface Observer {
  observe(h: FileSystemDirectoryHandle, o?: { recursive?: boolean }): Promise<void>;
  disconnect(): void;
}
const observers = new Map<EntryId, Observer>();
const changed = new Map<EntryId, ReturnType<typeof setTimeout>>();
let workspaceId: string | null = null;
let dbPromise: Promise<IDBPDatabase> | null = null;

const db = () =>
  (dbPromise ??= openDB(DB, 1, {
    upgrade(d) {
      d.createObjectStore(STORE);
    },
  }));
const key = (id: EntryId) => `${workspaceId}:${id}`;

/** Whether this browser can keep a handle to a folder on disk. */
export function canWatchFolders(): boolean {
  return typeof window !== 'undefined' && 'showDirectoryPicker' in window;
}

function setLink(id: EntryId, link: FolderLink | null) {
  useFolderLinks.setState((s) => {
    const links = { ...s.links };
    if (link) links[id] = link;
    else delete links[id];
    return { links };
  });
}

function patch(id: EntryId, p: Partial<FolderLink>) {
  const cur = useFolderLinks.getState().links[id];
  if (cur) setLink(id, { ...cur, ...p });
}

async function persist(id: EntryId) {
  const rec = records.get(id);
  if (!rec || !workspaceId) return;
  try {
    await (await db()).put(STORE, rec, key(id));
  } catch {
    /* the link still works until reload */
  }
}

/** Every file under a folder on disk, with its path relative to the folder. */
export async function listFolder(
  dir: FileSystemDirectoryHandle,
): Promise<{ path: string; handle: FileSystemFileHandle }[]> {
  const out: { path: string; handle: FileSystemFileHandle }[] = [];
  const walk = async (d: DirHandle, prefix: string) => {
    for await (const child of d.values()) {
      // `.crswap` is what the browser itself writes next to a file while saving it.
      if (IGNORED_SEGMENTS.has(child.name) || child.name.endsWith('.crswap')) continue;
      if (child.kind === 'file') out.push({ path: prefix + child.name, handle: child as never });
      else await walk(child as DirHandle, `${prefix}${child.name}/`);
    }
  };
  await walk(dir as DirHandle, '');
  return out;
}

async function granted(
  h: DirHandle,
  ask: boolean,
  mode: 'read' | 'readwrite' = 'read',
): Promise<boolean> {
  try {
    // A prompt nobody answers must not hold the app: stop waiting after a while.
    if (ask && h.requestPermission)
      return (await orTimeout(h.requestPermission({ mode }))) === 'granted';
    if (h.queryPermission) return (await h.queryPermission({ mode })) === 'granted';
    return true;
  } catch {
    // requestPermission throws without a user gesture.
    return false;
  }
}

function describe(err: unknown): string {
  if (err instanceof DOMException && err.name === 'NotFoundError')
    return 'The folder was moved or deleted on disk.';
  return err instanceof Error ? err.message : 'Unable to read the folder.';
}

/**
 * Imports the files that are new on disk into a linked folder. Returns null when nothing
 * could be scanned (no permission yet, folder gone, or a scan is already running).
 */
async function sync(
  id: EntryId,
  ask: boolean,
  /** Something changed here: files on disk that are already linked aren't read again. */
  sendOnly = false,
): Promise<FolderSyncResult | null> {
  const rec = records.get(id);
  const ws = useApp.getState().session?.workspace;
  if (!rec || !ws || running.has(id)) return null;
  if (!ws.get(id) || ws.tree.isTrashed(id)) return null;
  running.add(id);
  const started = Date.now();
  tried.set(id, started);
  patch(id, { state: 'syncing', error: undefined });
  try {
    // Asking covers writing too, so the linked files inside need no prompt of their own.
    if (!(await granted(rec.handle, ask, ask ? 'readwrite' : 'read'))) {
      patch(id, { state: 'needs-permission' });
      return null;
    }
    const listing = await listFolder(rec.handle);

    // Files already imported that changed on disk since.
    let updated = 0;
    const linked = sendOnly
      ? []
      : diskLinks.linkedIds().filter((f) => ws.tree.isWithin(f, id) && !ws.tree.isTrashed(f));
    for (let i = 0; i < linked.length; i += 8)
      updated += (await Promise.all(linked.slice(i, i + 8).map((f) => diskLinks.check(f)))).filter(
        Boolean,
      ).length;

    const base = ws.tree.pathOf(id);
    const seen = new Set(rec.seen);
    const fresh = listing.filter(
      (f) =>
        !seen.has(f.path) &&
        !ws.tree.findByPath(
          `${base}/${f.path
            .split('/')
            .map((s) => sanitizeName(s))
            .join('/')}`,
        ),
    );
    const items: ImportItem[] = [];
    for (const f of fresh) items.push(await itemFromFileHandle(f.handle, f.path));
    // Only new files reach the import, so a name clash is one made since the listing: skip it.
    const result = await importItems(ws, id, items, async () => ({
      action: 'skip',
      applyToAll: true,
    }));
    for (const l of result.diskLinks) await diskLinks.link(l.id, l.handle, { binary: l.binary });

    // Files that couldn't be read are tried again next time; everything else is now known.
    const retry = new Set(
      result.skipped.filter((s) => s.reason === UNREADABLE_REASON).map((s) => s.path),
    );
    rec.seen = listing.map((f) => f.path).filter((p) => !retry.has(p));
    let sent = 0;
    if (isTwoWay(id) && diskLinks.isLoaded() && useApp.getState().session?.workspace === ws) {
      const todo = await pendingFor(ws, id, rec, nestedIn(id));
      if (todo.length && !(await granted(rec.handle, false, 'readwrite'))) {
        patch(id, { state: 'needs-permission' });
        void persist(id);
        return null;
      }
      const out = await push(ws, id, rec, todo, listing);
      sent = out.sent;
      rec.seen.push(...out.paths);
      patch(id, { unsent: out.unsent });
    }
    rec.lastSync = Date.now();
    void persist(id);
    cost.set(id, Date.now() - started);
    patch(id, { state: 'idle', lastSync: rec.lastSync });
    void observe(id);
    return {
      added: result.files,
      updated,
      sent,
      skipped: result.skipped.filter((s) => s.reason !== 'Already exists.').length,
    };
  } catch (err) {
    if (isGone(err) && (await confirmGone(() => rec.handle.values().next())))
      patch(id, { state: 'missing', error: describe(err) });
    else patch(id, { state: 'error', error: describe(err) });
    return null;
  } finally {
    running.delete(id);
  }
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function report(id: EntryId, r: FolderSyncResult | null, quiet: boolean) {
  const link = useFolderLinks.getState().links[id];
  const name = link?.name ?? 'folder';
  if (!r) {
    if (!quiet && link?.state === 'error')
      toastError(
        `Couldn't check "${name}" on disk.`,
        link.error ? new Error(link.error) : undefined,
      );
    return;
  }
  const parts = [];
  if (r.added) parts.push(`${plural(r.added, 'new file')} added`);
  if (r.updated) parts.push(`${plural(r.updated, 'file')} updated`);
  // What was sent is what the person just did here; only "Sync now" counts it back to them.
  if (r.sent && !quiet) parts.push(`${plural(r.sent, 'change')} sent to disk`);
  if (!parts.length && quiet) return;
  toast({
    message: parts.length ? `"${name}": ${parts.join(', ')}.` : `"${name}" is up to date.`,
    detail: r.skipped ? `${plural(r.skipped, 'file')} skipped.` : undefined,
    tone: parts.length ? 'success' : 'info',
  });
}

/**
 * Folders whose permission is back: they leave "needs permission" at once, and are scanned
 * one after another in the background so a big folder never holds up the page.
 */
function rescan(ids: EntryId[]) {
  for (const id of ids) patch(id, { state: 'idle' });
  void (async () => {
    for (const id of ids) report(id, await sync(id, false), true);
  })();
}

let timer: ReturnType<typeof setInterval> | null = null;
let lastFocusSweep = 0;

/** Whether a folder mirrors the folder on disk in real time. */
export function isLive(id: EntryId): boolean {
  const rec = records.get(id);
  return !!rec && (rec.live ?? (rec.since !== undefined && useSettings.getState().liveFolderSync));
}

/** Whether changes made here also go to the folder on disk. */
const isTwoWay = (id: EntryId) => records.get(id)?.since !== undefined && isLive(id);

/** Linked folders inside a linked folder: they look after their own files. */
function nestedIn(id: EntryId): Set<EntryId> {
  const tree = useApp.getState().session?.workspace.tree;
  return new Set([...records.keys()].filter((f) => f !== id && tree?.isWithin(f, id)));
}

/** Both directions from now on: what was deleted here before this moment stays on disk. */
function startTwoWay(rec: Record_) {
  rec.since = Date.now();
  delete rec.declined;
}

let sendTimer: ReturnType<typeof setTimeout> | undefined;
/** Wait for a rename or a bulk action to finish before the disk follows. */
const SEND_MS = 1500;

async function sendChanges() {
  const ws = useApp.getState().session?.workspace;
  if (!ws || !diskLinks.isLoaded()) return;
  let busy = false;
  for (const [id, rec] of records) {
    if (!isTwoWay(id) || !ws.get(id) || ws.tree.isTrashed(id)) continue;
    if (running.has(id)) busy = true;
    else if ((await pendingFor(ws, id, rec, nestedIn(id))).length)
      report(id, await sync(id, false, true), true);
  }
  // A scan was under way and may have missed the change.
  if (busy) folderSync.changedHere();
}

/** Folders due for a scan: all of them (focus, start), or those whose interval has passed. */
async function sweep(all = true) {
  if (typeof document !== 'undefined' && document.hidden) return;
  for (const [id, rec] of records) {
    const live = isLive(id);
    if (!rec.watch && !live) continue;
    // A folder deleted on disk isn't scanned again while the person decides ("Sync now" works).
    if (useFolderLinks.getState().links[id]?.state === 'missing') continue;
    if (!all) {
      const every = live ? (observers.has(id) ? OBSERVED_POLL_MS : LIVE_POLL_MS) : FOLDER_POLL_MS;
      if (Date.now() - (tried.get(id) ?? 0) < Math.max(every, (cost.get(id) ?? 0) * 10) - 500)
        continue;
    }
    // Quiet: only a folder that changed says anything.
    report(id, await sync(id, false), true);
  }
}

function onFocus() {
  if (Date.now() - lastFocusSweep < FOCUS_MS) return;
  lastFocusSweep = Date.now();
  void sweep();
}

/** Rescans soon after the browser reports a change in a live folder (where it can). */
async function observe(id: EntryId) {
  const Observer = (globalThis as { FileSystemObserver?: new (cb: () => void) => Observer })
    .FileSystemObserver;
  const rec = records.get(id);
  if (!rec) return;
  if (!Observer || !isLive(id)) {
    stopObserving(id);
    return;
  }
  if (observers.has(id)) return;
  try {
    const o = new Observer(() => {
      clearTimeout(changed.get(id));
      changed.set(
        id,
        setTimeout(() => {
          changed.delete(id);
          void sync(id, false).then((r) => report(id, r, true));
        }, 400),
      );
    });
    await o.observe(rec.handle, { recursive: true });
    observers.set(id, o);
  } catch {
    // Not supported for this folder: the polling covers it.
  }
}

function stopObserving(id: EntryId) {
  observers.get(id)?.disconnect();
  observers.delete(id);
  clearTimeout(changed.get(id));
  changed.delete(id);
}

export const folderSync = {
  /** Loads the folder links of a workspace (called when a workspace opens). */
  async load(wsId: string, liveIds: (id: EntryId) => boolean): Promise<void> {
    workspaceId = wsId;
    for (const id of [...observers.keys()]) stopObserving(id);
    records.clear();
    useFolderLinks.setState({ links: {} });
    if (!canWatchFolders()) return;
    try {
      const store = (await db()).transaction(STORE).store;
      const links: Record<EntryId, FolderLink> = {};
      for (let c = await store.openCursor(); c; c = await c.continue()) {
        const k = String(c.key);
        if (!k.startsWith(`${wsId}:`)) continue;
        const id = k.slice(wsId.length + 1);
        if (!liveIds(id)) continue;
        const rec = c.value as Record_;
        records.set(id, rec);
        links[id] = {
          name: rec.handle.name,
          watch: rec.watch,
          live: rec.live,
          state: 'idle',
          lastSync: rec.lastSync,
          twoWay: rec.since !== undefined,
        };
      }
      if (workspaceId !== wsId) return;
      useFolderLinks.setState({ links });
      // Folders that gained files while My Doc was closed.
      void sweep();
    } catch {
      // Links are a convenience; the workspace copy is always the source of truth.
    }
  },

  /** Rescans linked folders on focus and every minute. Returns a stop function. */
  watch(): () => void {
    if (!canWatchFolders() || timer) return () => {};
    // Live folders are due every few seconds; the rest keep their own, longer interval.
    timer = setInterval(() => void sweep(false), LIVE_POLL_MS);
    addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    // Turning the global default on or off starts or stops watching the folders that follow it.
    let was = useSettings.getState().liveFolderSync;
    const unsub = useSettings.subscribe((st) => {
      if (st.liveFolderSync === was) return;
      was = st.liveFolderSync;
      for (const [id, rec] of records) {
        if (was && rec.live === undefined && rec.since !== undefined) {
          startTwoWay(rec);
          void persist(id);
        }
        void observe(id);
      }
      void sweep();
    });
    return () => {
      unsub();
      for (const id of [...observers.keys()]) stopObserving(id);
      if (timer) clearInterval(timer);
      timer = null;
      removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  },

  /** Links a workspace folder to the folder on disk it was imported from. */
  async link(id: EntryId, handle: FileSystemDirectoryHandle, seen: string[] = []) {
    const now = Date.now();
    records.set(id, { handle: handle as DirHandle, watch: true, seen, lastSync: now, since: now });
    setLink(id, { name: handle.name, watch: true, state: 'idle', lastSync: now, twoWay: true });
    await persist(id);
  },

  /**
   * Asks for read and write access to the linked folders that cover `fileIds` and, unless
   * `onlyCovering`, those waiting for permission. Access to a folder covers every file
   * inside it, so this is one prompt per folder instead of one per file. Only a few
   * prompts are asked per click (one for `onlyCovering`); the rest wait for "Allow all".
   * Returns false at the first refusal. Must run from a click or key press.
   */
  async allowFor(fileIds: EntryId[], onlyCovering = false): Promise<boolean> {
    const ws = useApp.getState().session?.workspace;
    const links = useFolderLinks.getState().links;
    const covering = (id: EntryId) => !!ws && fileIds.some((f) => ws.tree.isWithin(f, id));
    // Outer folders first: allowing one covers the folders inside it.
    const wanted = [...records]
      .filter(([id]) =>
        onlyCovering ? covering(id) : links[id]?.state === 'needs-permission' || covering(id),
      )
      .sort((a, b) => (ws?.tree.pathOf(a[0]).length ?? 0) - (ws?.tree.pathOf(b[0]).length ?? 0));
    const allowed: EntryId[] = [];
    let prompts = 0;
    let ok = true;
    for (const [id, rec] of wanted) {
      // Already allowed, possibly through a parent folder asked a moment ago.
      if (await granted(rec.handle, false, 'readwrite')) {
        allowed.push(id);
        continue;
      }
      if (prompts >= (onlyCovering ? 1 : MAX_ASK) || asking.has(id)) continue;
      prompts++;
      asking.add(id);
      const yes = await granted(rec.handle, true, 'readwrite').finally(() => asking.delete(id));
      if (!yes) {
        ok = false;
        toast({
          tone: 'error',
          message: `Couldn't get access to "${rec.handle.name}".`,
          detail: 'Your edits are still saved in My Doc.',
        });
        break;
      }
      allowed.push(id);
    }
    rescan(allowed.filter((id) => links[id]?.state === 'needs-permission'));
    return ok;
  },

  /**
   * After the person chose a folder and allowed it: every linked folder waiting for
   * permission that lies inside it gets a handle reached through that folder, which carries
   * its permission. Returns how many were restored.
   */
  async adoptUnder(root: FileSystemDirectoryHandle): Promise<number> {
    const reach = reacher(root);
    const need = Object.entries(useFolderLinks.getState().links)
      .filter(([, l]) => l.state === 'needs-permission')
      .map(([id]) => id);
    const restored: EntryId[] = [];
    await inChunks(need, 16, async (id) => {
      const rec = records.get(id);
      if (!rec) return;
      if (!(await granted(rec.handle, false, 'readwrite'))) {
        const via = (await reach(rec.handle)) as DirHandle | null;
        if (!via || !(await granted(via, false, 'readwrite'))) return;
        rec.handle = via;
        await persist(id);
      }
      restored.push(id);
    });
    rescan(restored);
    return restored.length;
  },

  /** Whether a linked folder contains this document, so asking for the folder covers the file. */
  covers(fileId: EntryId): boolean {
    const ws = useApp.getState().session?.workspace;
    return !!ws && [...records.keys()].some((f) => ws.tree.isWithin(fileId, f));
  },

  /** "Sync now": must run from a click, so a permission prompt can show. */
  async syncNow(id: EntryId): Promise<void> {
    report(id, await sync(id, true), false);
  },

  /** Links an existing folder to a folder on disk chosen by the person, then syncs it. */
  async pickAndLink(id: EntryId): Promise<void> {
    const w = window as unknown as {
      showDirectoryPicker(o?: { mode?: 'read' | 'readwrite' }): Promise<FileSystemDirectoryHandle>;
    };
    let handle: FileSystemDirectoryHandle;
    try {
      handle = await w.showDirectoryPicker({ mode: 'readwrite' });
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError'))
        toastError('Unable to open the folder.', err);
      return;
    }
    await folderSync.link(id, handle);
    await folderSync.syncNow(id);
  },

  /** "Sync folder in real time" for one folder, overriding the global default. */
  async setLive(id: EntryId, live: boolean): Promise<void> {
    const rec = records.get(id);
    if (!rec) return;
    // Never for a folder whose owner hasn't agreed to changes on their disk.
    if (live && rec.since === undefined) return folderSync.offerTwoWay(id);
    rec.live = live;
    if (live) startTwoWay(rec);
    patch(id, { live, twoWay: rec.since !== undefined });
    await persist(id);
    void observe(id);
    if (live) report(id, await sync(id, false), true);
  },

  /** Files or folders changed here: the disk follows in a moment. */
  changedHere(): void {
    if (![...records.keys()].some(isTwoWay)) return;
    clearTimeout(sendTimer);
    sendTimer = setTimeout(() => void sendChanges(), SEND_MS);
  },

  /** Keeps a document that was deleted on disk here only: it isn't made on disk again. */
  async keepHere(fileId: EntryId): Promise<void> {
    const ws = useApp.getState().session?.workspace;
    for (const [id, rec] of records) {
      if (!ws?.tree.isWithin(fileId, id)) continue;
      rec.localOnly = [...(rec.localOnly ?? []), fileId];
      await persist(id);
    }
  },

  /**
   * Folders linked before sync went both ways: asks once whether changes made here may go to
   * the disk too, because that renames and deletes files there.
   */
  async offerTwoWay(only?: EntryId): Promise<void> {
    const ask = [...records].filter(
      ([id, rec]) =>
        rec.since === undefined && (only ? id === only : !rec.declined && rec.live !== false),
    );
    if (!ask.length) return;
    const names = ask.map(([, rec]) => `"${rec.handle.name}"`);
    const yes = await dialogs.confirm({
      title: 'Keep your folders in sync both ways?',
      message: `My Doc can now keep ${names.slice(0, 3).join(', ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''} the same here and on your computer. Files you add, rename, move or delete here change on your computer too, and the other way round. Documents in these folders that are only in My Doc are saved to your computer now. A file deleted on either side stays in Trash here, so you can restore it.`,
      confirmLabel: 'Keep in sync',
      cancelLabel: 'Not now',
    });
    for (const [id, rec] of ask) {
      if (!yes) {
        rec.declined = true;
        await persist(id);
      } else {
        startTwoWay(rec);
        await folderSync.setLive(id, true);
      }
    }
  },

  async setWatch(id: EntryId, watch: boolean): Promise<void> {
    const rec = records.get(id);
    if (!rec) return;
    rec.watch = watch;
    patch(id, { watch });
    await persist(id);
  },

  /**
   * Whether a linked folder still exists on disk; marks it missing if not. Used before
   * trusting that a single missing file was deleted (and not its whole drive or folder).
   */
  async reachable(id: EntryId): Promise<boolean> {
    const rec = records.get(id);
    if (!rec) return true;
    try {
      await rec.handle.values().next();
      return true;
    } catch (err) {
      if (isGone(err) && (await confirmGone(() => rec.handle.values().next()))) {
        patch(id, { state: 'missing', error: describe(err) });
        return false;
      }
      return true;
    }
  },

  async unlink(id: EntryId): Promise<void> {
    stopObserving(id);
    cost.delete(id);
    tried.delete(id);
    if (!records.delete(id)) return;
    setLink(id, null);
    try {
      await (await db()).delete(STORE, key(id));
    } catch {
      /* ignore */
    }
  },

  isLinked: (id: EntryId) => records.has(id),
  isLive,
};
