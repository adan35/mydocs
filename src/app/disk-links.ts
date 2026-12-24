import { openDB, type IDBPDatabase } from 'idb';
import { create } from 'zustand';
import type { EntryId } from '@/domain/types';
import { useApp } from './app-store';
import { editorActions, useEditor } from './editor-store';
import { textFromBytes } from './importer';
import { useRouter } from './router';
import { MAX_ASK, inChunks, orTimeout, reacher } from './disk-batch';
import { toast } from './toast-store';

/**
 * Links between workspace documents and the files on the user's computer they were
 * imported from. Where the browser supports the File System Access API (Chrome, Edge, and
 * the Windows desktop app), the link works both ways:
 *
 * - every save of a linked text document is written back to the original file;
 * - when the file changes on disk (edited in another app, replaced, synced), My Doc reads
 *   it again and the open document updates in place. Open documents are checked every
 *   couple of seconds, every linked file when the window regains focus.
 *
 * If the document also has edits in My Doc that never reached the file, nothing is
 * overwritten either way: the link shows "Changed on disk" and the person picks a side.
 * Binary files (Word, Excel, PDF, images) are refreshed from disk, and written back when they
 * were edited here (spreadsheets). My Doc saves a workbook without all of its styling (fonts,
 * borders, frozen panes), so a file it didn't make waits (`held`) until the person agrees once.
 *
 * Elsewhere there are no links: imported files are edited in the workspace and exported
 * by download.
 *
 * Handles are kept in their own IndexedDB database, keyed by workspace and entry, so the
 * link survives reloads. The browser may ask again for permission after a restart; until
 * then the file is restored silently where the browser already allows it. Otherwise the
 * document shows an "Allow saving to disk" button, a banner opens a dialog that lists what the
 * browser will ask for and restores everything, and the first edit in a document asks for its
 * own file (permission needs a user gesture; opening or clicking a file never prompts).
 * `disk-access` asks for linked folders first, so files inside them need no prompt of their own.
 */

export type DiskLinkState =
  | 'synced'
  | 'writing'
  | 'needs-permission'
  | 'error'
  /** The file changed on disk while the document had edits that aren't on disk. */
  | 'conflict'
  /** A workbook edited here; writing it to its file needs the person's OK first. */
  | 'held'
  /** The file was deleted (or moved away) on disk; the person decides what happens to the document. */
  | 'missing';

export interface DiskLink {
  /** File name on disk (it can differ from the document name after a rename). */
  fileName: string;
  state: DiskLinkState;
  error?: string;
  /** Not a text file: compared by its bytes, and written only after an edit made here. */
  binary?: boolean;
  /** When the file was last read from disk because it changed there. */
  refreshedAt?: number;
}

export const useDiskLinks = create<{ links: Record<EntryId, DiskLink> }>(() => ({ links: {} }));

interface PermissionHandle extends FileSystemFileHandle {
  queryPermission?(d: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
  requestPermission?(d: { mode: 'read' | 'readwrite' }): Promise<PermissionState>;
}

/** What the file on disk held when My Doc last read or wrote it. */
interface Stamp {
  lastModified: number;
  size: number;
  /** Hash of the text (text links). */
  hash?: number;
  /** The workspace entry's `updatedAt` right after the last sync (binary links). */
  syncedAt?: number;
  /** Edited here and not on disk yet (binary links); kept so a restart still writes it. */
  unsent?: boolean;
}

/** Stored per link. Older versions stored the bare handle. */
interface Record_ {
  handle: PermissionHandle;
  binary?: boolean;
  stamp?: Stamp;
  /** My Doc made this binary file, or the person agreed that it is written. */
  mayWrite?: boolean;
}

const DB = 'mydoc-disk-links';
/** Permission prompts shown right after an import; the rest wait for the "Allow" dialog or their first edit. */
const MAX_PROMPTS = 1;
const STORE = 'links';
/** How often open documents are checked for changes on disk. */
export const POLL_MS = 2000;
/** A full check of every link runs at most this often (on window focus). */
const SWEEP_MS = 10_000;
/** Wait before a "not found" counts as a deletion: editors save by deleting and renaming. */
export const MISSING_RECHECK_MS = 300;
const handles = new Map<EntryId, PermissionHandle>();
const binaries = new Set<EntryId>();
const stamps = new Map<EntryId, Stamp>();
const mayWrite = new Set<EntryId>();
/** Disk contents waiting for the person to choose a side, per document. */
const conflicts = new Map<EntryId, { text?: string; blob?: Blob; stamp: Stamp }>();
/** Latest text waiting to be written, per document; writes are serialized per file. */
const pendingText = new Map<EntryId, string>();
const writing = new Map<EntryId, Promise<void>>();
const checking = new Set<EntryId>();
/** Binary documents being replaced with what is on disk: not an edit to send back. */
const applying = new Set<EntryId>();
let loaded = false;
let workspaceId: string | null = null;
let dbPromise: Promise<IDBPDatabase> | null = null;

function db() {
  dbPromise ??= openDB(DB, 1, {
    upgrade(d) {
      d.createObjectStore(STORE);
    },
  });
  return dbPromise;
}

const key = (id: EntryId) => `${workspaceId}:${id}`;

/** FNV-1a over the UTF-16 code units, plus the length: cheap change detection. */
export function textHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h ^ text.length) >>> 0;
}

