import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryProvider } from '@/storage/memory';
import { useApp } from './app-store';
import { dialogs } from './dialog-store';
import { diskLinks, useDiskLinks } from './disk-links';
import { diskRemoved } from './disk-removed';
import { diskName, UNDO_MS } from './folder-push';
import { folderSync, useFolderLinks } from './folder-sync';
import { itemFromFileHandle } from './importer';
import { WorkspaceSession } from './session';
import { useSettings } from './settings-store';
import { Workspace, setWriteGuard } from './workspace';
import * as actions from './actions';

vi.mock('@/platform', () => ({ saveFile: vi.fn(), canPrint: true, platform: 'web' }));

/** A folder on disk that behaves like the browser's: handles are paths, folders are implied. */
class Disk {
  files = new Map<string, { data: Blob; time: number }>();
  dirs = new Set<string>(['']);
  clock = 1000;
  permission: PermissionState = 'granted';
  /** Runs just before a file is written. */
  beforeWrite?: () => void;

  put(path: string, data: string | Blob) {
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) this.dirs.add(parts.slice(0, i).join('/'));
    this.files.set(path, { data: new Blob([data]), time: (this.clock += 1000) });
  }
  async text(path: string) {
    return this.files.get(path)?.data.text();
  }
  paths() {
    return [...this.files.keys()].sort();
  }
  file(path: string): FileSystemFileHandle {
    const find = () => {
      const f = this.files.get(path);
      if (!f) throw new DOMException('gone', 'NotFoundError');
      return f;
    };
    return {
      kind: 'file',
      name: path.split('/').pop(),
      path,
      getFile: async () => new File([find().data], path, { lastModified: find().time }),
      createWritable: async () => {
        this.beforeWrite?.();
        find();
        const parts: Blob[] = [];
        return {
          write: async (d: string | Blob) => void parts.push(new Blob([d])),
          close: async () => this.put(path, new Blob(parts)),
        };
      },
      queryPermission: async () => this.permission,
      isSameEntry: async (o: { path: string }) => o.path === path,
    } as unknown as FileSystemFileHandle;
  }
  dir(path = ''): FileSystemDirectoryHandle {
    const at = (name: string) => (path ? `${path}/${name}` : name);
    const inside = (p: string) => p !== path && p.slice(0, p.lastIndexOf('/') + 1) === at('');
    return {
      kind: 'directory',
      name: path.split('/').pop() || 'proj',
      queryPermission: async () => this.permission,
      resolve: async (h: { path: string }) => h.path.split('/'),
      values: () => {
        const files = [...this.files.keys()].filter(inside).map((p) => this.file(p));
        const dirs = [...this.dirs].filter((p) => p && inside(p)).map((p) => this.dir(p));
        return (async function* () {
          yield* [...files, ...dirs];
        })();
      },
      getFileHandle: async (name: string, o?: { create?: boolean }) => {
        if (this.dirs.has(at(name))) throw new DOMException('dir', 'TypeMismatchError');
        if (!this.files.has(at(name))) {
          if (!o?.create) throw new DOMException('gone', 'NotFoundError');
          this.put(at(name), '');
        }
        return this.file(at(name));
      },
      getDirectoryHandle: async (name: string, o?: { create?: boolean }) => {
        if (!this.dirs.has(at(name))) {
          if (!o?.create) throw new DOMException('gone', 'NotFoundError');
          this.dirs.add(at(name));
        }
        return this.dir(at(name));
      },
      removeEntry: async (name: string) => {
        const p = at(name);
        if (this.files.delete(p)) return;
        if ([...this.files.keys(), ...this.dirs].some((f) => f.startsWith(`${p}/`)))
          throw new DOMException('not empty', 'InvalidModificationError');
        if (!this.dirs.delete(p)) throw new DOMException('gone', 'NotFoundError');
      },
    } as unknown as FileSystemDirectoryHandle;
  }
}

let ws: Workspace;
let disk: Disk;
let folder: string;

beforeEach(async () => {
  setWriteGuard(() => true);
  Object.assign(window, { showOpenFilePicker: () => {}, showDirectoryPicker: () => {} });
  const provider = new MemoryProvider();
  const info = await provider.create('Test');
  ws = await Workspace.open(await provider.open(info.id));
  useApp.setState({ provider, session: new WorkspaceSession(ws) });
  useSettings.getState().reset();
  await diskLinks.load(ws.id, () => true);
  await folderSync.load(ws.id, () => true);
  // The same wiring as App.tsx.
  ws.subscribe((e) => {
    if (e.type !== 'content') return;
    for (const id of e.ids) {
      const text = diskLinks.isLinked(id) ? ws.allTexts().get(id) : undefined;
      if (text !== undefined) void diskLinks.write(id, text);
      else void diskLinks.saved(id);
    }
  });
  disk = new Disk();
  disk.put('a.md', 'A');
  disk.put('sub/b.md', 'B');
  disk.put('book.xlsx', new Blob([new Uint8Array([80, 75, 0, 1])]));
  const root = disk.dir();
  const items = await Promise.all(
    disk.paths().map(async (p) => ({
      ...(await itemFromFileHandle(disk.file(p), `proj/${p}`)),
      root,
    })),
  );
  await actions.runImport(items, null);
  folder = ws.tree.findByPath('proj')!.id;
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  await folderSync.unlink(folder);
});

