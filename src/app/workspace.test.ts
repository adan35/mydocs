import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryProvider, type MemoryWorkspaceStore } from '@/storage/memory';
import { IndexedDbProvider } from '@/storage/indexeddb';
import { Workspace, MAX_VERSIONS_PER_DOC } from './workspace';
import { WorkspaceSession } from './session';
import { importItems, readAsTextIfText, UNREADABLE_REASON } from './importer';
import { buildZip } from './exporter';
import { unzipSync, strFromU8, zipSync, strToU8 } from 'fflate';

async function openWs() {
  const provider = new MemoryProvider();
  const info = await provider.create('Test');
  const store = (await provider.open(info.id)) as MemoryWorkspaceStore;
  return { ws: await Workspace.open(store), store };
}

describe('Workspace', () => {
  let ws: Workspace;
  let store: MemoryWorkspaceStore;
  beforeEach(async () => ({ ws, store } = await openWs()));

  it('creates files and folders with unique names', async () => {
    const f = await ws.createFolder(null, 'Docs');
    const a = await ws.createFile(f.id, 'a.md', '# A');
    const b = await ws.createFile(f.id, 'A.md', '# B');
    expect(a.name).toBe('a.md');
    expect(b.name).toBe('A (2).md');
    expect(await ws.readText(b.id)).toBe('# B');
    await expect(ws.createFile(f.id, 'bad/name.md')).rejects.toThrow(/slashes/);
    await expect(ws.createFolder(f.id, 'a.md', { uniquify: false })).rejects.toThrow(
      /already exists/,
    );
  });

  it('persists atomically and survives reopen', async () => {
    const d = await ws.createFile(null, 'x.md', 'hello');
    await ws.saveText(d.id, 'hello world');
    const reopened = await Workspace.open(store);
    expect(await reopened.readText(d.id)).toBe('hello world');
    expect(reopened.get(d.id)?.size).toBe(11);
  });

  it('keeps memory consistent when a write fails', async () => {
    const d = await ws.createFile(null, 'x.md', 'one');
    store.failNextCommit = true;
    await expect(ws.saveText(d.id, 'two')).rejects.toThrow();
    expect(await ws.readText(d.id)).toBe('one');
    await ws.saveText(d.id, 'two');
    expect(await ws.readText(d.id)).toBe('two');
  });

  it('retains the previous text in version history when a failed save is retried', async () => {
    const d = await ws.createFile(null, 'history.md', 'Original text');
    store.failNextCommit = true;
    await expect(ws.saveText(d.id, 'Updated text')).rejects.toThrow();
    await ws.saveText(d.id, 'Updated text');
    expect(await ws.listVersions(d.id)).toEqual(
      expect.arrayContaining([expect.objectContaining({ text: 'Original text' })]),
    );
  });

  it('retains the previous binary version when a failed save is retried', async () => {
    const d = await ws.createFile(null, 'data.xlsx', new Blob(['Original bytes']));
    store.failNextCommit = true;
    await expect(ws.saveBlob(d.id, new Blob(['Updated bytes']))).rejects.toThrow();
    await ws.saveBlob(d.id, new Blob(['Updated bytes']));
    const versions = await ws.listVersions(d.id);
    expect(versions).toHaveLength(1);
    expect(await versions[0]!.blob!.text()).toBe('Original bytes');
  });

  it('keeps cached text when replacing it with binary content fails', async () => {
    const d = await ws.createFile(null, 'Notes.md', 'Original text');
    store.failNextCommit = true;
    await expect(ws.replaceContent(d.id, new Blob(['Binary replacement']))).rejects.toThrow();
    expect(ws.allTexts().get(d.id)).toBe('Original text');
    expect(await ws.readText(d.id)).toBe('Original text');
  });

  it('rewrites links when documents move or are renamed', async () => {
    const docs = await ws.createFolder(null, 'docs');
    const api = await ws.createFile(docs.id, 'API.md', '# API\n\nBack to [readme](../README.md).');
    const readme = await ws.createFile(
      null,
      'README.md',
      'See [API](./docs/API.md#auth) and [[API]].',
    );
    const archive = await ws.createFolder(null, 'Archive Area');

    await ws.move([api.id], archive.id);
    expect(await ws.readText(readme.id)).toBe(
      'See [API](./Archive%20Area/API.md#auth) and [[API]].',
    );
    expect(await ws.readText(api.id)).toBe('# API\n\nBack to [readme](../README.md).');

    await ws.rename(api.id, 'Reference.md');
    expect(await ws.readText(readme.id)).toBe(
      'See [API](./Archive%20Area/Reference.md#auth) and [[Reference]].',
    );

    await ws.move([readme.id], docs.id);
    expect(await ws.readText(readme.id)).toBe(
      'See [API](../Archive%20Area/Reference.md#auth) and [[Reference]].',
    );
    expect(await ws.readText(api.id)).toBe('# API\n\nBack to [readme](../docs/README.md).');
  });

  it('resolves an imported vault the way Obsidian does, inside its own folder', async () => {
    const enc = (path: string, text: string) => ({ path, file: new Blob([text]) });
    const s = new WorkspaceSession(ws);
    await ws.createFile(null, 'Index.md', 'mine');
    await importItems(
      ws,
      null,
      [
        enc('Vault/Index.md', 'x'),
        enc('Vault/Projects/Plan.md', '[[People/Ana]] [[Index]] [a](People/Ana.md) [[../Index]]'),
        enc('Vault/People/Ana.md', 'Ana'),
        enc('Vault/.obsidian/app.json', '{}'),
        enc('Vault/.trash/Old.md', 'old'),
      ],
      async () => ({ action: 'skip', applyToAll: true }),
    );
    await s.ready;
    const at = (p: string) => ws.tree.findByPath(p)!;
    expect(at('Vault/.obsidian') ?? at('Vault/.trash')).toBeUndefined();
    const plan = at('Vault/Projects/Plan.md');
    const ana = at('Vault/People/Ana.md');
    const index = at('Vault/Index.md');
    const targets = () => s.knowledge.outgoing(ws.tree, plan.id).map((o) => o.targetId);
    expect(targets()).toEqual([ana.id, index.id, ana.id, index.id]);

    // Renaming the vault keeps every link; moving a note away rewrites only what would break.
    await ws.rename(at('Vault').id, 'Brain');
    expect(await ws.readText(plan.id)).toContain('[[People/Ana]] [[Index]] [a](People/Ana.md)');
    const other = await ws.createFolder(null, 'Other');
    await ws.move([ana.id, plan.id], other.id);
    expect(targets()).toEqual([ana.id, index.id, ana.id, index.id]);
    await ws.rename(ana.id, 'Anna.md');
    expect(targets()).toEqual([ana.id, index.id, ana.id, index.id]);
  });

  it('keeps wiki links on the same document when names repeat', async () => {
    const s = new WorkspaceSession(ws);
    const x = await ws.createFolder(null, 'X');
    const deep = await ws.createFolder(x.id, 'Deep');
    await ws.createFile(deep.id, 'Note.md', 'deep');
    const near = await ws.createFile(x.id, 'Note.md', 'near');
    const root = await ws.createFile(null, 'Note.md', 'root');
    const doc = await ws.createFile(null, 'doc.md', '[[Note]]');
    const sibling = await ws.createFile(x.id, 'sibling.md', '[[Note]]');
    await s.ready;
    const target = (id: string) => s.knowledge.outgoing(ws.tree, id)[0]!.targetId;
    expect([target(doc.id), target(sibling.id)]).toEqual([root.id, near.id]);
    await ws.move([doc.id], x.id);
    expect(await ws.readText(doc.id)).toBe('[[/Note]]');
    expect(target(doc.id)).toBe(root.id);
    await ws.rename(root.id, 'Main.md');
    expect(await ws.readText(doc.id)).toBe('[[/Main]]');
    await ws.rename(near.id, 'Main.md');
    expect(target(doc.id)).toBe(root.id);
    expect(target(sibling.id)).toBe(near.id);
  });

  it('rewrites ![[embeds]] of notes and images on rename', async () => {
    await ws.createFile(null, 'Methodology.md', '# Methodology\n\n## Sampling\n');
    const pic = await ws.createFile(null, 'photo.png', '');
    const note = await ws.createFile(
      null,
      'Notes.md',
      '![[Methodology#Sampling]] and [[Methodology]] and ![[photo.png]]',
    );
    const methodology = ws.tree.findByPath('Methodology.md')!;
    await ws.rename(methodology.id, 'Methods.md');
    await ws.rename(pic.id, 'site.png');
    expect(await ws.readText(note.id)).toBe(
      '![[Methods#Sampling]] and [[Methods]] and ![[site.png]]',
    );
  });

  it('refuses to move a folder into its own descendant', async () => {
    const a = await ws.createFolder(null, 'A');
    const b = await ws.createFolder(a.id, 'B');
    await expect(ws.move([a.id], b.id)).rejects.toThrow(/into itself/);
    expect(ws.get(a.id)?.parentId).toBeNull();
  });

  it('trashes, restores and permanently deletes', async () => {
    const f = await ws.createFolder(null, 'F');
    const d = await ws.createFile(f.id, 'd.md', 'x');
    await ws.trash([f.id, d.id]);
    expect(ws.tree.isTrashed(d.id)).toBe(true);
    expect(ws.tree.trashedRoots().map((e) => e.id)).toEqual([f.id]);
    await ws.restore([f.id]);
    expect(ws.tree.isTrashed(d.id)).toBe(false);
    await ws.trash([f.id]);
    await ws.deletePermanently([f.id]);
    expect(ws.get(d.id)).toBeUndefined();
    expect(store.contents.has(d.id)).toBe(false);
  });

  it('restores to root when the original folder is gone, avoiding name clashes', async () => {
    const f = await ws.createFolder(null, 'F');
    const d = await ws.createFile(f.id, 'n.md', 'x');
    await ws.createFile(null, 'n.md', 'y');
    await ws.trash([d.id]);
    await ws.trash([f.id]);
    await ws.deletePermanently([f.id]);
    // d was trashed separately but lived inside f; deleting f removed it as a descendant.
    expect(ws.get(d.id)).toBeUndefined();
    const g = await ws.createFolder(null, 'G');
    const e = await ws.createFile(g.id, 'n.md', 'z');
    await ws.trash([e.id]);
    await ws.trash([g.id]);
    const [restored] = await ws.restore([e.id]);
    expect(restored?.parentId).toBeNull();
    expect(restored?.name).toBe('n (2).md');
  });

  it('restores a separately trashed child into its folder when both come back together', async () => {
    const g = await ws.createFolder(null, 'Guides');
    const d = await ws.createFile(g.id, 'guide.md', 'x');
    await ws.trash([d.id]);
    await ws.trash([g.id]);
    await ws.restore([d.id, g.id]);
    expect(ws.get(d.id)?.parentId).toBe(g.id);
    expect(ws.tree.isTrashed(d.id)).toBe(false);
  });

  it('duplicates folders deeply', async () => {
    const f = await ws.createFolder(null, 'F');
    await ws.createFile(f.id, 'a.md', 'A');
    const copy = await ws.duplicate(f.id);
    expect(copy.name).toBe('F copy');
    const kids = ws.tree.childrenOf(copy.id);
    expect(kids.map((k) => k.name)).toEqual(['a.md']);
    expect(await ws.readText(kids[0]!.id)).toBe('A');
  });

  it('snapshots versions, caps them and restores', async () => {
    const d = await ws.createFile(null, 'v.md', 'v1');
    await ws.saveText(d.id, 'v2');
    await ws.saveText(d.id, 'v3'); // within the interval: no new snapshot
    let versions = await ws.listVersions(d.id);
    expect(versions.map((v) => v.text)).toEqual(['v1']);
    await ws.restoreVersion(d.id, versions[0]!.id);
    expect(await ws.readText(d.id)).toBe('v1');
    versions = await ws.listVersions(d.id);
    expect(versions.map((v) => v.text)).toContain('v3');
    for (let i = 0; i < MAX_VERSIONS_PER_DOC + 5; i++) await ws.saveText(d.id, `x${i}`, 'recovery');
    expect((await ws.listVersions(d.id)).length).toBeLessThanOrEqual(MAX_VERSIONS_PER_DOC);
  });

  it('names versions, keeps them when old ones are dropped, and still snapshots edits', async () => {
    const d = await ws.createFile(null, 'v.md', 'draft');
    await ws.nameVersion(d.id, 'Sent to Ali');
    const names = async () => (await ws.listVersions(d.id)).flatMap((v) => v.name ?? []);
    expect((await ws.listVersions(d.id))[0]).toMatchObject({ name: 'Sent to Ali', text: 'draft' });
    for (let i = 0; i < MAX_VERSIONS_PER_DOC + 5; i++) await ws.saveText(d.id, `x${i}`, 'recovery');
    expect(await names()).toEqual(['Sent to Ali']);
    const all = await ws.listVersions(d.id);
    expect(all.length).toBeLessThanOrEqual(MAX_VERSIONS_PER_DOC + 1);
    const other = all.find((v) => !v.name)!;
    await ws.nameVersion(d.id, 'Second', other.id);
    expect((await names()).sort()).toEqual(['Second', 'Sent to Ali']);
    await ws.nameVersion(d.id, '', other.id);
    expect(await names()).toEqual(['Sent to Ali']);
    expect(await ws.readText(d.id)).toBe(`x${MAX_VERSIONS_PER_DOC + 4}`);
  });

  it('edits tags in documents', async () => {
    const d = await ws.createFile(null, 't.md', 'Hello #a');
    await ws.addTag(d.id, 'b');
    await ws.renameTag([d.id], 'a', 'c');
    const text = await ws.readText(d.id);
    expect(text).toContain('#c');
    expect(text).toContain('- b');
  });
});