function setLink(id: EntryId, link: DiskLink | null) {
  useDiskLinks.setState((s) => {
    const links = { ...s.links };
    if (link) links[id] = link;
    else delete links[id];
    return { links };
  });
}

function patch(id: EntryId, p: Partial<DiskLink>) {
  const cur = useDiskLinks.getState().links[id];
  if (cur) setLink(id, { ...cur, ...p });
}

/** Changes many links with one store update: one update per link would be quadratic for thousands. */
function patchMany(ids: EntryId[], p: Partial<DiskLink>) {
  if (!ids.length) return;
  useDiskLinks.setState((s) => {
    const links = { ...s.links };
    for (const id of ids) if (links[id]) links[id] = { ...links[id]!, ...p };
    return { links };
  });
}

const stateOf = (id: EntryId) => useDiskLinks.getState().links[id]?.state;
const modeOf = (id: EntryId) =>
  binaries.has(id) && !(stamps.get(id)?.unsent && mayWrite.has(id)) ? 'read' : 'readwrite';

function workspace() {
  return useApp.getState().session?.workspace ?? null;
}

/** Whether this browser can link imported files to disk. */
export function canSaveToDisk(): boolean {
  return typeof window !== 'undefined' && 'showOpenFilePicker' in window;
}

async function permission(
  h: PermissionHandle,
  ask: boolean,
  mode: 'read' | 'readwrite' = 'readwrite',
): Promise<PermissionState> {
  try {
    if (ask && h.requestPermission) return await h.requestPermission({ mode });
    if (h.queryPermission) return await h.queryPermission({ mode });
    return 'granted';
  } catch {
    // requestPermission throws without a user gesture.
    return 'prompt';
  }
}

export function isGone(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'NotFoundError';
}

/** Whether `probe` still reports "not found" after a short wait (a real deletion). */
export async function confirmGone(probe: () => Promise<unknown>): Promise<boolean> {
  await new Promise((r) => setTimeout(r, MISSING_RECHECK_MS));
  try {
    await probe();
    return false;
  } catch (err) {
    return isGone(err);
  }
}

function describe(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotFoundError') return 'The original file was moved or deleted.';
  if (name === 'NotAllowedError') return 'Permission to edit the file was denied.';
  if (name === 'NoModificationAllowedError') return 'The file is read-only or locked.';
  return err instanceof Error ? err.message : 'Unable to write the file.';
}

async function persist(id: EntryId) {
  const h = handles.get(id);
  if (!h || !workspaceId) return;
  const rec: Record_ = {
    handle: h,
    binary: binaries.has(id),
    stamp: stamps.get(id),
    mayWrite: mayWrite.has(id),
  };
  try {
    await (await db()).put(STORE, rec, key(id));
  } catch {
    /* the link still works until reload */
  }
}

async function persistMany(ids: EntryId[]) {
  if (!workspaceId || !ids.length) return;
  try {
    const tx = (await db()).transaction(STORE, 'readwrite');
    await Promise.all([
      ...ids.map((id) => {
        const handle = handles.get(id);
        const rec: Record_ | undefined = handle && {
          handle,
          binary: binaries.has(id),
          stamp: stamps.get(id),
          mayWrite: mayWrite.has(id),
        };
        return rec && tx.store.put(rec, key(id));
      }),
      tx.done,
    ]);
  } catch {
    /* the links still work until reload */
  }
}

/** A file that is already there, unless it belongs to another document. */
async function unclaimed(dir: FileSystemDirectoryHandle, name: string) {
  const handle = await dir.getFileHandle(name);
  for (const h of handles.values())
    if (h.name === handle.name && (await h.isSameEntry(handle))) return null;
  return { handle, file: await handle.getFile() };
}

function setStamp(id: EntryId, file: File, extra: Pick<Stamp, 'hash' | 'syncedAt' | 'unsent'>) {
  stamps.set(id, { lastModified: file.lastModified, size: file.size, ...extra });
  void persist(id);
}