const id = (path: string) => ws.tree.findByPath(`proj/${path}`)!.id;
const sync = () => folderSync.syncNow(folder);
const link = () => useFolderLinks.getState().links[folder]!;
/** Trash waits a moment before the disk follows. */
const later = () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + UNDO_MS + 1);
};

describe('changes made here reach the folder on disk', () => {
  it('has nothing to do right after an import', async () => {
    const before = disk.clock;
    await sync();
    expect(disk.clock).toBe(before);
    expect(disk.paths()).toEqual(['a.md', 'book.xlsx', 'sub/b.md']);
  });

  it('saves new documents, also in new folders, and keeps them linked', async () => {
    const deep = await ws.createFolder(id('sub'), 'New');
    const doc = await ws.createFile(deep.id, 'What: now?.md', 'one');
    await sync();
    expect(await disk.text('sub/New/What- now-.md')).toBe('one');
    await ws.saveText(doc.id, 'two');
    await vi.waitFor(async () => expect(await disk.text('sub/New/What- now-.md')).toBe('two'));
    // The file it just made is not a new one, and its name isn't a rename.
    await sync();
    expect(disk.paths()).toHaveLength(4);
    expect(ws.tree.liveFiles().filter((e) => e.name.startsWith('What'))).toHaveLength(1);
  });

  it('renames and moves files, and drops folders left empty', async () => {
    await ws.rename(id('sub/b.md'), 'c.md');
    const other = await ws.createFolder(folder, 'other');
    await ws.move([id('sub/c.md')], other.id);
    await sync();
    expect(disk.paths()).toEqual(['a.md', 'book.xlsx', 'other/c.md']);
    expect(await disk.text('other/c.md')).toBe('B');
    expect(disk.dirs.has('sub')).toBe(false);
    await ws.saveText(id('other/c.md'), 'B2');
    await vi.waitFor(async () => expect(await disk.text('other/c.md')).toBe('B2'));
  });

  it('deletes what went to Trash after a moment, and brings it back on restore', async () => {
    const b = id('sub/b.md');
    await ws.trash([id('sub')]);
    await sync();
    expect(disk.paths()).toContain('sub/b.md');
    later();
    await sync();
    expect(disk.paths()).toEqual(['a.md', 'book.xlsx']);
    await ws.restore([ws.tree.trashedRoots()[0]!.id]);
    await sync();
    expect(await disk.text('sub/b.md')).toBe('B');
    expect(ws.get(b)).toBeTruthy();
  });

  it('writes an edited workbook to its file once the person agrees, then by itself', async () => {
    const book = id('book.xlsx');
    await ws.saveBlob(book, new Blob(['first']));
    await vi.waitFor(() => expect(useDiskLinks.getState().links[book]!.state).toBe('held'));
    expect(disk.files.get('book.xlsx')!.data.size).toBe(4);
    await diskLinks.writeHeld(book);
    expect(await disk.text('book.xlsx')).toBe('first');
    await ws.saveBlob(book, new Blob(['edited']));
    await vi.waitFor(async () => expect(await disk.text('book.xlsx')).toBe('edited'));
    expect((await ws.listVersions(book)).at(-1)!.blob!.size).toBe(4);
  });
});

