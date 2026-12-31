import { useMemo } from 'react';
import type { EntryId } from '@/domain/types';
import { baseName } from '@/domain/names';
import { setProperty } from '@/domain/properties';
import { addTag, normalizeTag, removeTag } from '@/domain/tags';
import {
  cutTask,
  editTask,
  repeatOf,
  taskWords,
  tickTask as tick,
  uncutTask,
  withDue,
  withRepeat,
  withWords,
  type Task,
} from '@/domain/tasks';
import { isoDate } from '@/domain/templates';
import { openEntry, templatesFolder } from './actions';
import { session, useApp, ws } from './app-store';
import { dialogs } from './dialog-store';
import { docModel } from './doc-model';
import { editorActions } from './editor-store';
import { useShares } from './share';
import { toast, toastError } from './toast-store';

/**
 * What the Table and Tasks pages show and change. Nothing is stored here: rows are read from
 * the documents' index, and every change rewrites one line of the document itself.
 */

export interface DocTask extends Task {
  key: string;
  docId: EntryId;
  /** Its document, or the project when that document is the project's list of tasks. */
  docName: string;
  /** Name of the project it belongs to: the nearest folder that is one. */
  project?: string;
  /** Its document is a list of the project's tasks, not a text that has tasks in it. */
  listed?: boolean;
}

let cache: { of: unknown[]; tasks: DocTask[] } | null = null;

function readTasks(): DocTask[] {
  const { tree } = ws();
  const { knowledge } = session();
  const templates = templatesFolder()?.id;
  const projects = knowledge.projects(tree);
  const out: DocTask[] = [];
  for (const id of knowledge.documents()) {
    const tasks = knowledge.tasksOf(id);
    if (!tasks.length || tree.isTrashed(id) || knowledge.propsOf(id)?.archived) continue;
    // A template's checkboxes are for the documents made from it.
    if (templates && tree.isWithin(id, templates)) continue;
    const project = projects.size
      ? tree.ancestors(id).findLast((f) => projects.has(f.id))
      : undefined;
    const listed = !!project && projects.get(project.id) === id;
    const docName = listed ? project.name : baseName(tree.get(id)?.name ?? '');
    for (const t of tasks)
      out.push({
        ...t,
        docId: id,
        docName,
        project: project?.name,
        listed,
        key: `${id}:${t.line}`,
      });
  }
  return out;
}

/** Every task in every live document. Re-renders when a document changes. */
export function useTasks(): DocTask[] {
  useApp((a) => a.session);
  useApp((a) => a.treeVersion);
  useApp((a) => a.indexVersion);
  return allTasks();
}

/** The same outside a component. */
export function allTasks(): DocTask[] {
  const { session: s, treeVersion, indexVersion } = useApp.getState();
  // The sidebar's count and the page share one pass over the documents.
  const of = [s, treeVersion, indexVersion];
  if (!s) return [];
  if (!cache || cache.of.some((x, i) => x !== of[i])) cache = { of, tasks: readTasks() };
  return cache.tasks;
}

export interface DocRow {
  id: EntryId;
  name: string;
  folder: string;
  status: string;
  due: string;
  tags: string[];
  done: number;
  total: number;
  updatedAt: number;
  editable: boolean;
}

