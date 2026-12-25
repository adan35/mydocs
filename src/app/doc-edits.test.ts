import { afterEach, beforeEach, expect, it } from 'vitest';
import { extractTasks } from '@/domain/tasks';
import { MemoryProvider } from '@/storage/memory';
import { Workspace, setWriteGuard } from './workspace';
import { WorkspaceSession } from './session';
import { useApp } from './app-store';
import { editorActions } from './editor-store';
import { tickTask, type DocTask } from './doc-edits';
import { useShares } from './share';
import { useToasts } from './toast-store';

let workspace: Workspace;

beforeEach(async () => {
  editorActions.reset();
  setWriteGuard(() => true);
  const provider = new MemoryProvider();
  const info = await provider.create('Test');
  workspace = await Workspace.open(await provider.open(info.id));
  useApp.setState({ provider, session: new WorkspaceSession(workspace) });
});
afterEach(() => {
  editorActions.reset();
  useShares.setState({ bindings: {} });
});

async function doc(text: string) {
  const { id } = await workspace.createFile(null, 'Doc.md', text);
  const task = (n: number): DocTask => {
    const t = extractTasks(text)[n]!;
    return { ...t, docId: id, docName: 'Doc', key: `${id}:${t.line}` };
  };
  return { id, task };
}
const undo = () => useToasts.getState().toasts.at(-1)!.action!.run();

it('ticks the right line of an open document with Windows line ends, and undoes it', async () => {
  const { id, task } = await doc('- [ ] one\r\n- [ ] two\r\n- [ ] three');
  // Open, but not shown yet: no editor has read it.
  await editorActions.open(id, { activate: false });
  expect(await tickTask(task(2))).toBe(true);
  expect(editorActions.textOf(id)).toBe('- [ ] one\n- [ ] two\n- [x] three');
  undo();
  await expect.poll(() => editorActions.textOf(id)).toBe('- [ ] one\n- [ ] two\n- [ ] three');
});

it('a double click changes one task, not its twin', async () => {
  const { id, task } = await doc('- [x] Exercise\n- [x] Exercise\n');
  await Promise.all([tickTask(task(0)), tickTask(task(0))]);
  expect(await workspace.readText(id)).toBe('- [ ] Exercise\n- [x] Exercise\n');
});

it('does not touch the local copy of a closed shared document', async () => {
  const { id, task } = await doc('- [ ] one\n');
  useShares.setState({ bindings: { [id]: { id: 's' } as never } });
  expect(await tickTask(task(0))).toBe(false);
  expect(await workspace.readText(id)).toBe('- [ ] one\n');
});