describe('nothing on disk is lost', () => {
  it('never replaces a file that has the name, and says which document is not saved', async () => {
    const doc = await ws.createFile(folder, 'mine.md', 'mine');
    disk.put('mine.md', 'theirs');
    await sync();
    expect(await disk.text('mine.md')).toBe('theirs');
    expect(link().unsent).toEqual(['proj/mine.md']);
    await ws.rename(doc.id, 'mine 2.md');
    await sync();
    expect(await disk.text('mine 2.md')).toBe('mine');
    expect(link().unsent).toEqual([]);
  });

  it('keeps a file that was edited on disk when its document is deleted here', async () => {
    const a = id('a.md');
    await ws.trash([a]);
    disk.put('a.md', 'A, edited elsewhere');
    later();
    await sync();
    expect(await disk.text('a.md')).toBe('A, edited elsewhere');
    expect(diskLinks.isLinked(a)).toBe(false);
  });

  it('does not move a file that changes while it is copied', async () => {
    const a = id('a.md');
    await ws.rename(a, 'z.md');
    disk.beforeWrite = () => {
      disk.beforeWrite = undefined;
      disk.put('a.md', 'A, edited elsewhere');
    };
    await sync();
    expect(disk.paths()).toEqual(['a.md', 'book.xlsx', 'sub/b.md']);
    // The edit is read first, then the rename goes through.
    await sync();
    expect(await disk.text('z.md')).toBe('A, edited elsewhere');
    expect(await ws.readText(a)).toBe('A, edited elsewhere');
    expect(disk.paths()).not.toContain('a.md');
  });

  it('asks when a workbook changed on both sides', async () => {
    const book = id('book.xlsx');
    await diskLinks.writeHeld(book);
    disk.put('book.xlsx', 'theirs');
    await ws.saveBlob(book, new Blob(['mine']));
    await vi.waitFor(() => expect(useDiskLinks.getState().links[book]!.state).toBe('conflict'));
    expect(await disk.text('book.xlsx')).toBe('theirs');
    await diskLinks.resolve(book, 'mine');
    expect(await disk.text('book.xlsx')).toBe('mine');
  });

  it('deletes from the right folder when two differ only in letter case', async () => {
    disk.put('Sub/b.md', 'not in My Doc');
    await ws.trash([id('sub/b.md')]);
    later();
    await sync();
    expect(disk.paths()).toEqual(['Sub/b.md', 'a.md', 'book.xlsx']);
  });

  it('does not share one file between two documents with the same contents', async () => {
    // Held back on disk under its old name, which a new document now takes.
    const book = id('book.xlsx');
    await ws.saveBlob(book, new Blob(['edited']));
    await vi.waitFor(() => expect(useDiskLinks.getState().links[book]!.state).toBe('held'));
    await ws.rename(book, 'renamed.xlsx');
    const same = await ws.createFile(folder, 'book.xlsx', disk.files.get('book.xlsx')!.data);
    await sync();
    expect(diskLinks.isLinked(same.id)).toBe(false);
    expect(link().unsent).toContain('proj/book.xlsx');
  });

  it('finishes a move that was cut off after the copy', async () => {
    await ws.rename(id('a.md'), 'z.md');
    disk.put('z.md', 'A');
    await sync();
    expect(disk.paths()).toEqual(['book.xlsx', 'sub/b.md', 'z.md']);
    expect(link().unsent).toEqual([]);
  });

  it('asks before an older linked folder syncs both ways', async () => {
    const ask = vi.spyOn(dialogs, 'confirm').mockResolvedValue(false);
    const db = await new Promise<IDBDatabase>((ok) => {
      const r = indexedDB.open('mydoc-folder-links');
      r.onsuccess = () => ok(r.result);
    });
    await new Promise<void>((ok) => {
      const tx = db.transaction('links', 'readwrite');
      tx.objectStore('links').put(
        { handle: { name: 'proj' }, watch: false, seen: [] },
        `${ws.id}:${folder}`,
      );
      tx.oncomplete = () => ok();
    });
    await folderSync.load(ws.id, () => true);
    expect(folderSync.isLive(folder)).toBe(false);
    await folderSync.offerTwoWay();
    await folderSync.offerTwoWay();
    expect(ask).toHaveBeenCalledTimes(1);
    await folderSync.setLive(folder, true);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(link().twoWay).toBe(false);
  });

  it('leaves the disk alone when the whole linked folder is deleted here', async () => {
    await ws.trash([folder]);
    later();
    await sync();
    expect(disk.paths()).toHaveLength(3);
  });

  it('does not make a file again that the person deleted on disk and kept here', async () => {
    vi.spyOn(dialogs, 'confirm').mockResolvedValue(false);
    useSettings.getState().update({ diskDeleteAction: 'ask' });
    const a = id('a.md');
    disk.files.delete('a.md');
    await sync();
    await diskRemoved.ask([a]);
    await sync();
    expect(disk.paths()).not.toContain('a.md');
    expect(ws.tree.isTrashed(a)).toBe(false);
  });

  it('waits for permission to write', async () => {
    await ws.createFile(folder, 'new.md', 'x');
    const root = disk.dir() as unknown as { queryPermission: unknown };
    root.queryPermission = async (d: { mode: string }) =>
      d.mode === 'read' ? 'granted' : 'prompt';
    await folderSync.link(folder, root as unknown as FileSystemDirectoryHandle, disk.paths());
    await sync();
    expect(link().state).toBe('needs-permission');
    expect(disk.paths()).not.toContain('new.md');
  });

  it('sends nothing while real-time sync is off, nor deletions from that time afterwards', async () => {
    await folderSync.setLive(folder, false);
    await ws.trash([id('a.md')]);
    await ws.createFile(folder, 'new.md', 'x');
    later();
    await sync();
    expect(disk.paths()).toEqual(['a.md', 'book.xlsx', 'sub/b.md']);
    vi.setSystemTime(Date.now() + 1000);
    await folderSync.setLive(folder, true);
    expect(disk.paths()).toEqual(['a.md', 'book.xlsx', 'new.md', 'sub/b.md']);
  });
});

it('makes names Windows accepts', () => {
  expect(['a:b.md', 'end. ', 'CON.txt', 'ok é.md'].map(diskName)).toEqual([
    'a-b.md',
    'end',
    '_CON.txt',
    'ok é.md',
  ]);
});