/** Every live Markdown document as a table row. */
export function useDocRows(): DocRow[] {
  const s = useApp((a) => a.session);
  const treeVersion = useApp((a) => a.treeVersion);
  const indexVersion = useApp((a) => a.indexVersion);
  return useMemo(() => {
    if (!s) return [];
    const { tree } = s.workspace;
    return s.knowledge.documents().flatMap((id) => {
      const e = tree.get(id);
      const props = s.knowledge.propsOf(id);
      if (!e || !props || tree.isTrashed(id)) return [];
      const tasks = s.knowledge.tasksOf(id);
      return {
        id,
        name: baseName(e.name),
        folder: tree.dirOf(id),
        status: props.status,
        due: props.due,
        tags: s.knowledge.tagsOf(id),
        done: tasks.filter((t) => t.done).length,
        total: tasks.length,
        updatedAt: e.updatedAt,
        editable: props.editable,
      };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, treeVersion, indexVersion]);
}

// ------------------------------------------------------------------ changes

/** The part two texts differ in, widened to whole lines so an undo can recognise its place. */
function hunk(a: string, b: string) {
  let from = 0;
  while (from < a.length && from < b.length && a[from] === b[from]) from++;
  let end = 0;
  while (
    end < a.length - from &&
    end < b.length - from &&
    a[a.length - 1 - end] === b[b.length - 1 - end]
  )
    end++;
  from = from && a.lastIndexOf('\n', from - 1) + 1;
  while (end > 0 && a[a.length - end - 1] !== '\n') end--;
  return { from, old: a.slice(from, a.length - end), new: b.slice(from, b.length - end) };
}

/**
 * Rewrites a document: through its editor when it is open (so it lands in that document's
 * undo history and reaches collaborators), else in the workspace. `change` returns null when
 * it no longer applies. Resolves with the undo for this change (which resolves to whether it
 * could be undone), or null when nothing changed.
 */
export async function editDoc(
  id: EntryId,
  change: (text: string) => string | null,
  refused = 'The document has changed since. Open it to make this edit.',
): Promise<(() => Promise<boolean>) | null> {
  let before: string | null = null;
  let after: string | null = null;
  const apply = (text: string) => {
    before = text;
    after = change(text);
    return after ?? text;
  };
  try {
    const text = editorActions.textOf(id);
    if (text !== undefined) {
      // The editor's own text, so positions match: it has LF line ends whatever the file has.
      const open = docModel.state(id, text).doc.toString();
      const next = apply(open);
      if (after !== null && next !== open) {
        const h = hunk(open, next);
        const ok = editorActions.edit(id, {
          changes: { from: h.from, to: h.from + h.old.length, insert: h.new },
          userEvent: 'input.view',
        });
        if (!ok) {
          toast({ message: "This document can't be edited right now.", tone: 'error' });
          return null;
        }
        await editorActions.flush(id);
      }
    } else if (useShares.getState().bindings[id]) {
      // Opening a shared document loads the shared text over the local copy.
      refused = 'This document is shared. Open it to make this edit.';
    } else await ws().updateTexts([id], apply);
  } catch (err) {
    toastError('Unable to save the change.', err);
    return null;
  }
  if (before === null || after === null) {
    toast({
      message: refused,
      action: { label: 'Open', run: () => void openEntry(id) },
    });
    return null;
  }
  if (before === after) return null;
  const h = hunk(before, after);
  const done: string = after;
  return async () =>
    (await editDoc(id, (text) => {
      const same = h.new ? text.slice(h.from, h.from + h.new.length) === h.new : text === done;
      return same ? text.slice(0, h.from) + h.old + text.slice(h.from + h.new.length) : null;
    })) !== null;
}

export async function editWithUndo(
  id: EntryId,
  message: string,
  change: (text: string) => string | null,
  onUndo?: () => void,
  refused?: string,
): Promise<boolean> {
  const undo = await editDoc(id, change, refused);
  if (!undo) return false;
  toast({
    message,
    tone: 'success',
    action: {
      label: 'Undo',
      run: () => {
        onUndo?.();
        void undo();
      },
    },
  });
  return true;
}

export const pending = new Set<string>();
/** One edit per task at a time: a second click still has the line as it was before the first. */
export async function once(t: DocTask, edit: () => Promise<boolean>): Promise<boolean> {
  if (pending.has(t.key)) return false;
  pending.add(t.key);
  try {
    return await edit();
  } finally {
    pending.delete(t.key);
  }
}

const FRONT_MATTER = "This document's front matter can't be changed here. Open it to edit it.";

const NEXT_ADDED = 'Done. The next one is added below it';

/** Ticks a checkbox clicked in a formatted view, where `text` is what it shows. */
export function tickLine(id: EntryId, text: string, line: number) {
  const raw = text.split('\n')[line];
  if (raw === undefined) return;
  const change = (now: string) => tick(now, { line, raw }, isoDate());
  // Unticking does not take the added line away again, so offer Undo.
  if (/\[ \]/.test(raw) && repeatOf(raw)) void editWithUndo(id, NEXT_ADDED, change);
  else void editDoc(id, change);
}

export const tickTask = (t: DocTask, onUndo?: () => void) =>
  once(t, () =>
    editWithUndo(
      t.docId,
      t.done
        ? `Open again in ${t.docName}`
        : t.repeat
          ? NEXT_ADDED
          : `Done. Ticked in ${t.docName}`,
      (text) => tick(text, t, isoDate()),
      onUndo,
    ),
  );

export const setTaskDue = (t: DocTask, due: string, message: string) =>
  once(t, () =>
    editWithUndo(t.docId, message, (text) => editTask(text, t, (raw) => withDue(raw, due))),
  );

export const setTaskRepeat = (t: DocTask, repeat: string) =>
  once(t, () =>
    editWithUndo(t.docId, repeat ? `Repeats ${repeat}` : 'No longer repeats', (text) =>
      editTask(text, t, (raw) => withRepeat(raw, repeat)),
    ),
  );

/** Asks for a task's new words. Its dates and sprint are not part of them, so they stay. */
export async function renameTask(t: DocTask) {
  const { words } = taskWords(t.raw);
  const next = await dialogs.prompt({
    title: 'Edit task',
    label: 'Task',
    initial: words,
    confirmLabel: 'Save',
    validate: (v) => (v.trim() ? null : 'Type what the task is.'),
  });
  if (next && next !== words)
    await once(t, () =>
      editWithUndo(t.docId, 'Task changed', (text) => editTask(text, t, (r) => withWords(r, next))),
    );
}

/** Deletes a task with what is indented below it. Undo also works after the document has changed. */
export const deleteTask = (t: DocTask) =>
  once(t, async () => {
    let cut: ReturnType<typeof cutTask> = null;
    if (!(await editorActions.saveBeforeAction([t.docId]))) return false;
    try {
      // Undo is only offered for a while; the document's history has the task after that.
      await ws().nameVersion(t.docId, '');
    } catch (err) {
      toastError('Unable to delete the task.', err);
      return false;
    }
    if (!(await editDoc(t.docId, (text) => (cut = cutTask(text, t))?.rest ?? null))) return false;
    const gone = cut!;
    toast({
      message: `Deleted “${t.title.length > 60 ? `${t.title.slice(0, 60)}…` : t.title}”`,
      tone: 'success',
      duration: 15000,
      action: {
        label: 'Undo',
        run: () => void editDoc(t.docId, (text) => uncutTask(text, gone)),
      },
    });
    return true;
  });

export const setDocProperty = (
  row: Pick<DocRow, 'id'>,
  key: 'status' | 'due' | 'icon',
  value: string,
  message: string,
) =>
  editWithUndo(
    row.id,
    message,
    (text) => setProperty(text, key, value || null),
    undefined,
    FRONT_MATTER,
  );

export function toggleDocTag(row: Pick<DocRow, 'id' | 'tags'>, input: string) {
  const tag = normalizeTag(input);
  const has = row.tags.includes(tag);
  return editWithUndo(
    row.id,
    has ? `Removed #${tag}` : `Tagged #${tag}`,
    (text) => {
      const next = has ? removeTag(text, tag) : addTag(text, tag);
      return next === text ? null : next;
    },
    undefined,
    FRONT_MATTER,
  );
}