async function writeNow(id: EntryId): Promise<void> {
  const h = handles.get(id);
  if (!h) return;
  for (;;) {
    const text = pendingText.get(id);
    if (text === undefined) return;
    // Never write over a change made on disk that the person hasn't seen yet, and don't
    // keep retrying a file that no longer exists.
    if (stateOf(id) === 'conflict' || stateOf(id) === 'missing') return;
    // The file already holds this text (it was just read from disk, or nothing changed).
    if (stamps.get(id)?.hash === textHash(text)) {
      pendingText.delete(id);
      continue;
    }
    if ((await permission(h, false, modeOf(id))) !== 'granted') {
      patch(id, { state: 'needs-permission', error: undefined });
      return;
    }
    // Someone changed the file since My Doc last saw it: ask instead of overwriting.
    if (await changedOnDisk(id, h, text)) return;
    pendingText.delete(id);
    patch(id, { state: 'writing' });
    try {
      const out = await h.createWritable();
      await out.write(text);
      await out.close();
      try {
        setStamp(id, await h.getFile(), { hash: textHash(text) });
      } catch {
        stamps.set(id, { lastModified: 0, size: -1, hash: textHash(text) });
      }
      patch(id, { state: 'synced', error: undefined });
    } catch (err) {
      // Keep the text so Retry writes the latest version.
      if (!pendingText.has(id)) pendingText.set(id, text);
      if (isGone(err) && (await confirmGone(() => h.getFile()))) {
        patch(id, { state: 'missing', error: describe(err) });
        return;
      }
      patch(id, { state: 'error', error: describe(err) });
      return;
    }
  }
}

/**
 * Whether the file holds text My Doc hasn't seen (and isn't about to write). If so the
 * link goes into conflict, keeping the disk text for the person to choose.
 */
async function changedOnDisk(id: EntryId, h: PermissionHandle, text: string): Promise<boolean> {
  const known = stamps.get(id);
  if (known?.hash === undefined) return false;
  try {
    const file = await h.getFile();
    if (file.lastModified === known.lastModified && file.size === known.size) return false;
    const disk = textFromBytes(new Uint8Array(await file.arrayBuffer()), file.name);
    if (disk === null) return false;
    const hash = textHash(disk);
    if (hash === known.hash || hash === textHash(text)) return false;
    conflicts.set(id, { text: disk, stamp: { ...stampOf(file), hash } });
    patch(id, { state: 'conflict' });
    return true;
  } catch {
    // Missing or unreadable: the write reports it.
    return false;
  }
}

/** Writes a binary document that was edited here, unless the file changed on disk meanwhile. */
async function writeBinary(id: EntryId): Promise<void> {
  while (stamps.get(id)?.unsent) {
    const h = handles.get(id);
    const ws = workspace();
    const entry = ws?.get(id);
    if (!h || !ws || !entry || stateOf(id) === 'conflict' || stateOf(id) === 'missing') return;
    if (!mayWrite.has(id)) {
      patch(id, { state: 'held', error: undefined });
      return;
    }
    if ((await permission(h, false)) !== 'granted') {
      patch(id, { state: 'needs-permission', error: undefined });
      return;
    }
    try {
      const mine = await ws.readBlob(id);
      if (!mine) return;
      const known = stamps.get(id)!;
      const file = await h.getFile();
      const disk = new Blob([await file.arrayBuffer()], { type: file.type || entry.mime || '' });
      if (!(await sameBytes(disk, mine))) {
        if (file.lastModified !== known.lastModified || file.size !== known.size) {
          conflicts.set(id, { blob: disk, stamp: stampOf(file) });
          patch(id, { state: 'conflict' });
          return;
        }
        patch(id, { state: 'writing' });
        const out = await h.createWritable();
        await out.write(mine);
        await out.close();
      }
      // Saved again while writing: go round once more.
      const unsent = ws.get(id)?.updatedAt !== entry.updatedAt;
      setStamp(id, await h.getFile(), { syncedAt: entry.updatedAt, unsent });
      patch(id, { state: 'synced', error: undefined });
    } catch (err) {
      const gone = isGone(err) && (await confirmGone(() => h.getFile()));
      patch(id, { state: gone ? 'missing' : 'error', error: describe(err) });
      return;
    }
  }
}

/** Runs `job` after the writes already waiting for this file, so none of them overlap. */
function enqueue<T>(id: EntryId, job: () => Promise<T>): Promise<T> {
  const next = (writing.get(id) ?? Promise.resolve()).then(async () => {
    try {
      return await job();
    } finally {
      if (writing.get(id) === settled) writing.delete(id);
    }
  });
  const settled: Promise<void> = next.then(
    () => {},
    () => {},
  );
  writing.set(id, settled);
  return next;
}

const schedule = (id: EntryId): Promise<void> =>
  enqueue(id, () => (binaries.has(id) ? writeBinary(id) : writeNow(id)));

const hasUnsent = (id: EntryId) => pendingText.has(id) || !!stamps.get(id)?.unsent;

/** The file on disk, if it is exactly as My Doc last saw it and nothing waits to be written. */
async function untouched(id: EntryId): Promise<File | null> {
  const h = handles.get(id);
  const known = stamps.get(id);
  if (!h || !known || stateOf(id) !== 'synced' || hasUnsent(id) || checking.has(id)) return null;
  const file = await h.getFile();
  return file.lastModified === known.lastModified && file.size === known.size ? file : null;
}

