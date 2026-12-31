import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SPRINTS_FILE, SPRINTS_STARTER } from '@/domain/sprints';
import { addDays } from '@/domain/repeat';
import { isoDate } from '@/domain/templates';
import { MemoryProvider } from '@/storage/memory';
import { useApp } from '../app-store';
import { confirmJobs, undoJobs } from './chat';
import { useAon } from './chats';
import { MAX_JOBS, readJobs, type Job } from './jobs';
import { newTurn, runTool, type Turn } from './tools';
import { editorActions } from '../editor-store';
import { WorkspaceSession } from '../session';
import { Workspace, setWriteGuard } from '../workspace';

const today = isoDate();
const TASKS = 'Team/Week/Apollo/Tasks.md';
let ws: Workspace;
let session: WorkspaceSession;
let turn: Turn;

beforeEach(async () => {
  editorActions.reset();
  setWriteGuard(() => true);
  const provider = new MemoryProvider();
  ws = await Workspace.open(await provider.open((await provider.create('Test')).id));
  session = new WorkspaceSession(ws);
  useApp.setState({ provider, session });
  const add = async (path: string, text: string) => {
    let parent: string | null = null;
    const parts = path.split('/');
    for (const f of parts.slice(0, -1)) parent = (await ws.ensureFolder(parent, f)).id;
    await ws.createFile(parent, parts.at(-1)!, text);
  };
  await add(
    `Team/${SPRINTS_FILE}`,
    `${SPRINTS_STARTER}| 1 | Week | ${addDays(today, -1)} | ${addDays(today, 5)} |  |\n`,
  );
  await add(
    TASKS,
    `---\nmydocs: project\n---\n\n## Tasks\n\n- [ ] Ship it #sprint/1/doing 📅 ${addDays(today, -2)}\n- [ ] Write docs #sprint/1\n- [x] Old one #sprint/1\n`,
  );
  await add('Plan.md', `# Plan\n\n- [ ] Call Ali 📅 ${today}\n`);
  await add('Secret/AON.md', '---\nprivate: true\n---\n');
  await add('Secret/Diary.md', '- [ ] Hide this\n');
  await session.ready;
  turn = newTurn();
});
afterEach(() => editorActions.reset());

const text = (path: string) => ws.readText(ws.tree.findByPath(path)!.id);
const idOf = async (words: string) => {
  const { result } = await runTool({ tool: 'tasks', args: { query: words } }, turn);
  return /\[(T\d+)\]/.exec(result)![1]!;
};
const propose = (...jobs: Record<string, unknown>[]) => readJobs({ jobs }, turn);
/** Puts jobs on a card in a chat and confirms the ones named. */
async function confirm(jobs: Job[], chosen = jobs) {
  useAon.setState({
    chats: [
      {
        id: 'c',
        scope: null,
        at: 0,
        messages: [
          { id: 'm', role: 'assistant', text: '', steps: [], sources: [], created: [], jobs },
        ],
      },
    ],
  });
  await confirmJobs('m', new Set(chosen.map((j) => j.id)));
}
const states = () => useAon.getState().chats[0]!.messages[0]!.jobs!.map((j) => j.state);

describe('answers from real data', () => {
  it('filters tasks and never shows private ones', async () => {
    const all = (await runTool({ tool: 'tasks', args: {} }, turn)).result;
    expect(all).toContain('3 tasks');
    expect(all).toContain('Ship it');
    expect(all).toContain('OVERDUE | Week | in progress | project Apollo');
    expect(all).not.toContain('Hide this');
    const late = (await runTool({ tool: 'tasks', args: { due: 'overdue' } }, turn)).result;
    expect(late).toContain('1 task:');
    const mine = await runTool({ tool: 'tasks', args: { project: 'apollo', sprint: 'current' } });
    expect(mine.result).toContain('2 tasks');
    expect((await runTool({ tool: 'tasks', args: { sprint: 'nope' } })).result).toBe(
      'No open tasks.',
    );
  });
  it('sums up today, sprints and files', async () => {
    const day = (await runTool({ tool: 'today', args: {} }, turn)).result;
    expect(day).toMatch(/Overdue \(1\):\n- \[T1\] Ship it/);
    expect(day).toMatch(/Due today \(1\):\n- \[T2\] Call Ali/);
    const s = (await runTool({ tool: 'sprints', args: {} })).result;
    expect(s).toContain('CURRENT: 1 of 3 done');
    expect(s).toContain('Apollo: 1 of 3 done');
    const f = (await runTool({ tool: 'files', args: { type: 'md' } })).result;
    expect(f).toMatch(/^3 files/);
    expect(f).not.toContain('Diary');
  });
  it('reads on where a long document was cut', async () => {
    await ws.createFile(null, 'Long.md', 'a'.repeat(6000) + 'END');
    expect((await runTool({ tool: 'read', args: { path: 'Long.md' } })).result).toContain(
      '"from": 6000',
    );
    expect(
      (await runTool({ tool: 'read', args: { path: 'Long.md', from: 6000 } })).result,
    ).toContain('END');
  });
});

