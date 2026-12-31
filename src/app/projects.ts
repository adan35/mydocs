import { useMemo } from 'react';
import { rewriteLinks } from '@/domain/links';
import { compareNames, sanitizeName } from '@/domain/names';
import { relativePath, resolvePath } from '@/domain/paths';
import { BACKLOG_FOLDER, PROJECT_FILE, PROJECT_STARTER } from '@/domain/projects';
import { SPRINTS_FILE, SPRINTS_STARTER } from '@/domain/sprints';
import { cutTask, insertBlock, insertTask, type Task } from '@/domain/tasks';
import type { Entry, EntryId } from '@/domain/types';
import { ensureDailyNote } from './actions';
import { session, useApp, ws } from './app-store';
import { dialogs } from './dialog-store';
import { editDoc, once, type DocTask } from './doc-edits';
import { nameValidator } from './doc-tools';
import { editorActions } from './editor-store';
import { useShares } from './share';
import { toast, toastError } from './toast-store';
import { formatHref } from './workspace';

/** Projects, and the folders their tasks are kept in: team / sprint / project (see domain/projects). */

/** Names are compared as folders are: `deepdopple` is `DeepDopple`. */
export const sameProject = (a = '', b = '') => a.toLowerCase() === b.toLowerCase();

/** The names of all projects. */
export function useProjects(): string[] {
  const s = useApp((a) => a.session);
  const tree = useApp((a) => a.treeVersion);
  const index = useApp((a) => a.indexVersion);
  return useMemo(() => {
    if (!s) return [];
    const names = new Map<string, string>();
    for (const id of s.knowledge.projects(s.workspace.tree).keys()) {
      const name = s.workspace.tree.get(id)!.name;
      names.set(name.toLowerCase(), names.get(name.toLowerCase()) ?? name);
    }
    return [...names.values()].sort(compareNames);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, tree, index]);
}

export const sprintList = () => session().knowledge.sprintList(ws().tree);

/** The team's folder: the one the list of sprints is in. */
export function teamFolder(): Entry | undefined {
  const { tree } = ws();
  const list = sprintList();
  const folder = list ? tree.parentOf(list.id) : undefined;
  // Someone else's folders are theirs to arrange.
  const role = list && useShares.getState().bindings[list.id]?.role;
  return !role || role === 'owner' ? folder : undefined;
}

/** Asks for the team's name the first time, and gives it a folder with the list of sprints in it. */
async function ensureTeam(): Promise<Entry | null> {
  const found = teamFolder();
  if (found) return found;
  const list = sprintList();
  if (list && ws().get(list.id)?.parentId) {
    toast({ message: 'These sprints were shared with you. Their owner adds the projects.' });
    return null;
  }
  const name = await dialogs.prompt({
    title: 'Name your team',
    label: 'Team name. Its sprints and projects are kept in a folder with this name.',
    confirmLabel: 'Continue',
    validate: nameValidator,
  });
  if (!name || !(await editorActions.saveBeforeAction())) return null;
  const team = await ws().ensureFolder(null, name.trim());
  if (list) await ws().move([list.id], team.id);
  else await ws().createFile(team.id, SPRINTS_FILE, SPRINTS_STARTER);
  return team;
}

/** The name of a sprint's folder. */
export function sprintFolder(name: string): string {
  const clean = sanitizeName(name);
  return sameProject(clean, BACKLOG_FOLDER) ? `${clean} sprint` : clean;
}

let turn: Promise<unknown> = Promise.resolve();
/** The project's list of tasks in a sprint (0, or a finished one: the backlog), made if needed. */
function taskList(project: string, sprint: number): Promise<EntryId | null> {
  const find = async () => {
    const team = await ensureTeam();
    if (!team) return null;
    const planned = sprintList()?.sprints.find((s) => s.id === sprint && !s.done);
    // shortcut: sprints with the same name share a folder, number them if that ever confuses.
    const place = planned ? sprintFolder(planned.name) : BACKLOG_FOLDER;
    const folder = await ws().ensureFolder((await ws().ensureFolder(team.id, place)).id, project);
    return (
      session().knowledge.projects(ws().tree).get(folder.id) ??
      (await ws().createFile(folder.id, PROJECT_FILE, PROJECT_STARTER)).id
    );
  };
  // One at a time: two at once would each make the folder.
  const next = turn.then(find);
  turn = next.catch(() => {});
  return next;
}

/** Asks for a project's name and makes its folder. Resolves to the name, or null if cancelled. */
export async function newProject(): Promise<string | null> {
  const typed = await dialogs.prompt({
    title: 'New project',
    label: 'Name',
    confirmLabel: 'Create project',
    validate: nameValidator,
  });
  if (!typed) return null;
  try {
    const id = await taskList(typed.trim(), 0);
    return id && ws().tree.parentOf(id)!.name;
  } catch (err) {
    toastError('Unable to create the project.', err);
    return null;
  }
}

/** The document new tasks go in: the project's list, or without a project today's daily note. */
const listFor = async (project: string, sprint: number) =>
  project ? taskList(project, sprint) : (await ensureDailyNote()).entry.id;