/** Makes a new file with these contents. Null if the name is taken: nothing is ever replaced. */
async function createFile(
  dir: FileSystemDirectoryHandle,
  name: string,
  data: Blob,
): Promise<{ handle: FileSystemFileHandle; file: File } | null> {
  try {
    await dir.getFileHandle(name);
    return null;
  } catch (err) {
    if (!isGone(err)) {
      // A folder has this name.
      if (err instanceof DOMException && err.name === 'TypeMismatchError') return null;
      throw err;
    }
  }
  const handle = await dir.getFileHandle(name, { create: true });
  // Another program may have made it in between.
  if ((await handle.getFile()).size) return null;
  try {
    const out = await handle.createWritable();
    await out.write(data);
    await out.close();
    const file = await handle.getFile();
    if (file.size !== data.size) throw new Error('The file was not complete on disk.');
    return { handle, file };
  } catch (err) {
    // Only ever our own half-written file.
    await dir.removeEntry(name).catch(() => {});
    throw err;
  }
}

/** The text My Doc currently holds for a document: the open editor's, or the stored one. */
function localText(id: EntryId): string | undefined {
  const b = useEditor.getState().buffers[id];
  if (b && b.status !== 'loading') return b.text;
  return workspace()?.allTexts().get(id);
}

/** Puts text read from disk into the document; an open editor follows (undoably). */
async function applyText(id: EntryId, text: string) {
  const ws = workspace();
  if (!ws?.get(id)) return;
  const b = useEditor.getState().buffers[id];
  // Local edits are saved first, so the replaced text stays in the document's history.
  if (b && b.status !== 'loading' && b.text !== b.savedText) await editorActions.flush(id);
  await ws.replaceContent(id, text);
}

/** `edited`: the document holds changes made in My Doc, so its bytes are kept as a version. */
async function applyBlob(id: EntryId, blob: Blob, edited: boolean): Promise<number | undefined> {
  const ws = workspace();
  if (!ws?.get(id)) return undefined;
  applying.add(id);
  try {
    return (await ws.replaceContent(id, blob, { keepBinary: edited })).updatedAt;
  } finally {
    applying.delete(id);
  }
}

/**
 * Compares a linked file with what My Doc last saw of it and takes in any change made on
 * disk. Returns whether the document changed.
 */
async function check(id: EntryId): Promise<boolean> {
  const h = handles.get(id);
  const ws = workspace();
  const entry = ws?.get(id);
  if (!h || !ws || !entry || checking.has(id) || writing.has(id)) return false;
  // The browser may have granted access since (a persistent permission): carry on quietly.
  if (stateOf(id) === 'needs-permission' && !(await recover(id))) return false;
  // A missing file is still looked at (it may come back) even with a save waiting.
  if (pendingText.has(id) && stateOf(id) !== 'missing') return false;
  const state = stateOf(id);
  if (state === 'needs-permission' || state === 'writing') return false;
  checking.add(id);
  try {
    if ((await permission(h, false, 'read')) !== 'granted') {
      patch(id, { state: 'needs-permission' });
      return false;
    }
    let file: File;
    try {
      file = await h.getFile();
    } catch (err) {
      // Not found twice in a row is a deletion; a file that came back is read next round.
      if (!isGone(err)) patch(id, { state: 'error', error: describe(err) });
      else if (await confirmGone(() => h.getFile()))
        patch(id, { state: 'missing', error: describe(err) });
      return false;
    }
    if (state === 'missing') {
      // The file is back (restored, or an editor finished replacing it).
      patch(id, { state: 'synced', error: undefined });
      if (hasUnsent(id)) await schedule(id);
    }
    const known = stamps.get(id);
    if (known && known.lastModified === file.lastModified && known.size === file.size) {
      if (state === 'error' && !pendingText.has(id))
        patch(id, { state: 'synced', error: undefined });
      return false;
    }
    const binary = binaries.has(id);
    if (binary) {
      const blob = new Blob([await file.arrayBuffer()], { type: file.type || entry.mime || '' });
      const current = await ws.readBlob(id);
      if (current && (await sameBytes(current, blob))) {
        setStamp(id, file, { syncedAt: entry.updatedAt });
        return false;
      }
      // Changed in My Doc since the last sync too (a spreadsheet edited here)?
      const editedHere = known?.syncedAt !== undefined && entry.updatedAt > known.syncedAt;
      if (editedHere) {
        conflicts.set(id, { blob, stamp: stampOf(file) });
        patch(id, { state: 'conflict' });
        return false;
      }
      const updatedAt = await applyBlob(id, blob, known?.syncedAt === undefined);
      setStamp(id, file, { syncedAt: updatedAt ?? entry.updatedAt });
      patch(id, { state: 'synced', error: undefined, refreshedAt: Date.now() });
      return true;
    }
    const text = textFromBytes(new Uint8Array(await file.arrayBuffer()), file.name || entry.name);
    if (text === null) return false;
    const hash = textHash(text);
    if (known?.hash === hash) {
      setStamp(id, file, { hash });
      return false;
    }
    const local = localText(id);
    if (local === undefined) return false;
    if (textHash(local) === hash) {
      setStamp(id, file, { hash });
      if (state === 'conflict') resolvedQuietly(id);
      return false;
    }
    // Links from older versions have no record of the last sync: the newer side wins.
    const localSynced =
      known?.hash !== undefined
        ? textHash(local) === known.hash
        : file.lastModified >= entry.updatedAt;
    const b = useEditor.getState().buffers[id];
    const dirty = !!b && b.status !== 'loading' && b.text !== b.savedText;
    if (!localSynced || dirty) {
      if (!known?.hash && !dirty) {
        // An old link where My Doc is newer: the next save writes it to disk as before.
        setStamp(id, file, {});
        return false;
      }
      conflicts.set(id, { text, stamp: { ...stampOf(file), hash } });
      patch(id, { state: 'conflict' });
      return false;
    }
    // Record the disk text first, so the save that follows isn't written back.
    setStamp(id, file, { hash });
    await applyText(id, text);
    patch(id, { state: 'synced', error: undefined, refreshedAt: Date.now() });
    return true;
  } catch {
    // A failed check is retried on the next round.
    return false;
  } finally {
    checking.delete(id);
  }
}