describe('jobs to confirm', () => {
  it('change nothing until confirmed, then all of them, with one undo', async () => {
    const task = await idOf('write docs');
    const before = [await text(TASKS), await text('Plan.md')];
    const { jobs, errors } = propose(
      { kind: 'change_task', task, done: true, due: today },
      { kind: 'append', path: 'Plan.md', text: 'More.' },
      { kind: 'create', path: 'New/Idea.md', text: '# Idea' },
      { kind: 'add_task', text: 'Test it', project: 'apollo', sprint: 'current' },
    );
    expect(errors).toEqual([]);
    expect([await text(TASKS), await text('Plan.md')]).toEqual(before);
    await confirm(jobs);
    expect(states()).toEqual(['done', 'done', 'done', 'done']);
    expect(await text(TASKS)).toContain(`- [x] Write docs #sprint/1 📅 ${today}`);
    expect(await text(TASKS)).toContain('- [ ] Test it #sprint/1');
    expect(await text('Plan.md')).toMatch(/\n\nMore\.\n$/);
    expect(await text('New/Idea.md')).toBe('# Idea\n');
    await undoJobs('m');
    expect(states()).toEqual(['undone', 'undone', 'undone', 'undone']);
    expect([await text(TASKS), await text('Plan.md')]).toEqual(before);
    expect(ws.tree.findByPath('New/Idea.md')).toBeUndefined();
  });

  it('two tasks for a new project end up in one list', async () => {
    const { jobs } = propose(
      { kind: 'add_task', text: 'One', project: 'Zeus' },
      { kind: 'add_task', text: 'Two', project: 'zeus' },
    );
    expect(jobs[0]!.details).toContain('New project: Zeus');
    await confirm(jobs);
    expect(await text('Team/Backlog/Zeus/Tasks.md')).toMatch(/One\n- \[ \] Two/);
  });

  it('moves a task to another project and sprint, and back', async () => {
    const before = await text('Plan.md');
    const { jobs } = propose({
      kind: 'change_task',
      task: await idOf('ali'),
      project: 'Apollo',
      sprint: 'current',
      text: 'Call Ali now',
    });
    await confirm(jobs);
    expect(states()).toEqual(['done']);
    expect(await text(TASKS)).toContain(`- [ ] Call Ali now #sprint/1 📅 ${today}`);
    expect(await text('Plan.md')).not.toContain('Ali');
    await undoJobs('m');
    expect(await text('Plan.md')).toBe(before);
  });

  it('a task that changed since is left alone, and the other jobs still run', async () => {
    const { jobs } = propose(
      { kind: 'change_task', task: await idOf('ali'), done: true },
      { kind: 'tag', path: 'Plan.md', tag: 'work' },
    );
    await ws.saveText(ws.tree.findByPath('Plan.md')!.id, '# Plan\n\n- [ ] Call Sara\n');
    await confirm(jobs);
    expect(states()).toEqual(['failed', 'done']);
    expect(await text('Plan.md')).toContain('- [ ] Call Sara');
  });

  it('never ticks another task that reads the same', async () => {
    const id = ws.tree.findByPath('Plan.md')!.id;
    await ws.saveText(id, '- [ ] Review\n- [ ] Review\n');
    const { jobs } = propose({ kind: 'change_task', task: await idOf('review'), done: true });
    await ws.saveText(id, '- [x] Review\n- [ ] Review\n');
    await confirm(jobs);
    expect(states()).toEqual(['failed']);
    expect(await text('Plan.md')).toBe('- [x] Review\n- [ ] Review\n');
  });

  it('a tag that is there already is not taken away by Undo', async () => {
    const { jobs } = propose({ kind: 'tag', path: 'Plan.md', tag: 'work' });
    await ws.addTag(ws.tree.findByPath('Plan.md')!.id, 'work');
    const mine = await text('Plan.md');
    await confirm(jobs);
    expect(states()).toEqual(['failed']);
    await undoJobs('m');
    expect(await text('Plan.md')).toBe(mine);
  });

  it('does not name the sprints of a private folder', async () => {
    await ws.createFile(ws.tree.findByPath('Team')!.id, 'AON.md', '---\nprivate: true\n---\n');
    for (const tool of ['today', 'sprints', 'tasks'])
      expect((await runTool({ tool, args: {} })).result).not.toContain('Week');
    expect(propose({ kind: 'add_task', text: 'x', sprint: 'Mars' }).errors[0]).not.toContain(
      'Week',
    );
  });

  it('only the ticked ones happen', async () => {
    const { jobs } = propose(
      { kind: 'rename', path: 'Plan.md', name: 'Road map' },
      { kind: 'move', path: 'Plan.md', to: 'Team' },
    );
    await confirm(jobs, [jobs[1]!]);
    expect(states()).toEqual(['skipped', 'done']);
    expect(ws.tree.findByPath('Team/Plan.md')).toBeDefined();
  });

  it('stays out of private folders, also when one becomes private later', async () => {
    const { jobs, errors } = propose(
      { kind: 'append', path: 'Secret/Diary.md', text: 'x' },
      { kind: 'create', path: 'Secret/New.md', text: 'x' },
      { kind: 'move', path: 'Plan.md', to: 'Secret' },
      { kind: 'append', path: 'Team/Week/Apollo/Tasks.md', text: 'x' },
    );
    expect(errors).toHaveLength(3);
    const folder = ws.tree.findByPath('Team/Week/Apollo')!.id;
    await ws.createFile(folder, 'AON.md', '---\nprivate: true\n---\n');
    await confirm(jobs);
    expect(states()).toEqual(['failed']);
  });

  it('remembers only what no document can have asked for', async () => {
    const line = { kind: 'remember', text: '- I write in\nUrdu <!-- x -->' };
    const { jobs } = propose(line);
    expect(jobs[0]!.body).toBe('I write in Urdu x');
    await confirm(jobs);
    expect(await text('AON.md')).toMatch(/\n- I write in Urdu x\n$/);
    await runTool({ tool: 'read', args: { path: 'Plan.md' } }, turn);
    expect(propose(line).jobs).toEqual([]);
    expect(propose({ kind: 'append', path: 'AON.md', text: 'x' }).jobs).toEqual([]);
    expect(propose({ kind: 'rename', path: 'Plan.md', name: 'AON.md' }).jobs).toEqual([]);
  });

  it('says what is wrong with a job and takes one without a list', () => {
    expect(readJobs({ kind: 'add_task', text: 'Buy milk' }, turn).jobs).toHaveLength(1);
    const { errors } = propose(
      { kind: 'add_task', text: 'x', due: 'friday' },
      { kind: 'add_task', text: 'x', sprint: 'Mars' },
      { kind: 'change_task', task: 'T99', done: true },
      { kind: 'delete', path: 'Plan.md' },
    );
    expect(errors[0]).toContain('YYYY-MM-DD');
    expect(errors[1]).toContain('Open sprints: Week');
    expect(errors[2]).toContain('Unknown task id');
    expect(errors[3]).toContain('Unknown kind');
    const many = Array.from({ length: 30 }, (_, i) => ({ kind: 'add_task', text: `t${i}` }));
    expect(propose(...many).jobs).toHaveLength(MAX_JOBS);
  });
});
