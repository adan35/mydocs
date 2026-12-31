import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryProvider } from '@/storage/memory';
import { useApp } from './app-store';
import { api } from './cloud';
import { editorActions } from './editor-store';
import { WorkspaceSession } from './session';
import { needsSorting, openShared, setBinding, sortShared, useShares } from './share';
import { Workspace, setWriteGuard } from './workspace';

vi.mock('./cloud', async (original) => ({
  ...(await original<typeof import('./cloud')>()),
  api: vi.fn(),
}));

let ws: Workspace;
const paths = () =>
  ws.tree
    .childrenOf(null)
    .flatMap(function walk(e): string[] {
      return [ws.tree.pathOf(e.id), ...ws.tree.childrenOf(e.id).flatMap(walk)];
    })
    .sort();

beforeEach(async () => {
  editorActions.reset();
  setWriteGuard(() => true);
  const provider = new MemoryProvider();
  ws = await Workspace.open(await provider.open((await provider.create('Test')).id));
  useApp.setState({ provider, session: new WorkspaceSession(ws) });
  vi.mocked(api).mockImplementation((path) => {
    const [owner, folder] = {
      a: ['Adan', undefined],
      b: ['Fahad', 'Launch/Money'],
    }[path.slice('/api/shares/'.length)]!;
    return Promise.resolve({
      name: 'Plan.md',
      owner: { name: owner },
      role: 'edit',
      files: {},
      folder,
    });
  });
});
afterEach(() => {
  editorActions.reset();
  useShares.setState({ bindings: {} });
});

it('puts each document in the folder of who shared it, once', async () => {
  const [one, two] = await Promise.all([openShared('a'), openShared('a')]);
  expect(one).toBe(two);
  await openShared('b');
  expect(paths()).toEqual([
    'Shared',
    'Shared/Adan',
    'Shared/Adan/Plan.md',
    'Shared/Fahad',
    'Shared/Fahad/Launch',
    'Shared/Fahad/Launch/Money',
    'Shared/Fahad/Launch/Money/Plan.md',
  ]);
  expect(needsSorting()).toBe(false);
});

it('sorts documents that arrived before, and leaves everything else alone', async () => {
  const old = await ws.createFolder(null, 'Shared with me');
  const a = await ws.createFile(old.id, 'Plan.md', 'text');
  const launch = await ws.createFolder(old.id, 'Launch');
  const money = await ws.createFolder(launch.id, 'Money');
  const b = await ws.createFile(money.id, 'Budget.md', '');
  await ws.createFile(old.id, 'My own.md', '');
  const moved = await ws.createFile(null, 'Moved by hand.md', '');
  const mine = await ws.createFolder(old.id, 'Mine');
  const kept = await ws.createFile(mine.id, 'Kept.md', '');
  setBinding(kept.id, { id: 'a', role: 'edit' });
  setBinding(a.id, { id: 'a', role: 'edit' });
  setBinding(b.id, { id: 'b', role: 'edit' });
  setBinding(moved.id, { id: 'a', role: 'edit' });
  expect(needsSorting()).toBe(true);
  await sortShared();
  expect(paths()).toEqual([
    'Moved by hand.md',
    'Shared',
    'Shared/Adan',
    'Shared/Adan/Plan.md',
    'Shared/Fahad',
    'Shared/Fahad/Launch',
    'Shared/Fahad/Launch/Money',
    'Shared/Fahad/Launch/Money/Budget.md',
    'Shared/Mine',
    'Shared/Mine/Kept.md',
    'Shared/My own.md',
  ]);
  expect(await ws.readText(a.id)).toBe('text');
  expect(needsSorting()).toBe(false);
});