/** Back to normal if the browser already allows access; saves that were waiting go out now. */
async function recover(id: EntryId): Promise<boolean> {
  const h = handles.get(id);
  if (!h || (await permission(h, false, modeOf(id))) !== 'granted') return false;
  patch(id, { state: 'synced', error: undefined });
  if (hasUnsent(id)) await schedule(id);
  return stateOf(id) === 'synced';
}

function stampOf(file: File): Stamp {
  return { lastModified: file.lastModified, size: file.size };
}

function resolvedQuietly(id: EntryId) {
  conflicts.delete(id);
  patch(id, { state: 'synced', error: undefined });
}

async function sameBytes(a: Blob, b: Blob): Promise<boolean> {
  if (a.size !== b.size) return false;
  const [x, y] = await Promise.all([a.arrayBuffer(), b.arrayBuffer()]);
  const u = new Uint8Array(x);
  const v = new Uint8Array(y);
  for (let i = 0; i < u.length; i++) if (u[i] !== v[i]) return false;
  return true;
}

/** Fresh stamp for a newly linked file, so the first check doesn't re-read it. */
async function initialStamp(id: EntryId, h: PermissionHandle) {
  try {
    const file = await h.getFile();
    const entry = workspace()?.get(id);
    if (binaries.has(id)) setStamp(id, file, { syncedAt: entry?.updatedAt });
    else {
      const text = workspace()?.allTexts().get(id);
      setStamp(id, file, { hash: text === undefined ? undefined : textHash(text) });
    }
  } catch {
    /* checked again later */
  }
}

let timer: ReturnType<typeof setInterval> | null = null;
let lastSweep = 0;

/** Documents worth checking every round: open tabs, or everything on a sweep. */
function idsToCheck(all: boolean): EntryId[] {
  if (all) return [...handles.keys()];
  const { tabs, activeId } = useEditor.getState();
  const open = new Set(tabs);
  if (activeId) open.add(activeId);
  // Binary documents aren't tabs with buffers; the one on screen is in the route.
  const route = useRouter.getState().route;
  if (route.name === 'doc') open.add(route.id);
  return [...open].filter((id) => handles.has(id));
}

async function round(all: boolean) {
  if (typeof document !== 'undefined' && document.hidden) return;
  if (all) lastSweep = Date.now();
  // A few at a time keeps a large linked folder from flooding the disk.
  const ids = idsToCheck(all);
  for (let i = 0; i < ids.length; i += 8) {
    await Promise.all(ids.slice(i, i + 8).map((id) => check(id)));
  }
}

function onFocus() {
  if (Date.now() - lastSweep > SWEEP_MS) void round(true);
  else void round(false);
}

function refused(name: string) {
  toast({
    tone: 'error',
    message: `Couldn't get permission to save to "${name}".`,
    detail:
      'Click "Allow saving to disk" again and choose "Allow" or "Edit file". Your edits are still saved in My Doc.',
  });
}

/** After permission came back: writes the latest text, or reads the file if there is none. */
async function resume(id: EntryId, text?: string): Promise<boolean> {
  patch(id, { state: 'synced', error: undefined });
  if (stamps.get(id)?.unsent) await schedule(id);
  else if (binaries.has(id) || text === undefined) await check(id);
  else {
    pendingText.set(id, text);
    await schedule(id);
  }
  return stateOf(id) === 'synced';
}

/** Permission prompts currently open, so a click can't stack a second one. */
const asking = new Set<EntryId>();

/**
 * Asks the browser for permission. Never waits forever: if nobody answers the prompt, the
 * app carries on, and an "Allow" given later still restores the file.
 */
async function askFor(id: EntryId, h: PermissionHandle): Promise<PermissionState> {
  asking.add(id);
  const real = permission(h, true, modeOf(id)).finally(() => asking.delete(id));
  const answer = await orTimeout(real);
  if (answer) return answer;
  void real.then((s) => {
    if (s === 'granted' && stateOf(id) === 'needs-permission') void restoreMany([id]);
  });
  return 'prompt';
}