describe('WorkspaceSession indexes', () => {
  it('searches content, names and tags, and finds backlinks', async () => {
    const { ws } = await openWs();
    const s = new WorkspaceSession(ws);
    await s.ready;
    const docs = await ws.createFolder(null, 'Backend');
    const auth = await ws.createFile(
      docs.id,
      'AUTHENTICATION.md',
      '# Auth\n\nThe authentication service validates tokens. #security',
    );
    const readme = await ws.createFile(
      null,
      'README.md',
      'Read [auth](./Backend/AUTHENTICATION.md).',
    );
    const hits = s.search.search('validates', ws.tree);
    expect(hits[0]?.id).toBe(auth.id);
    expect(hits[0]?.snippet?.text).toContain('authentication service validates');
    expect(s.search.search('authen', ws.tree)[0]?.id).toBe(auth.id); // prefix
    expect(s.search.search('authenticaton', ws.tree)[0]?.id).toBe(auth.id); // fuzzy
    expect(s.search.search('security', ws.tree, { tag: 'security' })[0]?.id).toBe(auth.id);
    expect(s.knowledge.backlinks(ws.tree, auth.id)).toEqual([readme.id]);
    await ws.trash([auth.id]);
    expect(s.search.search('validates', ws.tree)).toEqual([]);
  });
});

