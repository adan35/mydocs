import { editSprint, SPRINTS_FILE, SPRINTS_STARTER, type Sprint } from '@/domain/sprints';
import { locateTask, tickTaskAt, toggleTaskAt, withSprint, type TaskState } from '@/domain/tasks';
import { isoDate } from '@/domain/templates';
import type { EntryId } from '@/domain/types';
import { useApp, ws } from './app-store';
import { renameTo } from './actions';
import { editDoc, pending, useTasks, type DocTask } from './doc-edits';
import { placeTasks, sameProject, sprintFolder, teamFolder } from './projects';
import { toast, toastError } from './toast-store';

/** Sprints and the backlog: which tasks are planned for when. */
export interface Planning {
  /** The document that lists the sprints, once there is one. */
  docId?: string;
  /** Not finished yet, by start day. */
  open: Sprint[];
  finished: Sprint[];
  /** Tasks by sprint number, for every sprint in the list. */
  tasks: Map<number, DocTask[]>;
  /** Open tasks in no sprint, or in one that is finished. */
  backlog: DocTask[];
  /** The number for a new sprint: above every one listed or still written on a task. */
  nextId: number;
}

let cache: { of: unknown[]; planning: Planning } | null = null;

export function usePlanning(): Planning {
  const all = useTasks();
  const s = useApp((a) => a.session);
  const tree = useApp((a) => a.treeVersion);
  const index = useApp((a) => a.indexVersion);
  const of = [s, tree, index];
  if (!cache || cache.of.some((x, i) => x !== of[i])) {
    const list = s?.knowledge.sprintList(s.workspace.tree);
    const sprints = [...(list?.sprints ?? [])];
    // Should the list be lost (or not synced yet), what is planned stays visible.
    for (const t of all)
      if (t.sprint && !t.done && !sprints.some((x) => x.id === t.sprint))
        sprints.push({ id: t.sprint, name: `Sprint ${t.sprint}`, start: '', end: '', done: false });
    const open = sprints.filter((x) => !x.done);
    const isOpen = new Set(open.map((x) => x.id));
    const tasks = new Map<number, DocTask[]>(sprints.map((x) => [x.id, []]));
    const backlog: DocTask[] = [];
    let last = Math.max(0, ...sprints.map((x) => x.id));
    for (const t of all) {
      last = Math.max(last, t.sprint);
      if (isOpen.has(t.sprint) || t.done) tasks.get(t.sprint)?.push(t);
      else backlog.push(t);
    }
    cache = {
      of,
      planning: {
        docId: list?.id,
        open,
        finished: sprints.filter((x) => x.done).reverse(),
        tasks,
        backlog,
        nextId: last + 1,
      },
    };
  }
  return cache.planning;
}

export interface Plan {
  /** 0 is the backlog. */
  sprint: number;
  state?: TaskState;
  done?: boolean;
}

/**
 * Plans tasks in a sprint, with one change per document. Resolves with one undo for them all,
 * or null when nothing changed.
 */
export async function planTasks(
  tasks: DocTask[],
  to: Plan,
  message?: string,
): Promise<(() => Promise<boolean>) | null> {
  const todo = tasks.filter((t) => !pending.has(t.key));
  if (!todo.length) return null;
  const byDoc = new Map<EntryId, DocTask[]>();
  for (const t of todo) {
    pending.add(t.key);
    byDoc.set(t.docId, [...(byDoc.get(t.docId) ?? []), t]);
  }
  const undos: (() => Promise<boolean>)[] = [];
  const moved: DocTask[] = [];
  try {
    for (const [id, list] of byDoc) {
      // From the last line up: a repeating task adds a line below itself.
      list.sort((a, b) => b.line - a.line);
      const now: DocTask[] = [];
      const undo = await editDoc(id, (text) => {
        now.length = 0;
        let out = text;
        let found = false;
        for (const t of list) {
          const lines = out.split('\n');
          const at = locateTask(lines, t);
          if (at < 0) continue;
          found = true;
          lines[at] = withSprint(lines[at]!, to.sprint, to.state ?? t.state);
          out = lines.join('\n');
          const done = to.done ?? t.done;
          if (done !== t.done) out = done ? tickTaskAt(out, at, isoDate()) : toggleTaskAt(out, at);
          if (t.sprint !== to.sprint) now.push({ ...t, line: at, raw: out.split('\n')[at]! });
        }
        return found ? out : null;
      });
      if (!undo) continue;
      undos.unshift(undo);
      moved.push(...now);
    }
    const back = await placeTasks(moved, to.sprint);
    if (back) undos.unshift(back);
  } finally {
    for (const t of todo) pending.delete(t.key);
  }
  if (!undos.length) return null;
  const undoAll = async () => {
    for (const undo of undos) if (!(await undo())) return false;
    return true;
  };
  if (message)
    toast({
      message,
      tone: 'success',
      action: {
        label: 'Undo',
        run: () => void undoAll(),
      },
    });
  return undoAll;
}

/** Adds, changes or (with null) removes a sprint in the list, making the list first if needed. */
export async function saveSprint(id: number, next: Sprint | null, docId?: string) {
  try {
    const doc = docId ?? (await ws().createFile(null, SPRINTS_FILE, SPRINTS_STARTER)).id;
    return (await editDoc(doc, (text) => editSprint(text, id, next))) !== null;
  } catch (err) {
    toastError('Unable to save the sprint.', err);
    return false;
  }
}

/** Changes a sprint's name and dates; its folder is named after it. */
export async function renameSprint(p: Planning, s: Sprint, next: Sprint) {
  if (!(await saveSprint(s.id, next, p.docId))) return;
  const [was, name] = [sprintFolder(s.name), sprintFolder(next.name)];
  const { tree } = ws();
  const inTeam = tree.childrenOf(teamFolder()?.id ?? null).filter((e) => e.kind === 'folder');
  const folder = teamFolder() && inTeam.find((e) => e.name === was);
  // A sprint with that name may already have its folder.
  if (folder && was !== name && !inTeam.some((e) => sameProject(e.name, name) && e !== folder))
    await renameTo(folder.id, name);
}

/**
 * Moves what is left to `to`, then marks the sprint finished. For the backlog (0) the tasks keep
 * its tag: an open task of a finished sprint is in the backlog, and Reopen brings it back.
 */
export async function finishSprint(p: Planning, s: Sprint, to: number) {
  const left = (p.tasks.get(s.id) ?? []).filter((t) => !t.done);
  // If a document can't be changed, its tasks show in the backlog.
  let undoMove = left.length && to ? await planTasks(left, { sprint: to }) : null;
  if (!(await saveSprint(s.id, { ...s, done: true }, p.docId))) return false;
  if (!to) undoMove = await placeTasks(left, 0);
  toast({
    message: `${s.name} is finished`,
    tone: 'success',
    action: {
      label: 'Undo',
      run: () => void saveSprint(s.id, s, p.docId).then(() => undoMove?.()),
    },
  });
  return true;
}

export async function reopenSprint(p: Planning, s: Sprint) {
  if (await saveSprint(s.id, { ...s, done: false }, p.docId))
    await placeTasks(
      p.backlog.filter((t) => t.sprint === s.id),
      s.id,
    );
}

export async function deleteSprint(p: Planning, s: Sprint) {
  // Open tasks of a finished sprint are in the backlog, but still have its tag.
  const left = [...p.backlog, ...(p.tasks.get(s.id) ?? [])].filter(
    (t) => !t.done && t.sprint === s.id,
  );
  if (left.length) await planTasks(left, { sprint: 0 });
  return saveSprint(s.id, null, p.docId);
}