/**
 * Takes files whose permission is back out of "needs permission" in one update. Edits that
 * never reached the file are written (unless the file changed on disk meanwhile); the rest
 * is read from disk in the background.
 */
async function restoreMany(ids: EntryId[]): Promise<void> {
  patchMany(ids, { state: 'synced', error: undefined });
  const texts = workspace()?.allTexts();
  const writes: EntryId[] = [];
  for (const id of ids) {
    if (binaries.has(id)) {
      if (stamps.get(id)?.unsent) writes.push(id);
      continue;
    }
    const mine = texts?.get(id);
    const known = stamps.get(id)?.hash;
    if (mine !== undefined && known !== undefined && textHash(mine) !== known)
      pendingText.set(id, mine);
    if (pendingText.has(id)) writes.push(id);
  }
  await inChunks(writes, 8, (id) => schedule(id));
  void round(true);
}

export const diskLinks = {
  /** Loads the links of a workspace (called when a workspace opens). */
  async load(wsId: string, liveIds: (id: EntryId) => boolean): Promise<void> {
    workspaceId = wsId;
    loaded = false;
    handles.clear();
    binaries.clear();
    stamps.clear();
    mayWrite.clear();
    conflicts.clear();
    pendingText.clear();
    useDiskLinks.setState({ links: {} });
    if (!canSaveToDisk()) return;
    try {
      const store = (await db()).transaction(STORE).store;
      const links: Record<EntryId, DiskLink> = {};
      for (let c = await store.openCursor(); c; c = await c.continue()) {
        const k = String(c.key);
        if (!k.startsWith(`${wsId}:`)) continue;
        const id = k.slice(wsId.length + 1);
        if (!liveIds(id)) continue;
        const value = c.value as Record_ | PermissionHandle;
        const rec: Record_ = 'handle' in value ? value : { handle: value };
        handles.set(id, rec.handle);
        if (rec.binary) binaries.add(id);
        if (rec.stamp) stamps.set(id, rec.stamp);
        if (rec.mayWrite) mayWrite.add(id);
        links[id] = { fileName: rec.handle.name, state: 'synced', binary: rec.binary };
      }
      if (workspaceId !== wsId) return;
      useDiskLinks.setState({ links });
      const need: EntryId[] = [];
      await inChunks([...handles], 64, async ([id, h]) => {
        if ((await permission(h, false, modeOf(id))) !== 'granted') need.push(id);
      });
      if (workspaceId !== wsId) return;
      patchMany(need, { state: 'needs-permission' });
      loaded = true;
      for (const [id, s] of stamps) if (s.unsent) void schedule(id);
      // Files changed while My Doc was closed show their new contents right away.
      void round(true);
    } catch {
      // Links are a convenience; the workspace copy is always the source of truth.
    }
  },

  /** Starts watching linked files for changes on disk. Returns a stop function. */
  watch(): () => void {
    if (!canSaveToDisk() || timer) return () => {};
    timer = setInterval(() => void round(false), POLL_MS);
    addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      if (timer) clearInterval(timer);
      timer = null;
      removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  },

  /** Checks one document now (opening it, or the "Check disk" action). */
  check(id: EntryId): Promise<boolean> {
    return check(id);
  },

  /** Links a document to the file it was imported from. */
  async link(id: EntryId, handle: FileSystemFileHandle, opts: { binary?: boolean } = {}) {
    const h = handle as PermissionHandle;
    handles.set(id, h);
    if (opts.binary) binaries.add(id);
    else binaries.delete(id);
    conflicts.delete(id);
    setLink(id, { fileName: h.name, state: 'synced', binary: opts.binary });
    await initialStamp(id, h);
    await persist(id);
  },

  async unlink(id: EntryId): Promise<void> {
    if (!handles.has(id)) return;
    handles.delete(id);
    binaries.delete(id);
    stamps.delete(id);
    mayWrite.delete(id);
    conflicts.delete(id);
    pendingText.delete(id);
    setLink(id, null);
    try {
      await (await db()).delete(STORE, key(id));
    } catch {
      /* ignore */
    }
  },

  /** Linked documents whose file was deleted on disk. */
  missingIds(): EntryId[] {
    return Object.entries(useDiskLinks.getState().links)
      .filter(([, l]) => l.state === 'missing')
      .map(([id]) => id);
  },

  /** Whether the links are loaded; before that, a file that looks unlinked may not be. */
  isLoaded: () => loaded,

  handleOf: (id: EntryId): FileSystemFileHandle | undefined => handles.get(id),

  /** A binary document changed: an edit made here goes to its file on disk. */
  saved(id: EntryId): Promise<void> {
    const known = stamps.get(id);
    if (!binaries.has(id) || !known || applying.has(id)) return Promise.resolve();
    stamps.set(id, { ...known, unsent: true });
    void persist(id);
    return schedule(id);
  },

  /** The person agreed that edits of this workbook replace the file on disk. Needs a click. */
  async writeHeld(id: EntryId): Promise<void> {
    if (!handles.has(id)) return;
    mayWrite.add(id);
    await diskLinks.allow(id);
  },

  /**
   * Saves a document that has no file yet into a folder on disk, and links the two. A file
   * that is already there with the same contents is linked as it is; one with other contents
   * is left alone (returns false).
   */
  createIn(id: EntryId, dir: FileSystemDirectoryHandle, name: string): Promise<boolean> {
    return enqueue(id, async () => {
      const ws = workspace();
      const entry = ws?.get(id);
      if (!ws || !entry || handles.has(id)) return false;
      const text = ws.isTextEntry(entry) ? await ws.readText(id) : undefined;
      const data = text === undefined ? await ws.readBlob(id) : new Blob([text]);
      if (!data) return false;
      const created = await createFile(dir, name, data);
      const made = created ?? (await unclaimed(dir, name));
      if (!made) return false;
      if (!created) {
        const { file } = made;
        const same =
          text === undefined
            ? await sameBytes(file, data)
            : textFromBytes(new Uint8Array(await file.arrayBuffer()), name) === text;
        if (!same) return false;
      }
      handles.set(id, made.handle);
      if (text === undefined) {
        binaries.add(id);
        if (created) mayWrite.add(id);
      } else binaries.delete(id);
      setLink(id, { fileName: name, state: 'synced', binary: text === undefined });
      setStamp(
        id,
        made.file,
        text === undefined
          ? { syncedAt: entry.updatedAt, unsent: ws.get(id)?.updatedAt !== entry.updatedAt }
          : { hash: textHash(text) },
      );
      // Saved again while the file was being written, before there was a link to follow.
      const latest = ws.allTexts().get(id);
      if (text !== undefined && latest !== undefined && latest !== text)
        void diskLinks.write(id, latest);
      else if (stamps.get(id)?.unsent) void schedule(id);
      return true;
    });
  },

  /**
   * Moves the file of a document to another place or name on disk: a complete copy first,
   * then the old one goes. Returns false (and changes nothing) if the name is taken, or if
   * the file isn't exactly as My Doc last saw it.
   */
  moveTo(
    id: EntryId,
    from: { dir: FileSystemDirectoryHandle; name: string },
    to: { dir: FileSystemDirectoryHandle; name: string },
  ): Promise<boolean> {
    return enqueue(id, async () => {
      const file = await untouched(id);
      if (!file) return false;
      checking.add(id);
      try {
        const created = await createFile(to.dir, to.name, file);
        // A complete copy is what a move that was cut off leaves behind.
        const made = created ?? (await unclaimed(to.dir, to.name));
        if (!made || (!created && !(await sameBytes(made.file, file)))) return false;
        const now = await handles.get(id)!.getFile();
        if (now.lastModified !== file.lastModified || now.size !== file.size) {
          if (created) await to.dir.removeEntry(to.name);
          return false;
        }
        handles.set(id, made.handle);
        // The rename counts as a change of the document, not of its contents.
        const syncedAt = binaries.has(id) ? workspace()?.get(id)?.updatedAt : undefined;
        setStamp(id, made.file, { hash: stamps.get(id)!.hash, syncedAt });
        patch(id, { fileName: to.name });
        await from.dir.removeEntry(from.name);
        return true;
      } finally {
        checking.delete(id);
      }
    });
  },

  /**
   * Deletes the file of a document that is in Trash, only if Trash holds exactly what the
   * file does. The link always ends, so restoring the document makes the file again.
   */
  removeFile(id: EntryId, dir: FileSystemDirectoryHandle, name: string): Promise<boolean> {
    return enqueue(id, async () => {
      const ws = workspace();
      const state = stateOf(id);
      if (!ws || state === 'needs-permission' || checking.has(id)) return false;
      const file = await untouched(id).catch(() => null);
      let same = false;
      if (file && binaries.has(id)) {
        const mine = await ws.readBlob(id);
        same = !!mine && (await sameBytes(file, mine));
      } else if (file)
        same =
          textFromBytes(new Uint8Array(await file.arrayBuffer()), name) === (await ws.readText(id));
      // Restored a moment ago.
      if (!ws.get(id) || !ws.tree.isTrashed(id)) return false;
      if (same) await dir.removeEntry(name);
      await diskLinks.unlink(id);
      return same;
    });
  },

  isLinked(id: EntryId): boolean {
    return handles.has(id);
  },

  linkedIds(): EntryId[] {
    return [...handles.keys()];
  },

  /** Writes a document's saved text to its file on disk, if it has one. */
  write(id: EntryId, text: string): Promise<void> {
    if (!handles.has(id) || binaries.has(id)) return Promise.resolve();
    pendingText.set(id, text);
    return schedule(id);
  },

  /**
   * Asks for permission (must run from a click or key press), then writes the latest text
   * if there is any. Returns whether the file is now in sync; a refusal shows a message.
   */
  async allow(id: EntryId, text?: string): Promise<boolean> {
    const h = handles.get(id);
    if (!h) return false;
    if (asking.has(id)) return false;
    // Ask before anything else: awaiting first would let the user gesture expire.
    const state = await askFor(id, h);
    if (state !== 'granted') {
      refused(h.name);
      return false;
    }
    return resume(id, text);
  },

  /**
   * Restores every file the browser allows again, and asks for those in `ask` that it
   * doesn't: at most a few prompts per click, stopping at a refusal or a prompt nobody
   * answers (returns false then). A prompt that covers a folder restores the files inside
   * it without more. For many files use `adoptUnder`. Must run from a click or key press.
   */
  async allowAll(ask: EntryId[] = diskLinks.needingPermission()): Promise<boolean> {
    const need = diskLinks.needingPermission().filter((id) => handles.has(id) && !asking.has(id));
    const ready = new Set<EntryId>();
    const probe = (ids: EntryId[]) =>
      inChunks(ids, 32, async (id) => {
        if ((await permission(handles.get(id)!, false, modeOf(id))) === 'granted') ready.add(id);
      });
    const waiting = new Set(need);
    let ok = true;
    let prompts = 0;
    // The first prompt comes before any bulk check: checking thousands of files first could
    // outlast the click, and then the browser refuses to ask at all.
    for (const id of ask) {
      if (prompts >= MAX_ASK) break;
      if (ready.has(id) || !waiting.has(id)) continue;
      const h = handles.get(id)!;
      if ((await permission(h, false, modeOf(id))) === 'granted') {
        ready.add(id);
        continue;
      }
      prompts++;
      if ((await askFor(id, h)) !== 'granted') {
        ok = false;
        refused(h.name);
        break;
      }
      ready.add(id);
      // In Chrome one answer can restore every file the app had access to.
      await probe(need.filter((n) => !ready.has(n)));
    }
    if (!prompts) await probe(need.filter((n) => !ready.has(n)));
    await restoreMany([...ready]);
    return ok;
  },

  /**
   * After the person chose a folder and allowed it: every file waiting for permission that
   * lies inside it gets a handle reached through that folder, which carries its permission.
   * One prompt for thousands of files. Returns how many were restored.
   */
  async adoptUnder(root: FileSystemDirectoryHandle): Promise<number> {
    const reach = reacher(root);
    const restored: EntryId[] = [];
    const swapped: EntryId[] = [];
    await inChunks(diskLinks.needingPermission(), 32, async (id) => {
      const h = handles.get(id);
      if (!h) return;
      if ((await permission(h, false, modeOf(id))) !== 'granted') {
        const via = (await reach(h)) as PermissionHandle | null;
        if (!via || (await permission(via, false, modeOf(id))) !== 'granted') return;
        handles.set(id, via);
        swapped.push(id);
      }
      restored.push(id);
    });
    await persistMany(swapped);
    await restoreMany(restored);
    return restored.length;
  },

  needingPermission(): EntryId[] {
    return Object.entries(useDiskLinks.getState().links)
      .filter(([, l]) => l.state === 'needs-permission')
      .map(([id]) => id);
  },

  /** Ends a "Changed on disk" conflict: take the disk version, or keep My Doc's. */
  async resolve(id: EntryId, keep: 'disk' | 'mine'): Promise<void> {
    const c = conflicts.get(id);
    conflicts.delete(id);
    if (!c) {
      patch(id, { state: 'synced' });
      return;
    }
    if (keep === 'disk') {
      pendingText.delete(id);
      if (c.blob) {
        const updatedAt = await applyBlob(id, c.blob, true);
        stamps.set(id, { ...c.stamp, syncedAt: updatedAt });
      } else if (c.text !== undefined) {
        stamps.set(id, { ...c.stamp });
        await applyText(id, c.text);
        pendingText.delete(id);
      }
      void persist(id);
      patch(id, { state: 'synced', error: undefined, refreshedAt: Date.now() });
      return;
    }
    // Keep My Doc's version: it is written over the file.
    if (binaries.has(id)) {
      stamps.set(id, { ...c.stamp, syncedAt: 0, unsent: true });
      void persist(id);
      patch(id, { state: 'synced' });
      await diskLinks.allow(id);
      return;
    }
    stamps.set(id, { ...c.stamp });
    patch(id, { state: 'synced' });
    const b = useEditor.getState().buffers[id];
    if (b) await editorActions.flush(id);
    const text = localText(id);
    if (text !== undefined) await diskLinks.allow(id, text);
  },

  /**
   * Asks once for permission on freshly picked files, while the click that opened
   * the picker still counts as a user gesture. Stops at the first refusal so a large
   * import never turns into a stack of prompts; the rest ask when first edited.
   */
  async requestAll(ids: EntryId[]): Promise<void> {
    for (const [i, id] of ids.entries()) {
      const h = handles.get(id);
      if (!h) continue;
      const state = await permission(h, i < MAX_PROMPTS, modeOf(id));
      if (state !== 'granted') {
        for (const rest of ids.slice(i)) {
          if (handles.has(rest)) patch(rest, { state: 'needs-permission' });
        }
        return;
      }
    }
  },
};