describe('import / export', () => {
  it('imports nested folders, resolves conflicts and blocks traversal', async () => {
    const { ws } = await openWs();
    const file = (s: string) => new Blob([s]);
    const items = [
      { path: 'project/README.md', file: file('# Readme') },
      { path: 'project/docs/API.md', file: file('# API') },
      { path: 'project/notes/TODO.md', file: file('- [ ] x') },
      { path: '../../evil.md', file: file('x') },
      { path: 'project/node_modules/pkg/index.js', file: file('x') },
      {
        path: 'project/img.png',
        file: new Blob([new Uint8Array([137, 80, 78, 71, 0, 1])], { type: 'image/png' }),
      },
    ];
    const r1 = await importItems(ws, null, items, async () => ({
      action: 'keep-both',
      applyToAll: true,
    }));
    expect(r1.files).toBe(4);
    expect(r1.skipped.map((s) => s.reason)).toEqual(['Unsafe path.']);
    expect(ws.tree.findByPath('project/docs/API.md')).toBeTruthy();
    expect(ws.tree.findByPath('project/img.png')?.encoding).toBe('binary');
    expect(ws.tree.findByPath('project/node_modules/pkg/index.js')).toBeUndefined();

    const r2 = await importItems(
      ws,
      null,
      [{ path: 'project/README.md', file: file('# New') }],
      async () => ({ action: 'replace', applyToAll: false }),
    );
    expect(r2.replaced).toBe(1);
    expect(await ws.readText(ws.tree.findByPath('project/README.md')!.id)).toBe('# New');

    const r3 = await importItems(
      ws,
      null,
      [{ path: 'project/README.md', file: file('# Third') }],
      async () => ({ action: 'keep-both', applyToAll: false }),
    );
    expect(r3.files).toBe(1);
    expect(ws.tree.findByPath('project/README (2).md')).toBeTruthy();
  });

  it('asks about duplicates inside one import and batches new files', async () => {
    const { ws } = await openWs();
    const asked: string[] = [];
    let treeEvents = 0;
    ws.subscribe((e) => void (e.type === 'tree' && treeEvents++));
    const items = [
      ...Array.from({ length: 300 }, (_, i) => ({ path: `n/${i}.md`, file: new Blob([`${i}`]) })),
      { path: 'n/0.md', file: new Blob(['dup']) },
    ];
    const r = await importItems(ws, null, items, async (name) => {
      asked.push(name);
      return { action: 'keep-both', applyToAll: false };
    });
    expect(asked).toEqual(['0.md']);
    expect(r.files).toBe(301);
    expect(ws.tree.findByPath('n/0 (2).md')).toBeTruthy();
    expect(await ws.readText(ws.tree.findByPath('n/299.md')!.id)).toBe('299');
    // One folder plus a handful of batches, not one event per file.
    expect(treeEvents).toBeLessThan(10);
  });

  it('skips files that cannot be read instead of stopping the import', async () => {
    const { ws } = await openWs();
    // A File whose disk contents changed or got locked after it was listed.
    const stale = (size: number) =>
      Object.assign(new Blob(['x'.repeat(size)]), {
        arrayBuffer: () =>
          Promise.reject(
            new DOMException('The requested file could not be read', 'NotReadableError'),
          ),
      });
    const fresh = { getFile: async () => new File(['# Fresh'], 'fresh.md') };
    const locked = {
      getFile: () => Promise.reject(new DOMException('locked', 'NotReadableError')),
    };
    const items = [
      { path: 'f/a.md', file: new Blob(['# A']) },
      { path: 'f/locked.md', file: stale(3), handle: locked as unknown as FileSystemFileHandle },
      { path: 'f/fresh.md', file: stale(3), handle: fresh as unknown as FileSystemFileHandle },
      { path: 'f/listed.md', file: new Blob(), unreadable: true },
      { path: 'f/image.png', file: stale(10) },
      { path: 'f/z.md', file: new Blob(['# Z']) },
    ];
    const r = await importItems(ws, null, items, async () => ({
      action: 'skip',
      applyToAll: true,
    }));
    expect(r.files).toBe(3);
    expect(r.skipped.map((s) => s.path)).toEqual(['f/locked.md', 'f/listed.md', 'f/image.png']);
    expect(r.skipped.every((s) => s.reason === UNREADABLE_REASON)).toBe(true);
    expect(await ws.readText(ws.tree.findByPath('f/fresh.md')!.id)).toBe('# Fresh');
    expect(await ws.readText(ws.tree.findByPath('f/z.md')!.id)).toBe('# Z');
  });

  it('imports zip archives without zip-slip', async () => {
    const { ws } = await openWs();
    const zip = zipSync({ 'a/b.md': strToU8('# B'), '../escape.md': strToU8('x') });
    const r = await importItems(
      ws,
      null,
      [{ path: 'arch.zip', file: new Blob([zip]) }],
      async () => ({ action: 'skip', applyToAll: true }),
    );
    expect(ws.tree.findByPath('arch/a/b.md')).toBeTruthy();
    expect(r.skipped.some((s) => s.reason === 'Unsafe path.')).toBe(true);
  });

  it('exports a zip with structure, excluding trash', async () => {
    const { ws } = await openWs();
    const f = await ws.createFolder(null, 'F');
    await ws.createFile(f.id, 'a.md', 'A');
    const t = await ws.createFile(null, 'gone.md', 'G');
    await ws.createFolder(null, 'Empty');
    await ws.trash([t.id]);
    const { blob, missing } = await buildZip(ws, null);
    expect(missing).toEqual([]);
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    expect(Object.keys(files).sort()).toEqual(['Empty/', 'F/a.md']);
    expect(strFromU8(files['F/a.md']!)).toBe('A');
  });

  it('detects text vs binary', async () => {
    expect(await readAsTextIfText(new Blob(['﻿hello']), 'x.md')).toBe('hello');
    expect(await readAsTextIfText(new Blob([new Uint8Array([0, 1, 2])]), 'blob.bin')).toBeNull();
    expect(await readAsTextIfText(new Blob(['plain']), 'LICENSE')).toBe('plain');
  });
});

