import type { Entry, EntryId } from '@/domain/types';
import { sanitizeName } from '@/domain/names';
import { diskLinks } from './disk-links';
import type { Workspace } from './workspace';

/**
 * Makes a folder on disk follow what changed in My Doc: files made here, renamed, moved or
 * put in Trash. It compares the two sides instead of replaying actions, so changes made
 * while the disk was out of reach are sent later too.
 *
 * Nothing on disk is ever replaced: a taken name is reported, not overwritten. A file is
 * deleted only when Trash holds the same contents (see `diskLinks.removeFile`).
 */

type Dir = FileSystemDirectoryHandle;

interface Folder {
  handle: Dir;
  /** Deletions made here before this moment stay on disk. */
  since?: number;
  localOnly?: EntryId[];
}

type Change =
  | { kind: 'create'; entry: Entry; to: string[] }
  | { kind: 'move'; entry: Entry; from: string[]; to: string[] }
  | { kind: 'remove'; entry: Entry; from: string[] };

/** Time to undo a deletion before the disk follows. */
export const UNDO_MS = 10_000;

const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** A name Windows accepts too. */
export function diskName(name: string): string {
  const safe = name.replace(/[<>:"|?*]/g, '-').replace(/[. ]+$/, '');
  return RESERVED.test(safe) ? `_${safe}` : safe || '_';
}

/** The same place, whatever letter case and characters each side allows. */
const keyOf = (path: string[], as: (n: string) => string) =>
  path.map((p) => as(sanitizeName(p)).toLocaleLowerCase()).join('/');
const diskKey = (path: string[]) => keyOf(path, diskName);

/** Where each linked file is on disk, relative to a folder. Asking the browser is slow. */
const places = new WeakMap<FileSystemFileHandle, { root: Dir; path: string[] | null }>();

async function placeOf(root: Dir, id: EntryId): Promise<string[] | null> {
  const handle = diskLinks.handleOf(id);
  if (!handle) return null;
  let known = places.get(handle);
  if (known?.root !== root) {
    known = { root, path: await root.resolve(handle) };
    places.set(handle, known);
  }
  return known.path;
}

/** What the disk is missing. Files inside `nested` linked folders are theirs to send. */
export async function pendingFor(
  ws: Workspace,
  folderId: EntryId,
  folder: Folder,
  nested: ReadonlySet<EntryId>,
): Promise<Change[]> {
  const out: Change[] = [];
  const localOnly = new Set(folder.localOnly);
  for (const entry of ws.tree.descendants(folderId)) {
    if (entry.kind !== 'file' || localOnly.has(entry.id)) continue;
    const chain = [...ws.tree.ancestors(entry.id), entry];
    const inside = chain.slice(chain.findIndex((e) => e.id === folderId) + 1);
    if (inside.some((e) => nested.has(e.id))) continue;
    const linked = diskLinks.isLinked(entry.id);
    if (ws.tree.isTrashed(entry.id)) {
      const at = Math.max(...inside.map((e) => e.trashedAt ?? 0));
      if (!linked || at < (folder.since ?? Infinity) || Date.now() - at < UNDO_MS) continue;
      const from = await placeOf(folder.handle, entry.id);
      if (from) out.push({ kind: 'remove', entry, from });
      continue;
    }
    const to = inside.map((e) => diskName(e.name));
    if (!linked) {
      out.push({ kind: 'create', entry, to });
      continue;
    }
    // Null: the document belongs to a file somewhere else on the computer.
    const from = await placeOf(folder.handle, entry.id);
    // shortcut: a rename that only changes letter case stays here, Windows sees no difference.
    if (from && diskKey(from) !== diskKey(to)) out.push({ kind: 'move', entry, from, to });
  }
  return out;
}

export interface PushResult {
  sent: number;
  /** Documents whose name is taken by another file on disk, or that could not be written. */
  unsent: string[];
  /** Paths made on disk, so the next scan doesn't take them for new files. */
  paths: string[];
}

export async function push(
  ws: Workspace,
  folderId: EntryId,
  folder: Folder,
  changes: Change[],
  listing: readonly { path: string }[],
): Promise<PushResult> {
  const result: PushResult = { sent: 0, unsent: [], paths: [] };
  if (!changes.length) return result;
  // The folders on disk as they are written there ("work" may be "Work").
  const dirs = new Map<string, string[]>();
  for (const { path } of listing) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) dirs.set(diskKey(parts.slice(0, i)), parts.slice(0, i));
  }
  const open = async (path: string[], create: boolean): Promise<{ dir: Dir; path: string[] }> => {
    let dir = folder.handle;
    let real: string[] = [];
    for (const part of path) {
      // Only a place to write to may be spelled differently: on some disks "Notes" and "notes"
      // are two folders, and a file must never be removed from the other one.
      const known = create ? dirs.get(diskKey([...real, part])) : undefined;
      const name = known?.at(-1) ?? part;
      dir = await dir.getDirectoryHandle(name, { create });
      real = [...real, name];
      dirs.set(diskKey(real), real);
    }
    return { dir, path: real };
  };
  /** Folders left empty go too; the browser refuses to remove one that still holds anything. */
  const prune = async (path: string[]) => {
    for (let p = path; p.length; p = p.slice(0, -1)) {
      try {
        await (await open(p.slice(0, -1), false)).dir.removeEntry(p.at(-1)!);
        dirs.delete(diskKey(p));
      } catch {
        return;
      }
    }
  };

  // Deletions and moves first: they free the names that new files may want.
  const order = { remove: 0, move: 1, create: 2 };
  for (const c of [...changes].sort((a, b) => order[a.kind] - order[b.kind])) {
    const id = c.entry.id;
    const shown = ws.tree.pathOf(id);
    try {
      if (c.kind === 'remove') {
        const { dir } = await open(c.from.slice(0, -1), false);
        if (await diskLinks.removeFile(id, dir, c.from.at(-1)!)) {
          result.sent++;
          await prune(c.from.slice(0, -1));
        }
        continue;
      }
      // Changed again since the comparison: the next round sends where it is now.
      if (!ws.get(id) || ws.tree.isTrashed(id) || !ws.tree.isWithin(id, folderId)) continue;
      const to = await open(c.to.slice(0, -1), true);
      const name = c.to.at(-1)!;
      let done: boolean;
      if (c.kind === 'create') done = await diskLinks.createIn(id, to.dir, name);
      else {
        const from = await open(c.from.slice(0, -1), false);
        done = await diskLinks.moveTo(
          id,
          { dir: from.dir, name: c.from.at(-1)! },
          { dir: to.dir, name },
        );
        if (done) await prune(c.from.slice(0, -1));
      }
      if (done) {
        result.sent++;
        result.paths.push([...to.path, name].join('/'));
      } else result.unsent.push(shown);
    } catch (err) {
      // One file that can't be written must not stop the others; it is tried again.
      console.warn(`Could not send "${shown}" to disk`, err);
      result.unsent.push(shown);
    }
  }
  return result;
}
