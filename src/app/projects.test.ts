import { afterEach, beforeEach, expect, it } from 'vitest';
import { SPRINTS_FILE, SPRINTS_STARTER, type Sprint } from '@/domain/sprints';
import { cutTask, insertBlock, taskWords, uncutTask, withWords } from '@/domain/tasks';
import { MemoryProvider } from '@/storage/memory';
import { useApp } from './app-store';
import { useDialogs } from './dialog-store';
import { deleteTask, type DocTask } from './doc-edits';
import { editorActions } from './editor-store';
import {
  finishSprint,
  planTasks,
  renameSprint,
  reopenSprint,
  saveSprint,
  type Planning,
} from './planning';
import { addTask, newProject, setTaskProject } from './projects';
import { WorkspaceSession } from './session';
import { useShares } from './share';
import { useToasts } from './toast-store';
import { Workspace, setWriteGuard } from './workspace';

let ws: Workspace;
let session: WorkspaceSession;
const WEEK: Sprint = {
  id: 1,
  name: 'Dec 31 to Jan 6',
  start: '2026-12-31',
  end: '2027-01-06',
  done: false,
};
const NEXT: Sprint = {
  id: 2,
  name: 'Jan 7 to Jan 13',
  start: '2027-01-07',
  end: '2027-01-13',
  done: false,
};
const LIST = 'Doerwise/Dec 31 to Jan 6/DeepDopple/Tasks.md';
const BACKLOG = 'Doerwise/Backlog/DeepDopple/Tasks.md';

beforeEach(async () => {
  editorActions.reset();
  setWriteGuard(() => true);
  const provider = new MemoryProvider();
  ws = await Workspace.open(await provider.open((await provider.create('Test')).id));
  session = new WorkspaceSession(ws);
  useApp.setState({ provider, session });
});
afterEach(() => {
  editorActions.reset();
  useShares.setState({ bindings: {} });
});

const id = (path: string) => ws.tree.findByPath(path)!.id;
const text = (path: string) => ws.readText(id(path));
const undo = () => useToasts.getState().toasts.at(-1)!.action!.run();
/** Answers the prompts that open, in turn. */
async function answer(...values: string[]) {
  for (const v of values) {
    await expect.poll(() => useDialogs.getState().stack.length).toBe(1);
    const d = useDialogs.getState().stack[0]!;
    if (d.kind === 'prompt') d.resolve(v);
  }
}
/** Tasks of a document as the Board has them. */
const tasks = (path: string) => tasksOf(id(path));
function tasksOf(docId: string): DocTask[] {
  const folder = ws.tree.parentOf(docId);
  const list = folder && session.knowledge.projects(ws.tree).get(folder.id);
  return session.knowledge.tasksOf(docId).map((t) => ({
    ...t,
    docId,
    docName: '',
    key: `${docId}:${t.line}`,
    project: list ? folder!.name : undefined,
    listed: list === docId,
  }));
}
const planning = (sprint: number, list: DocTask[], backlog: DocTask[] = []): Planning => ({
  docId: session.knowledge.sprintList(ws.tree)!.id,
  open: [WEEK, NEXT],
  finished: [],
  tasks: new Map([[sprint, list]]),
  backlog,
  nextId: 3,
});

async function team() {
  await ws.createFile(null, SPRINTS_FILE, SPRINTS_STARTER);
  await saveSprint(1, WEEK, id(SPRINTS_FILE));
  await saveSprint(2, NEXT, id(SPRINTS_FILE));
  const made = newProject();
  await answer('DeepDopple', 'Doerwise');
  expect(await made).toBe('DeepDopple');
}

