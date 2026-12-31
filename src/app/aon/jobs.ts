import { createId } from '@/domain/ids';
import { sanitizeName } from '@/domain/names';
import { asDate } from '@/domain/properties';
import { parseRepeat } from '@/domain/repeat';
import { currentSprint, type Sprint } from '@/domain/sprints';
import {
  editTask,
  tickTask,
  withDue,
  withRepeat,
  withSprint,
  withWords,
  type TaskState,
} from '@/domain/tasks';
import { isoDate } from '@/domain/templates';
import type { EntryId } from '@/domain/types';
import { trashEntries } from '../actions';
import { session, ws } from '../app-store';
import { editDoc, type DocTask } from '../doc-edits';
import { planTasks } from '../planning';
import { moveTask, putTask, sameProject, sprintList, type Undo } from '../projects';
import { useSettings, type ThemePref } from '../settings-store';
import { isPaletteId, PALETTES, type PaletteId } from '../themes';
import { aonCanSee, ensureAonFile, isPrivatePath, memoryLine, withMemory } from './memory';
import { cleanFileName, cleanFolderPath, isTidyable } from './places';
import { applyTidy, ensureFolderPath, parseOps, type TidyOp } from './tidy';

/**
 * Things AON prepared from the user's words. AON only fills them in: each is checked here, shown
 * word for word on a card, and done by the app when the user presses Confirm.
 */

interface TaskChange {
  text?: string;
  due?: string;
  repeat?: string;
  sprint?: number;
  state?: TaskState;
  done?: boolean;
  project?: string;
}

type Work =
  | {
      kind: 'add_task';
      text: string;
      due: string;
      repeat: string;
      sprint: number;
      project: string;
    }
  | {
      kind: 'change_task';
      task: DocTask;
      change: TaskChange;
      /** Another task reads the same, so this one must still be on its line. */
      twin: boolean;
    }
  | { kind: 'move' | 'rename' | 'tag'; op: TidyOp }
  | { kind: 'append'; docId: EntryId; text: string }
  | { kind: 'create'; folder: string; name: string; text: string }
  | { kind: 'remember'; text: string }
  | { kind: 'look'; theme?: ThemePref; palette?: PaletteId };

export interface Job {
  id: string;
  /** What it does, in words made here, never by the model. */
  title: string;
  details: string[];
  /** Text that will be written, in full. */
  body?: string;
  work: Work;
  /** Missing while it waits for the user. */
  state?: 'running' | 'stopped' | 'done' | 'failed' | 'skipped' | 'undone';
}

export const JOB_KINDS = [
  'add_task',
  'change_task',
  'move',
  'rename',
  'tag',
  'append',
  'create',
  'remember',
  'look',
];
export const MAX_JOBS = 20;
const MAX_WRITE = 12_000;

export interface JobContext {
  /** The tasks this answer listed, by the id AON was given. */
  tasks: ReadonlyMap<string, DocTask>;
  /** Text from documents or files was read for this answer, so it may have shaped the job. */
  sawText: boolean;
}