/** `addTask` without a message: resolves with its undo, or null when it was not added. */
export async function putTask(
  text: string,
  due: string,
  repeat = '',
  sprint = 0,
  project = '',
): Promise<Undo | null> {
  const id = await listFor(project, sprint);
  return id ? editDoc(id, (src) => insertTask(src, text, due, repeat, sprint)) : null;
}

/** Adds a task to a project, or without one to today's daily note. */
export async function addTask(
  text: string,
  due: string,
  repeat = '',
  sprint = 0,
  project = '',
): Promise<boolean> {
  try {
    const undo = await putTask(text, due, repeat, sprint, project);
    if (!undo) return false;
    toast({
      message: `Added to ${project || "today's note"}`,
      tone: 'success',
      action: { label: 'Undo', run: () => void undo() },
    });
    return true;
  } catch (err) {
    toastError('Unable to add the task.', err);
    return false;
  }
}

export type Undo = () => Promise<boolean>;

/**
 * Moves tasks, with what is indented below them, to another document. They are added there
 * before they are taken out here, so an error or a refused edit can never lose one.
 */
async function moveLines(
  from: EntryId,
  to: EntryId,
  tasks: Pick<Task, 'line' | 'raw'>[],
): Promise<Undo | null> {
  if (from === to) return null;
  // From the last line up, so the lines above keep their numbers.
  const order = tasks.toSorted((a, b) => b.line - a.line);
  const cut = (text: string) => {
    const blocks: string[] = [];
    for (const t of order) {
      const c = cutTask(text, t);
      if (!c) continue;
      text = c.rest;
      blocks.unshift(c.block);
    }
    return { text, blocks };
  };
  const { blocks } = cut(editorActions.textOf(from) ?? (await ws().readText(from)));
  if (!blocks.length) return null;
  const { tree } = ws();
  const relink = (block: string) =>
    rewriteLinks(block, (link) => {
      if (link.kind === 'wiki') return null;
      const path = resolvePath(tree.dirOf(from), link.target);
      if (!path || !tree.findByPath(path)) return null;
      return formatHref(link, block, relativePath(tree.dirOf(to), path));
    });
  const undoAdd = await editDoc(to, (text) =>
    blocks.reduce((out, b) => insertBlock(out, relink(b)), text),
  );
  if (!undoAdd) return null;
  const undoCut = await editDoc(from, (text) => {
    const now = cut(text);
    return now.blocks.join('\n') === blocks.join('\n') ? now.text : null;
  });
  if (!undoCut) {
    await undoAdd();
    return null;
  }
  // Back in its old place first. When that place has changed since, the task stays where it is.
  return async () => {
    if (!(await undoCut())) return false;
    if (await undoAdd()) return true;
    // The other document has changed since: rather there than in both.
    await editDoc(from, (text) => cut(text).text);
    return false;
  };
}

/**
 * Moves tasks to the folder of a sprint (0: the backlog). Only a project's own lists are
 * arranged this way: a task written in a spec, a meeting note or a daily note stays there, and
 * so does a sub-task with the task it is part of. A shared list keeps its tasks as well: the
 * people it is shared with would lose sight of them.
 */
export async function placeTasks(
  tasks: Pick<DocTask, 'docId' | 'line' | 'raw' | 'project' | 'listed'>[],
  sprint: number,
): Promise<Undo | null> {
  const team = teamFolder();
  const { bindings } = useShares.getState();
  const undos: Undo[] = [];
  try {
    const mine = tasks.filter(
      (t) =>
        team &&
        t.listed &&
        !bindings[t.docId] &&
        !/^\s/.test(t.raw) &&
        ws().tree.isWithin(t.docId, team.id),
    );
    for (const docId of new Set(mine.map((t) => t.docId))) {
      const list = mine.filter((t) => t.docId === docId);
      const to = await taskList(list[0]!.project!, sprint);
      const undo = to && (await moveLines(docId, to, list));
      if (undo) undos.unshift(undo);
    }
  } catch (err) {
    toastError('Unable to move the task to its folder.', err);
  }
  if (!undos.length) return null;
  return async () => {
    for (const undo of undos) if (!(await undo())) return false;
    return true;
  };
}

/** `setTaskProject` without a message: resolves with its undo, or null when it stays. */
export async function moveTask(
  t: Pick<DocTask, 'docId' | 'line' | 'raw' | 'project' | 'sprint'>,
  project: string,
): Promise<Undo | null> {
  if (sameProject(t.project, project)) return null;
  const share = useShares.getState().bindings[t.docId];
  if (share && share.role !== 'owner') {
    toast({ message: 'This task is in a document shared with you, so it stays there.' });
    return null;
  }
  const to = await listFor(project, t.sprint);
  return to ? moveLines(t.docId, to, [t]) : null;
}

/** Moves a task from wherever it is to a project ('' for none: today's daily note). */
export const setTaskProject = (t: DocTask, project: string) =>
  once(t, async () => {
    try {
      const undo = await moveTask(t, project);
      if (!undo) return false;
      toast({
        message: `Moved to ${project || "today's note"}`,
        tone: 'success',
        action: { label: 'Undo', run: () => void undo() },
      });
      return true;
    } catch (err) {
      toastError('Unable to move the task.', err);
      return false;
    }
  });