it('keeps tasks in team, sprint and project folders', async () => {
  await team();
  // The list of sprints moved into the team's folder with all that is in it.
  expect(ws.tree.findByPath('Sprints.md')).toBeUndefined();
  expect(await text('Doerwise/Sprints.md')).toContain('| 2 | Jan 7 to Jan 13 |');
  // Two at once make one folder.
  await Promise.all([
    addTask('specs', '', '', 1, 'DeepDopple'),
    addTask('demo', '', '', 1, 'deepdopple'),
  ]);
  await addTask('later', '', '', 0, 'DeepDopple');
  expect(await text(LIST)).toContain('- [ ] specs #sprint/1\n- [ ] demo #sprint/1\n');
  expect(await text(BACKLOG)).toContain('- [ ] later\n');
  expect(ws.tree.liveFiles()).toHaveLength(3);
});

it('moves a task along with its sprint, with its sub-items, and undoes it', async () => {
  await team();
  await addTask('specs', '', '', 1, 'DeepDopple');
  const start = `${await text(LIST)}  - [ ] draft\n\n    a note\n- [ ] demo #sprint/1\n`;
  await ws.updateTexts([id(LIST)], () => start);
  const before = await text(BACKLOG);
  await planTasks([tasks(LIST)[0]!], { sprint: 0 }, 'Moved');
  expect(await text(BACKLOG)).toContain('- [ ] specs\n  - [ ] draft\n\n    a note\n');
  expect(await text(LIST)).toMatch(/# Tasks\n\n- \[ \] demo #sprint\/1\n$/);
  undo();
  await expect.poll(() => text(LIST)).toBe(start);
  await expect.poll(() => text(BACKLOG)).toBe(before);

  // A sub-task stays with the task it is part of; its tag says where it is planned.
  await planTasks([tasks(LIST)[1]!], { sprint: 2 });
  expect(await text(LIST)).toContain('  - [ ] draft #sprint/2\n');
});

it('finishing a sprint takes what is left to the backlog, and reopening brings it back', async () => {
  await team();
  await addTask('specs', '', '', 1, 'DeepDopple');
  await addTask('demo', '', '', 1, 'DeepDopple');
  await ws.updateTexts([id(LIST)], (t) => t.replace('[ ] demo', '[x] demo'));
  await finishSprint(planning(1, tasks(LIST)), WEEK, 0);
  expect(await text(BACKLOG)).toContain('- [ ] specs #sprint/1\n');
  expect(await text(LIST)).not.toContain('specs');
  expect(await text(LIST)).toContain('- [x] demo #sprint/1\n');
  await reopenSprint(planning(1, [], tasks(BACKLOG)), { ...WEEK, done: true });
  expect(await text(LIST)).toContain('- [ ] specs #sprint/1\n');
  expect(await text(BACKLOG)).not.toContain('specs');
});

it('renames the folder of a sprint with the sprint', async () => {
  await team();
  await addTask('specs', '', '', 1, 'DeepDopple');
  await renameSprint(planning(1, []), WEEK, { ...WEEK, name: 'Launch' });
  expect(await text('Doerwise/Launch/DeepDopple/Tasks.md')).toContain('specs');
  await addTask('demo', '', '', 1, 'DeepDopple');
  expect(await text('Doerwise/Launch/DeepDopple/Tasks.md')).toContain('demo');
});

it('plans a task of any other document without moving it, until it is given a project', async () => {
  await team();
  await ws.createFile(null, 'Pic.png', '');
  await ws.createFile(null, 'Spec.md', '# Spec\n\n- [ ] specs ![p](Pic.png)\n- [ ] stay\n');
  await planTasks([tasks('Spec.md')[0]!], { sprint: 1 });
  expect(await text('Spec.md')).toContain('- [ ] specs ![p](Pic.png) #sprint/1\n');
  expect(await setTaskProject(tasks('Spec.md')[0]!, 'DeepDopple')).toBe(true);
  expect(await text('Spec.md')).toBe('# Spec\n\n- [ ] stay\n');
  // Its picture is still found from there.
  expect(await text(LIST)).toContain('- [ ] specs ![p](../../../Pic.png) #sprint/1\n');
});

it('loses nothing when a document can not be changed', async () => {
  await team();
  await addTask('specs', '', '', 1, 'DeepDopple');
  const [list, backlog] = [await text(LIST), await text(BACKLOG)];
  // The task's own document is shared and not open: the move is taken back whole.
  useShares.setState({ bindings: { [id(LIST)]: { id: 's', role: 'owner' } as never } });
  expect(await planTasks(tasks(LIST), { sprint: 0 })).toBeNull();
  await finishSprint(planning(1, tasks(LIST)), WEEK, 0);
  expect([await text(LIST), await text(BACKLOG)]).toEqual([list, backlog]);
  // The other one is: the task is planned, and stays where it was.
  useShares.setState({ bindings: { [id(BACKLOG)]: { id: 's', role: 'owner' } as never } });
  await planTasks(tasks(LIST), { sprint: 0 });
  expect(await text(LIST)).toContain('- [ ] specs\n');
  expect(await text(BACKLOG)).toBe(backlog);
  // A shared list keeps its tasks: they would be gone for the others.
  useShares.setState({ bindings: { [id(LIST)]: { id: 's', role: 'owner' } as never } });
  await editorActions.open(id(LIST), { activate: false });
  await planTasks(tasks(LIST), { sprint: 2 });
  expect(await text(LIST)).toContain('- [ ] specs #sprint/2\n');
  // Shared with the user by someone else: it is not theirs to take out.
  useShares.setState({ bindings: { [id(LIST)]: { id: 's', role: 'edit' } as never } });
  expect(await setTaskProject(tasks(LIST)[0]!, '')).toBe(false);
});

it('takes a task out as written and puts it in with the line ends of the other document', () => {
  const src = '- a\r\n  - [x] one\r\n    - two\r\n  - three\r\n';
  const cut = cutTask(src, { line: 1, raw: '  - [x] one\r' })!;
  expect(cut.rest).toBe('- a\r\n  - three\r\n');
  expect(cut.block).toBe('- [x] one\n  - two');
  expect(uncutTask(cut.rest, cut)).toBe(src);
  expect(insertBlock('# Tasks\r\n\r\n- [ ] zero\r\n', cut.block)).toBe(
    '# Tasks\r\n\r\n- [ ] zero\r\n- [x] one\r\n  - two\r\n',
  );
  expect(cutTask(src, { line: 1, raw: '- [ ] gone' })).toBeNull();
});

it('a deleted task can be put back, also after other changes', async () => {
  const doc = await ws.createFile(null, 'Doc.md', '- [ ] a\n- [ ] b\n  note\n- [ ] c\n');
  await deleteTask(tasksOf(doc.id)[1]!);
  expect(await ws.readText(doc.id)).toBe('- [ ] a\n- [ ] c\n');
  expect((await ws.listVersions(doc.id))[0]!.text).toContain('- [ ] b\n  note');
  await ws.updateTexts([doc.id], (t) => t.replace('- [ ] a\n', ''));
  undo();
  await expect.poll(() => ws.readText(doc.id)).toBe('- [ ] c\n\n- [ ] b\n  note\n');
});

it('adds a task below the code that belongs to the one above', () => {
  const src = '# Tasks\n\n- [ ] a\n  ```sh\n  run\n  ```\n\n## Notes\n';
  expect(insertBlock(src, '- [ ] b')).toBe(
    '# Tasks\n\n- [ ] a\n  ```sh\n  run\n  ```\n- [ ] b\n\n## Notes\n',
  );
});

it('changes the words of a task and nothing else', () => {
  const raw = '  - [ ] Call **Sam** 🔁 every week 📅 2026-12-30 #sprint/3/doing ⏫ ^a1\r';
  expect(taskWords(raw).words).toBe('Call **Sam**');
  expect(withWords(raw, 'Mail Ann')).toBe(
    '  - [ ] Mail Ann 🔁 every week 📅 2026-12-30 #sprint/3/doing ⏫ ^a1\r',
  );
  // What looks like a date or a tag in code is part of the words.
  expect(taskWords('- [ ] Fix `#sprint/1` now').words).toBe('Fix `#sprint/1` now');
  expect(withWords('* [x] a', 'b')).toBe('* [x] b');
});
