import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { MemoryProvider } from '@/storage/memory';
import * as client from '@/lib/convert/client';
import { Workspace } from './workspace';
import { WorkspaceSession } from './session';

const fixture = (name: string) => new Blob([readFileSync(`fixtures/${name}`) as BlobPart]);

async function setup() {
  const provider = new MemoryProvider();
  const store = await provider.open((await provider.create('T')).id);
  const open = async () => {
    const workspace = await Workspace.open(store);
    const session = new WorkspaceSession(workspace);
    await session.ready;
    await vi.waitFor(async () => {
      await session.files.idle();
      expect(session.files.progress().left).toBe(0);
    });
    return { workspace, session };
  };
  return { store, open };
}

const until = async (s: WorkspaceSession) =>
  vi.waitFor(async () => {
    await s.files.idle();
    expect(s.files.progress().left).toBe(0);
  });

describe('text inside files', () => {
  it('is searchable for Word, Excel (old and new) and PowerPoint', async () => {
    const { open } = await setup();
    const { workspace: ws, session: s } = await open();
    await ws.createFile(null, 'field.docx', fixture('field-notes.docx'));
    await ws.createFile(null, 'sales.xlsx', fixture('sales.xlsx'));
    await ws.createFile(null, 'old.xls', fixture('functions.xls'));
    const slide = (t: string) =>
      strToU8(`<p:sld><p:txBody><a:p><a:r><a:t>${t}</a:t></a:r></a:p></p:txBody></p:sld>`);
    const pptx = zipSync({
      'ppt/presentation.xml': strToU8(
        '<p:presentation><p:sldIdLst><p:sldId r:id="a"/><p:sldId r:id="b"/></p:sldIdLst></p:presentation>',
      ),
      'ppt/_rels/presentation.xml.rels': strToU8(
        '<Relationships><Relationship Id="a" Target="slides/1.xml"/><Relationship Id="b" Target="slides/2.xml"/></Relationships>',
      ),
      'ppt/slides/1.xml': slide('Welcome'),
      'ppt/slides/2.xml': slide('Quarterly zebra results'),
    });
    const deck = await ws.createFile(null, 'deck.pptx', new Blob([pptx as BlobPart]));
    await until(s);
    expect(s.files.progress()).toEqual({ total: 4, left: 0, unreadable: 0 });
    expect(s.search.search('zebra', ws.tree)).toMatchObject([
      { id: deck.id, place: { kind: 'slide', n: 2 } },
    ]);
    for (const name of ['field.docx', 'sales.xlsx', 'old.xls']) {
      const e = ws.tree.findByPath(name)!;
      const word = /[a-z]{6,}/i.exec(s.files.get(e.id)!.text.slice(20))![0];
      expect(s.search.search(word, ws.tree).map((h) => h.id)).toContain(e.id);
    }
  });

  it('is read once: kept over restarts and renames, dropped when deleted, redone on change', async () => {
    const { store, open } = await setup();
    const first = await open();
    const e = await first.workspace.createFile(null, 'a.docx', fixture('field-notes.docx'));
    await until(first.session);
    await first.workspace.rename(e.id, 'b.docx');
    const spy = vi.spyOn(client, 'convertInBackground');
    const { workspace: ws, session: s } = await open();
    expect(s.files.get(e.id)?.text).toBeTruthy();
    expect(spy).not.toHaveBeenCalled();

    await ws.saveBlob(e.id, new Blob(['not a document']));
    expect(s.files.get(e.id)).toBeUndefined();
    s.files.sync();
    await until(s);
    expect(s.files.progress()).toEqual({ total: 1, left: 0, unreadable: 1 });

    expect((await store.listMeta('text:')).size).toBe(1);
    await ws.trash([e.id]);
    await ws.deletePermanently([e.id]);
    expect((await store.listMeta('text:')).size).toBe(0);
    spy.mockRestore();
  });

  it('does not serve old text for a file that changed while the app was closed', async () => {
    const { store, open } = await setup();
    const { workspace: ws, session: s } = await open();
    const e = await ws.createFile(null, 'a.docx', fixture('field-notes.docx'));
    await until(s);
    s.dispose();
    await store.commit({ putEntries: [{ ...e, updatedAt: e.updatedAt + 1 }] });
    const again = new WorkspaceSession(await Workspace.open(store));
    await again.files.load();
    expect(again.files.get(e.id)).toBeUndefined();
  });

  it('gives up on a file that keeps taking the worker down', async () => {
    const spy = vi
      .spyOn(client, 'convertInBackground')
      .mockRejectedValue(new client.WorkerLost('gone'));
    const { open } = await setup();
    const { workspace: ws, session: s } = await open();
    await ws.createFile(null, 'bomb.docx', new Blob(['x']));
    await until(s);
    expect(spy).toHaveBeenCalledTimes(3);
    expect(s.files.progress().unreadable).toBe(1);
    spy.mockRestore();
  });

  it('indexes a document saved while the workspace is still being indexed', async () => {
    const { store, open } = await setup();
    const { workspace: ws } = await open();
    const docs = await ws.createFiles(
      Array.from({ length: 300 }, (_, i) => ({ parentId: null, name: `d${i}.md`, content: 'x' })),
    );
    const again = await Workspace.open(store);
    const s = new WorkspaceSession(again);
    await again.saveText(docs[299]!.id, 'giraffe');
    await s.ready;
    expect(s.search.search('giraffe', again.tree).map((h) => h.id)).toEqual([docs[299]!.id]);
  });
});
