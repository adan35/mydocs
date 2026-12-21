import { describe, expect, it } from 'vitest';
import { MemoryProvider } from '@/storage/memory';
import { Workspace } from './workspace';
import { WorkspaceSession } from './session';

async function setup() {
  const provider = new MemoryProvider();
  const info = await provider.create('Test');
  const ws = await Workspace.open(await provider.open(info.id));
  const s = new WorkspaceSession(ws);
  await s.ready;
  return { ws, s };
}

describe('aliases', () => {
  it('resolves a wiki link by alias, and backlinks follow', async () => {
    const { ws, s } = await setup();
    const guide = await ws.createFile(
      null,
      'Installation Guide.md',
      '---\naliases: [Setup, Onboarding]\n---\nHow to install.',
    );
    const ref = await ws.createFile(null, 'Today.md', 'Start with [[Setup]] and [[Onboarding]].');
    const tree = ws.tree;
    const resolve = (target: string) => s.knowledge.resolveWiki(tree, target)?.id;
    expect(resolve('Setup')).toBe(guide.id);
    expect(resolve('onboarding')).toBe(guide.id);
    expect(resolve('Installation Guide')).toBe(guide.id);
    expect(resolve('Nope')).toBeUndefined();
    expect(s.knowledge.aliasesOf(guide.id)).toEqual(['Setup', 'Onboarding']);
    expect(s.knowledge.backlinks(tree, guide.id)).toEqual([ref.id]);
    expect(s.knowledge.outgoing(tree, ref.id).every((o) => o.targetId === guide.id)).toBe(true);
  });

  it('a file name always beats an alias, and renaming the file keeps alias links working', async () => {
    const { ws, s } = await setup();
    const a = await ws.createFile(null, 'Alpha.md', '---\naliases: [Beta]\n---\n');
    const b = await ws.createFile(null, 'Beta.md', 'The real one.');
    const link = await ws.createFile(null, 'L.md', '[[Beta]]');
    await ws.rename(a.id, 'Alpha Two.md');
    const tree = ws.tree;
    expect(s.knowledge.resolveWiki(tree, 'Beta')?.id).toBe(b.id);
    expect(s.knowledge.outgoing(tree, link.id)[0]!.targetId).toBe(b.id);
  });

  it('drops aliases when they are removed, and ignores those of trashed documents', async () => {
    const { ws, s } = await setup();
    const a = await ws.createFile(null, 'Alpha.md', '---\naliases: [Setup]\n---\n');
    expect(s.knowledge.resolveWiki(ws.tree, 'Setup')?.id).toBe(a.id);
    await ws.saveText(a.id, '---\naliases: [Other]\n---\n');
    expect(s.knowledge.resolveWiki(ws.tree, 'Setup')).toBeUndefined();
    expect(s.knowledge.resolveWiki(ws.tree, 'Other')?.id).toBe(a.id);
    await ws.trash([a.id]);
    expect(s.knowledge.resolveWiki(ws.tree, 'Other')).toBeUndefined();
  });

  it('reports a link as ambiguous when an alias and a file name both answer to it', async () => {
    const { ws, s } = await setup();
    await ws.createFile(null, 'One.md', '---\naliases: [Twin]\n---\n');
    await ws.createFile(null, 'Twin.md', '');
    const l = await ws.createFile(null, 'L.md', '[[Twin]]');
    const ambiguous = s.knowledge.ambiguousLinks(ws.tree, l.id);
    expect(ambiguous).toHaveLength(1);
    expect(ambiguous[0]!.candidates).toHaveLength(2);
  });

  it('finds a document by alias in search and quick open', async () => {
    const { ws, s } = await setup();
    const guide = await ws.createFile(
      null,
      'Installation Guide.md',
      '---\naliases: [Setup]\n---\n',
    );
    const byAlias = s.search.search('Setup', ws.tree).map((h) => h.id);
    expect(byAlias).toContain(guide.id);
    expect(s.search.suggestNames('Setup')).toContain(guide.id);
  });
});