describe('IndexedDB provider', () => {
  it('round-trips a workspace', async () => {
    const provider = new IndexedDbProvider();
    const info = await provider.create('IDB');
    const ws = await Workspace.open(await provider.open(info.id));
    const d = await ws.createFile(null, 'x.md', 'idb');
    await ws.saveText(d.id, 'idb 2');
    ws.store.close();
    const again = await Workspace.open(await provider.open(info.id));
    expect(await again.readText(d.id)).toBe('idb 2');
    expect((await provider.list()).map((w) => w.name)).toContain('IDB');
    again.store.close();
    await provider.remove(info.id);
    expect((await provider.list()).map((w) => w.id)).not.toContain(info.id);
  });
});

describe('schema migrations', () => {
  it('stamps the schema version and refuses workspaces from a newer version', async () => {
    const { SCHEMA_VERSION } = await import('./migrations');
    const { store } = await openWs();
    expect(await store.getMeta('schemaVersion')).toBe(SCHEMA_VERSION);
    await store.setMeta('schemaVersion', SCHEMA_VERSION + 1);
    await expect(Workspace.open(store)).rejects.toThrow(/newer version/);
  });

  it('keeps the old bytes when an import replaces a binary file, also with text', async () => {
    const { ws } = await openWs();
    const f = await ws.createFile(null, 'book.xlsx', new Blob(['old']));
    await ws.replaceContent(f.id, new Blob(['new']));
    await ws.replaceContent(f.id, 'now text');
    const versions = await ws.listVersions(f.id);
    expect((await Promise.all(versions.map((v) => v.blob!.text()))).sort()).toEqual(['new', 'old']);
    await ws.restoreVersion(f.id, versions.find((v) => v.blob!.size === 3)!.id);
    expect(ws.get(f.id)!.encoding).toBe('binary');
    expect((await ws.listVersions(f.id)).length).toBe(3);
  });

  it('saves binary files with versions and restores them', async () => {
    const { ws } = await openWs();
    const f = await ws.createFile(null, 'book.xlsx', new Blob([new Uint8Array([1, 2, 3])]));
    await ws.saveBlob(f.id, new Blob([new Uint8Array([4, 5])]));
    expect(new Uint8Array(await (await ws.readBlob(f.id))!.arrayBuffer())).toEqual(
      new Uint8Array([4, 5]),
    );
    const [v] = await ws.listVersions(f.id);
    expect(v!.blob).toBeDefined();
    await ws.restoreVersion(f.id, v!.id);
    expect(new Uint8Array(await (await ws.readBlob(f.id))!.arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect(ws.get(f.id)!.size).toBe(3);
    // The bytes that were replaced by the restore are kept too.
    expect((await ws.listVersions(f.id)).filter((x) => x.blob).length).toBe(2);
    await ws.nameVersion(f.id, 'Final');
    for (let i = 0; i < MAX_VERSIONS_PER_DOC + 2; i++)
      await ws.restoreVersion(f.id, (await ws.listVersions(f.id)).find((x) => !x.name)!.id);
    expect((await ws.listVersions(f.id)).find((x) => x.name === 'Final')?.blob?.size).toBe(3);
  });
});