const oneLine = (v: unknown, max = 500) =>
  (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

const dayName = (d: string) =>
  new Date(`${d}T12:00`).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

function readDue(v: unknown): string {
  const s = oneLine(v, 20);
  if (!s || s === 'none') return '';
  const day = asDate(s);
  if (!day) throw new Error(`"${s}" is not a date. Use YYYY-MM-DD.`);
  return day;
}

function readRepeat(v: unknown): string {
  const s = oneLine(v, 60);
  if (!s || s === 'none') return '';
  if (!parseRepeat(s)) throw new Error('Repeat must read like "every week" or "every 2 days".');
  return s;
}

/** The sprints, unless their list is in a private folder. */
export function seenSprints(): Sprint[] {
  const list = sprintList();
  return list && aonCanSee(list.id) ? list.sprints : [];
}

function findSprint(v: unknown): Sprint | null {
  const s = oneLine(v, 100).toLowerCase();
  if (!s || s === '0' || s === 'none' || s === 'backlog') return null;
  const open = seenSprints().filter((x) => !x.done);
  const found =
    s === 'current'
      ? currentSprint(open, isoDate())
      : (open.find((x) => x.name.toLowerCase() === s) ??
        open.find((x) => String(x.id) === s.replace(/^sprint\s+/, '')));
  if (!found)
    throw new Error(
      `There is no open sprint "${s}". Open sprints: ${open.map((x) => x.name).join(', ') || 'none'}.`,
    );
  return found;
}

/** A project's name as it is written already, or a clean new one. */
function readProject(v: unknown): { name: string; isNew: boolean } {
  const typed = oneLine(v, 60);
  if (!typed || typed === 'none') return { name: '', isNew: false };
  const { tree } = ws();
  const same = [...session().knowledge.projects(tree).keys()]
    .map((id) => tree.get(id)!)
    .filter((e) => sameProject(e.name, typed));
  // Not said to be private: the name alone would give it away.
  if (same.some((e) => isPrivatePath(tree, ws().allTexts(), tree.pathOf(e.id))))
    throw new Error('AON can not use that project.');
  return { name: same[0]?.name ?? sanitizeName(typed), isNew: !same.length };
}

const projectWords = (p: { name: string; isNew: boolean }) =>
  p.name ? `${p.isNew ? 'New project' : 'Project'}: ${p.name}` : 'No project';

const readText = (v: unknown) => {
  const s = (typeof v === 'string' ? v : '').replace(/\r\n?/g, '\n').trim();
  if (!s) throw new Error('Give the text to write.');
  if (s.length > MAX_WRITE) throw new Error('That text is too long for one step.');
  return s;
};

/** The lines of its document that read exactly like this task. */
const linesLike = (t: DocTask) =>
  (ws().allTexts().get(t.docId) ?? '')
    .split(/\r?\n/)
    .flatMap((l, i) => (l === t.raw.replace(/\r$/, '') ? [i] : []));

/** Checks one job the model asked for. Throws with what is wrong, for the model to read. */
export function readJob(raw: Record<string, unknown>, ctx: JobContext): Omit<Job, 'id'> {
  const { tree } = ws();
  const texts = ws().allTexts();
  switch (raw.kind) {
    case 'add_task': {
      const text = oneLine(raw.text);
      if (!text) throw new Error('Give the task a text.');
      const due = readDue(raw.due);
      const repeat = readRepeat(raw.repeat);
      const sprint = findSprint(raw.sprint);
      const project = readProject(raw.project);
      return {
        title: `Add task: ${text}`,
        details: [
          due && `Due ${dayName(due)}`,
          repeat && `Repeats ${repeat}`,
          sprint?.name,
          project.name ? projectWords(project) : "In today's note",
        ].filter((x): x is string => !!x),
        work: {
          kind: 'add_task',
          text,
          due,
          repeat,
          sprint: sprint?.id ?? 0,
          project: project.name,
        },
      };
    }
    case 'change_task': {
      const t = ctx.tasks.get(oneLine(raw.task, 20));
      if (!t) throw new Error('Unknown task id. Call tasks first and use an id it lists.');
      const change: TaskChange = {};
      const details: string[] = [];
      if (typeof raw.done === 'boolean' && raw.done !== t.done) {
        change.done = raw.done;
        details.push(raw.done ? 'Mark as done' : 'Open again');
      }
      const text = oneLine(raw.text);
      if (text && text !== t.title) {
        change.text = text;
        details.push(`New text: ${text}`);
      }
      if (raw.due !== undefined && readDue(raw.due) !== t.due) {
        change.due = readDue(raw.due);
        details.push(change.due ? `Due ${dayName(change.due)}` : 'No due date');
      }
      if (raw.repeat !== undefined && readRepeat(raw.repeat) !== t.repeat) {
        change.repeat = readRepeat(raw.repeat);
        details.push(change.repeat ? `Repeats ${change.repeat}` : 'No longer repeats');
      }
      if (raw.sprint !== undefined) {
        const s = findSprint(raw.sprint);
        if ((s?.id ?? 0) !== t.sprint) {
          change.sprint = s?.id ?? 0;
          details.push(s ? `Move to ${s.name}` : 'Move to the backlog');
        }
      }
      if (raw.state !== undefined) {
        const s = oneLine(raw.state, 20).toLowerCase();
        const state = s === 'doing' || s === 'waiting' ? s : '';
        if (state !== t.state) {
          // The state is kept with the sprint.
          if (state && !(change.sprint ?? t.sprint))
            throw new Error('Only a task in a sprint can be in progress or waiting.');
          change.state = state;
          details.push(state === 'doing' ? 'In progress' : state ? 'Waiting' : 'To do');
        }
      }
      if (raw.project !== undefined) {
        const p = readProject(raw.project);
        if (!sameProject(p.name, t.project)) {
          if (change.done !== undefined)
            throw new Error('Move a task or tick it, not both in one job.');
          change.project = p.name;
          details.push(p.name ? projectWords(p) : "Move to today's note");
        }
      }
      if (!details.length) throw new Error(`"${t.title}" is like that already.`);
      return {
        title: `Change task: ${t.title}`,
        details: [...details, `In ${tree.pathOf(t.docId)}`],
        work: { kind: 'change_task', task: t, change, twin: linesLike(t).length > 1 },
      };
    }
    case 'move':
    case 'rename':
    case 'tag': {
      const op = parseOps(
        { ops: [raw] },
        tree,
        (e) => isTidyable(tree, e) && aonCanSee(e.id) && (raw.kind !== 'tag' || ws().isEditable(e)),
        (id) => session().knowledge.tagsOf(id),
      )[0];
      if (
        !op ||
        (op.kind === 'move' && isPrivatePath(tree, texts, op.to)) ||
        op.to.toLowerCase() === 'aon.md'
      )
        throw new Error(
          'That can not be done. Use the exact path of one file (not a folder), and a name, folder or tag it does not have yet.',
        );
      const words = {
        move: ['Move', `To ${op.to || 'the top level'}`],
        rename: ['Rename', `To ${op.to}`],
        tag: ['Tag', `Add #${op.to}`],
      }[op.kind];
      const isNew = op.kind === 'move' && op.to && !tree.findByPath(op.to);
      return {
        title: `${words[0]}: ${op.path}`,
        details: [words[1]! + (isNew ? ' (new folder)' : '')],
        work: { kind: op.kind, op },
      };
    }
    case 'append': {
      const e = tree.findByPath(oneLine(raw.path, 300));
      if (!e || !aonCanSee(e.id) || !ws().isEditable(e) || !/\.(md|markdown|txt)$/i.test(e.name))
        throw new Error('No Markdown or text document at that path.');
      if (e.name.toLowerCase() === 'aon.md') throw new Error('Use remember for AON.md.');
      return {
        title: `Add to the end of ${tree.pathOf(e.id)}`,
        details: [],
        body: readText(raw.text),
        work: { kind: 'append', docId: e.id, text: readText(raw.text) },
      };
    }
    case 'create': {
      const path = oneLine(raw.path, 300);
      const slash = path.lastIndexOf('/');
      const folder = cleanFolderPath(path.slice(0, Math.max(0, slash)));
      const name = cleanFileName(path.slice(slash + 1), '.md');
      if (folder === null || !name || name.toLowerCase() === 'aon.md')
        throw new Error('That path can not be used. Use "Folder/Name.md".');
      if (isPrivatePath(tree, texts, folder)) throw new Error('AON can not write in that folder.');
      const full = [folder, name].filter(Boolean).join('/');
      if (tree.findByPath(full)) throw new Error(`"${full}" exists already. Use append.`);
      return {
        title: `New document: ${full}`,
        details: [],
        body: readText(raw.text),
        work: { kind: 'create', folder, name, text: readText(raw.text) },
      };
    }
    case 'remember': {
      // AON.md goes along with every later request, so a document must never get a line into it.
      if (ctx.sawText)
        throw new Error(
          'Not while documents or files are part of the answer. Ask the user to say in a new chat what to remember.',
        );
      const text = memoryLine(typeof raw.text === 'string' ? raw.text : '');
      if (!text) throw new Error('Give the line to remember.');
      return {
        title: 'Remember for every question',
        details: ['Kept in AON.md, where you can change it'],
        body: text,
        work: { kind: 'remember', text },
      };
    }
    case 'look': {
      const now = useSettings.getState();
      const theme = oneLine(raw.theme, 20).toLowerCase();
      const palette = oneLine(raw.palette, 20).toLowerCase();
      const work: Extract<Work, { kind: 'look' }> = { kind: 'look' };
      if ((theme === 'light' || theme === 'dark' || theme === 'system') && theme !== now.theme)
        work.theme = theme;
      if (isPaletteId(palette) && palette !== now.palette) work.palette = palette;
      if (!work.theme && !work.palette)
        throw new Error(
          `Nothing to change. Now: ${now.theme}, ${now.palette}. Themes: light, dark, system. Palettes: ${PALETTES.map((p) => p.id).join(', ')}.`,
        );
      return {
        title: 'Change how MyDocs looks',
        details: [
          work.theme &&
            { light: 'Light theme', dark: 'Dark theme', system: 'Same as this device' }[work.theme],
          work.palette && `${PALETTES.find((p) => p.id === work.palette)!.label} colors`,
        ].filter((x): x is string => !!x),
        work,
      };
    }
    default:
      throw new Error(`Unknown kind. Use ${JOB_KINDS.join(', ')}.`);
  }
}

/** Checks what the model asked for. `errors` says what was left out and why, for the model. */
export function readJobs(
  args: Record<string, unknown>,
  ctx: JobContext,
): { jobs: Job[]; errors: string[] } {
  const list = Array.isArray(args.jobs) ? args.jobs : [args.job ?? args];
  const jobs: Job[] = [];
  const errors: string[] = [];
  if (list.length > MAX_JOBS) errors.push(`Only the first ${MAX_JOBS} jobs were taken.`);
  for (const [i, raw] of list.slice(0, MAX_JOBS).entries()) {
    try {
      jobs.push({ id: createId(), ...readJob((raw ?? {}) as Record<string, unknown>, ctx) });
    } catch (e) {
      errors.push(`Job ${i + 1}: ${e instanceof Error ? e.message : 'not usable'}`);
    }
  }
  return { jobs, errors };
}

/** The document a job is about; it may have become private or gone since the card was made. */
const docOf = ({ work }: Job) =>
  'op' in work
    ? work.op.entryId
    : work.kind === 'append'
      ? work.docId
      : work.kind === 'change_task'
        ? work.task.docId
        : null;

export const jobIsVisible = (job: Job) => {
  const id = docOf(job);
  return !id || aonCanSee(id);
};

/** Does one job the user confirmed. Resolves with its undo, or null when it could not be done. */
export async function runJob(job: Job): Promise<Undo | null> {
  const { work } = job;
  const { tree } = ws();
  if (!jobIsVisible(job)) return null;
  switch (work.kind) {
    case 'add_task':
      return putTask(work.text, work.due, work.repeat, work.sprint, work.project);
    case 'change_task':
      if (work.twin && !linesLike(work.task).includes(work.task.line)) return null;
      return changeTask(work.task, work.change);
    case 'move':
    case 'rename':
    case 'tag': {
      if (work.kind === 'move' && isPrivatePath(tree, ws().allTexts(), work.op.to)) return null;
      const r = await applyTidy([work.op]);
      return r.applied
        ? async () => {
            await r.undo();
            return true;
          }
        : null;
    }
    case 'append':
      return editDoc(work.docId, (src) =>
        src.trim() ? `${src.trimEnd()}\n\n${work.text}\n` : `${work.text}\n`,
      );
    case 'create': {
      if (isPrivatePath(tree, ws().allTexts(), work.folder)) return null;
      const folder = await ensureFolderPath(work.folder);
      const { id } = await ws().createFile(folder, work.name, `${work.text}\n`);
      return async () => {
        await trashEntries([id]);
        return ws().tree.isTrashed(id);
      };
    }
    case 'remember':
      return editDoc(
        await ensureAonFile(),
        (src) => withMemory(src, work.text),
        'AON.md is full. Open it and take something out first.',
      );
    case 'look': {
      const { theme, palette } = useSettings.getState();
      const { kind: _kind, ...look } = work;
      useSettings.getState().update(look);
      return async () => {
        useSettings.getState().update({ theme, palette });
        return true;
      };
    }
  }
}

async function changeTask(task: DocTask, change: TaskChange): Promise<Undo | null> {
  const { text, due, repeat, sprint, state, done, project } = change;
  const undos: Undo[] = [];
  const plan = { sprint: sprint ?? task.sprint, state: state ?? task.state };
  let now = task;
  const edit = (raw: string) => {
    let next = raw;
    if (text !== undefined) next = withWords(next, text);
    if (due !== undefined) next = withDue(next, due);
    if (repeat !== undefined) next = withRepeat(next, repeat);
    // Moved to the project's list for that sprint below, so it is planned here.
    if (project !== undefined) next = withSprint(next, plan.sprint, plan.state);
    return next;
  };
  if (edit(task.raw) !== task.raw) {
    const undo = await editDoc(task.docId, (src) => editTask(src, task, edit));
    if (!undo) return null;
    undos.unshift(undo);
    now = {
      ...task,
      raw: edit(task.raw),
      sprint: project === undefined ? task.sprint : plan.sprint,
    };
  }
  let last: Undo | null = null;
  const planned = sprint !== undefined || state !== undefined;
  if (project !== undefined) last = await moveTask(now, project);
  else if (planned) last = await planTasks([now], { ...plan, done });
  else if (done !== undefined)
    last = await editDoc(task.docId, (src) => tickTask(src, now, isoDate()));
  const undoAll = async () => {
    for (const undo of undos) if (!(await undo())) return false;
    return true;
  };
  if (project !== undefined || planned || done !== undefined) {
    if (!last) {
      // All of it or nothing: what was changed already goes back.
      await undoAll();
      return null;
    }
    undos.unshift(last);
  }
  return undos.length ? undoAll : null;
}
