import { editSprint, SPRINTS_FILE, SPRINTS_STARTER, type Sprint } from '@/domain/sprints';
import { useApp, ws } from './app-store';
import { editDoc, planTasks, useTasks, type DocTask } from './doc-edits';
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

/**
 * Moves what is left to `to`, then marks the sprint finished. For the backlog (0) nothing is
 * rewritten: an open task of a finished sprint is in the backlog, and Reopen brings it back.
 */
export async function finishSprint(p: Planning, s: Sprint, to: number) {
  const left = (p.tasks.get(s.id) ?? []).filter((t) => !t.done);
  // If a document can't be changed, its tasks show in the backlog.
  const undoMove = left.length && to ? await planTasks(left, { sprint: to }) : null;
  if (!(await saveSprint(s.id, { ...s, done: true }, p.docId))) return false;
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

export async function deleteSprint(p: Planning, s: Sprint) {
  // Open tasks of a finished sprint are in the backlog, but still have its tag.
  const left = [...p.backlog, ...(p.tasks.get(s.id) ?? [])].filter(
    (t) => !t.done && t.sprint === s.id,
  );
  if (left.length) await planTasks(left, { sprint: 0 });
  return saveSprint(s.id, null, p.docId);
}
