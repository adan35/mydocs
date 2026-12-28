import type { Entry, EntryId } from '@/domain/types';
import {
  NAME_ERROR_MESSAGES,
  baseName,
  extensionOf,
  isMarkdownName,
  sanitizeName,
  validateName,
} from '@/domain/names';
import {
  TEMPLATES,
  expandTemplate,
  isoDate,
  templateFromFile,
  type Template,
} from '@/domain/templates';
import { isValidTag, normalizeTag } from '@/domain/tags';
import { appActions, session, useApp, ws } from './app-store';
import { dialogs } from './dialog-store';
import { canPair, editorActions, useEditor } from './editor-store';
import { navigate, useRouter } from './router';
import { toast, toastError, useToasts } from './toast-store';
import { useUi } from './ui-store';
import { useSettings } from './settings-store';
import { exportFile, exportHtml, exportText, exportZip } from './exporter';
import { exportSite } from './publish';
import { backup } from './backup';
import { readZip } from './zip-read';
import { UNREADABLE_REASON, importItems, type ImportItem, type ImportResult } from './importer';
import { canPrint, canRevealInFileManager, revealInFileManager } from '@/platform';
import { sourcePaths } from './source-paths';
import { diskLinks, useDiskLinks } from './disk-links';
import { folderSync } from './folder-sync';
import { dirname, relativePath, resolvePath } from '@/domain/paths';
import { NEW_FILE_BODIES, lastNewKind, type NewKindId } from '@/domain/new-document';
import { prefs } from './prefs';
import { quickNote } from './notes';

/**
 * User-facing commands. Each one handles its own confirmation, errors and
 * feedback, so menus, shortcuts and the command palette can all call them.
 */

const nameValidator = (value: string) => {
  const err = validateName(value);
  return err ? NAME_ERROR_MESSAGES[err] : null;
};

/** The folder new items go into: the current folder view or the active doc's folder. */
export function contextFolderId(): EntryId | null {
  const route = useRouter.getState().route;
  const tree = ws().tree;
  if (route.name === 'folder')
    return route.id && tree.get(route.id) && !tree.isTrashed(route.id) ? route.id : null;
  const active = useEditor.getState().activeId;
  if (route.name === 'doc' && active) return tree.get(active)?.parentId ?? null;
  return null;
}

export async function openEntry(id: EntryId, anchor?: string) {
  const e = ws().get(id);
  if (!e) return;
  useUi.getState().setDrawer(false);
  if (e.kind === 'folder') {
    navigate({ name: 'folder', id });
    return;
  }
  appActions.touchRecent(id);
  appActions.reveal(id);
  // Switch views at once; the document shows its loading state until its text is read.
  const opening = editorActions.open(id);
  navigate({ name: 'doc', id, anchor });
  await opening;
}

/** Opens a file next to the document on screen (or on its own when there is none). */
export async function openToSide(id: EntryId) {
  const route = useRouter.getState().route;
  const beside = route.name === 'doc' ? route.id : useEditor.getState().activeId;
  if (!beside || !ws().get(beside) || (beside === id && route.name !== 'doc')) return openEntry(id);
  if (!canPair([id, beside])) {
    toast({
      message: 'This file can be open on one side only.',
      detail: 'To compare it, open another file to the side from Files.',
    });
    return;
  }
  appActions.touchRecent(id);
  editorActions.openBeside(id, beside);
  editorActions.requestFocus(id);
  await editorActions.open(id);
}

/** The document on screen on both sides, or back to one when two are open. */
export function toggleSideBySide() {
  const route = useRouter.getState().route;
  if (useEditor.getState().panes) editorActions.closePane();
  else if (route.name === 'doc') void openToSide(route.id);
}

/** Two documents fit side by side from tablet size up. */
export const roomForTwo = () => matchMedia('(min-width: 768px)').matches;

/** Shows an entry in the Files panel: opens the panel (drawer on small screens), expands its folders, scrolls to it. */
export function revealInFiles(id: EntryId) {
  if (!ws().get(id)) return;
  const ui = useUi.getState();
  if (matchMedia('(max-width: 1099px)').matches) ui.setDrawer(true);
  else if (!ui.sidebarOpen) ui.setSidebar(true);
  appActions.reveal(id);
  ui.requestReveal(id);
}

/**
 * Opens the folder holding a file in File Explorer. Documents live inside My Doc, so only a
 * file the desktop app opened from disk has a place to show; for anything else (and in
 * browsers, which can't open the file manager) the toast says so and offers a copy.
 */
export async function showInFileExplorer(id: EntryId) {
  const e = ws().get(id);
  if (!e || e.kind !== 'file') return;
  const path = canRevealInFileManager ? sourcePaths.get(id) : undefined;
  if (path) {
    try {
      await revealInFileManager(path);
    } catch (err) {
      toastError("The original file was moved or deleted, so File Explorer can't show it.", err);
    }
    return;
  }
  const linked = diskLinks.isLinked(id) ? useDiskLinks.getState().links[id]?.fileName : undefined;
  toast({
    message: canRevealInFileManager
      ? 'This document is stored inside My Doc.'
      : "Browsers can't open File Explorer.",
    detail: linked
      ? `It is linked to "${linked}" on your computer; look for that file in the folder you imported it from.`
      : `Save a copy to put "${e.name}" in a folder you choose.`,
    action: {
      label: canRevealInFileManager ? 'Save a copy…' : 'Download a copy',
      run: () => void exportEntry(id, 'file'),
    },
  });
}

export type CopyPathKind = 'workspace' | 'absolute' | 'relative' | 'name' | 'wiki';

/** The open document, which a relative path starts from (it may be `id` itself). */
export function relativeBase(): EntryId | undefined {
  const active = useEditor.getState().activeId;
  return active && ws().get(active) ? active : undefined;
}

/**
 * Copies an entry's path in one of several forms. Browsers never reveal where a file lives on
 * disk, so "absolute" is the path inside My Doc from its root.
 */
/** `[[Name]]`, or `[[Folder/Name]]` when another document has the same name. */
export function wikiLinkTo(id: EntryId): string {
  const { tree } = ws();
  const base = baseName(tree.get(id)!.name);
  const clash = tree.liveEntries().some((o) => o.id !== id && baseName(o.name) === base);
  return `[[${clash ? tree.pathOf(id).replace(/\.md$/i, '') : base}]]`;
}

export async function copyPath(id: EntryId, kind: CopyPathKind) {
  const tree = ws().tree;
  const e = tree.get(id);
  if (!e) return;
  const path = tree.pathOf(id);
  let text = path;
  let what = 'path';
  if (kind === 'absolute') {
    text = `/${path}`;
    what = 'full path';
  } else if (kind === 'name') {
    text = e.name;
    what = 'file name';
  } else if (kind === 'relative') {
    const from = relativeBase();
    if (!from) return;
    text = relativePath(dirname(tree.pathOf(from)), path);
    what = 'relative path';
  } else if (kind === 'wiki') {
    text = wikiLinkTo(id);
    what = 'wiki link';
  }
  try {
    await navigator.clipboard.writeText(text);
    toast({
      message: `Copied ${what}.`,
      detail:
        kind === 'absolute'
          ? `${text}. Browsers can't read the real location on disk, so this is the path inside My Doc.`
          : text,
      tone: 'success',
    });
  } catch (err) {
    toastError('Unable to copy to the clipboard.', err);
  }
}

async function guard<T>(message: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn();
  } catch (err) {
    toastError(err instanceof Error && err.name === 'WorkspaceError' ? err.message : message, err);
    return undefined;
  }
}

export const TEMPLATES_FOLDER = 'Templates';

/** The top-level "Templates" folder, if the workspace has one. */
export function templatesFolder(): Entry | undefined {
  const tree = ws().tree;
  return tree
    .childrenOf(null)
    .find((e) => e.kind === 'folder' && e.name.toLowerCase() === TEMPLATES_FOLDER.toLowerCase());
}

/** Markdown files in the Templates folder are templates too; they come first. */
export function workspaceTemplates(): Template[] {
  const folder = templatesFolder();
  if (!folder) return [];
  const tree = ws().tree;
  return tree
    .childrenOf(folder.id)
    .filter((e) => e.kind === 'file' && isMarkdownName(e.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((e) =>
      templateFromFile(`user:${e.id}`, baseName(e.name), ws().allTexts().get(e.id) ?? ''),
    );
}

let creating: Promise<void> = Promise.resolve();

/** Creates a text file (name made free, body made from the final name) and opens it for writing. */
function createTextFile(
  parentId: EntryId | null,
  desiredName: string,
  bodyFor: (title: string) => string,
) {
  // Keys typed while the document is created must not press the "New document" button again.
  if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
  // One at a time: the name (and the heading made from it) must be free when the file is created.
  const run = creating.then(() =>
    guard('Unable to create the document.', async () => {
      const name = ws().freeName(parentId, desiredName);
      const entry = await ws().createFile(parentId, name, bodyFor(baseName(name)));
      if (parentId) appActions.setExpanded(parentId, true);
      // A new document is for writing: open it in the editor with the cursor in place.
      if (isMarkdownName(name) && useSettings.getState().defaultViewMode === 'preview')
        useUi.getState().setViewMode(entry.id, 'edit');
      editorActions.requestFocus(entry.id, { end: true });
      await openEntry(entry.id);
      return entry;
    }),
  );
  creating = run.then(() => undefined);
  return run;
}

/** Creates a Markdown document, from a template when one is given. */
export async function newDocument(
  parentId: EntryId | null = contextFolderId(),
  templateId?: string,
) {
  const template =
    [...workspaceTemplates(), ...TEMPLATES].find((t) => t.id === (templateId ?? 'blank')) ??
    TEMPLATES[0]!;
  const title = expandTemplate(template.fileName, { title: '' }) || 'Untitled';
  return createTextFile(parentId, `${title}.md`, (name) =>
    expandTemplate(template.body, { title: name, date: isoDate() }),
  );
}

const NEW_KIND_KEY = 'mydoc:new-kind';

/** The kind "New document" offered first: the one picked last time. */
export const rememberedNewKind = () => lastNewKind(prefs.get<unknown>(NEW_KIND_KEY, null));

/**
 * "New document": asks which kind to make, then makes it. `quick` (Shift+click) skips the
 * question and makes a Markdown document.
 */
export async function chooseNewDocument(
  parentId: EntryId | null = contextFolderId(),
  quick = false,
) {
  if (quick) return newDocument(parentId);
  const kind = await dialogs.newDocument(rememberedNewKind());
  if (!kind) return;
  prefs.set(NEW_KIND_KEY, kind);
  return createOfKind(kind, parentId);
}

export function createOfKind(kind: NewKindId, parentId: EntryId | null) {
  switch (kind) {
    case 'md':
      return newDocument(parentId);
    case 'meeting':
      return newDocument(
        parentId,
        TEMPLATES.some((t) => t.id === 'minutes') ? 'minutes' : 'meeting',
      );
    case 'txt':
      return createTextFile(parentId, 'Untitled.txt', NEW_FILE_BODIES.txt);
    case 'csv':
      return createTextFile(parentId, 'Untitled.csv', NEW_FILE_BODIES.csv);
    case 'html':
      return createTextFile(parentId, 'Untitled.html', NEW_FILE_BODIES.html);
    case 'xlsx':
      return newSpreadsheet(parentId);
    case 'note':
    case 'list':
      return quickNote(kind);
    case 'template':
      return newFromTemplate(parentId);
  }
}

/** Creates an empty Excel workbook and opens it in the sheet view. */
export async function newSpreadsheet(parentId: EntryId | null = contextFolderId()) {
  return guard('Unable to create the spreadsheet.', async () => {
    const { convert } = await import('@/lib/convert/client');
    const { emptySheet } = await import('@/lib/convert/workbook');
    const sheet = emptySheet('Sheet1', 0, 0);
    const out = await convert('writeXlsx', { workbook: { sheets: [sheet] } });
    const name = ws().freeName(parentId, 'Untitled.xlsx');
    const entry = await ws().createFile(
      parentId,
      name,
      new Blob([out.data as BlobPart], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
    );
    if (parentId) appActions.setExpanded(parentId, true);
    await openEntry(entry.id);
    return entry;
  });
}

export async function newFromTemplate(parentId: EntryId | null = contextFolderId()) {
  const id = await dialogs.template();
  if (id) return newDocument(parentId, id);
}

const dailySegments = () =>
  useSettings
    .getState()
    .dailyFolder.split('/')
    .map((s) => s.trim())
    .filter(Boolean);

/** The daily notes there are, by day (`YYYY-MM-DD`). */
export function dailyNotes(): Map<string, EntryId> {
  const { tree } = ws();
  let parentId: EntryId | null = null;
  for (const seg of dailySegments()) {
    const folder: Entry | undefined = tree
      .childrenOf(parentId)
      .find((e) => e.kind === 'folder' && e.name.toLowerCase() === seg.toLowerCase());
    if (!folder) return new Map();
    parentId = folder.id;
  }
  return new Map(
    tree
      .childrenOf(parentId)
      .filter((e) => e.kind === 'file' && /^\d{4}-\d{2}-\d{2}\.md$/i.test(e.name))
      .map((e) => [e.name.slice(0, 10), e.id]),
  );
}

/**
 * The note of a day (YYYY-MM-DD.md in the daily notes folder), created from the daily template
 * if needed.
 */
export async function ensureDailyNote(
  date = isoDate(),
): Promise<{ entry: Entry; created: boolean }> {
  let parentId: EntryId | null = null;
  for (const seg of dailySegments()) parentId = (await ws().ensureFolder(parentId, seg)).id;
  const existing = dailyNotes().get(date);
  if (existing) return { entry: ws().get(existing)!, created: false };
  const template = TEMPLATES.find((t) => t.id === 'daily')!;
  const entry = await ws().createFile(
    parentId,
    `${date}.md`,
    expandTemplate(template.body, { title: date, date }),
    { uniquify: false },
  );
  return { entry, created: true };
}

/** Opens the note of a day (today's by default), creating it if needed. */
export async function openDailyNote(date?: string) {
  return guard('Unable to open the daily note.', async () => {
    const { entry, created } = await ensureDailyNote(date);
    if (created) {
      if (entry.parentId) appActions.setExpanded(entry.parentId, true);
      if (useSettings.getState().defaultViewMode === 'preview')
        useUi.getState().setViewMode(entry.id, 'edit');
    }
    editorActions.requestFocus(entry.id, { end: true });
    await openEntry(entry.id);
    return entry;
  });
}

/** Copies a document into the Templates folder so it shows up in "New from template". */
export async function saveAsTemplate(id: EntryId) {
  const e = ws().get(id);
  if (!e) return;
  if (!(await editorActions.saveBeforeAction([id]))) return;
  return guard('Unable to save the template.', async () => {
    const folder = templatesFolder() ?? (await ws().createFolder(null, TEMPLATES_FOLDER));
    const text = await ws().readText(id);
    const entry = await ws().createFile(folder.id, e.name, text);
    toast({
      message: `Saved "${baseName(entry.name)}" as a template.`,
      detail: 'Use {{title}}, {{date}} and {{time}} for values filled in when you use it.',
      tone: 'success',
      action: { label: 'Open', run: () => void openEntry(entry.id) },
    });
    return entry;
  });
}

export async function newFolder(parentId: EntryId | null = contextFolderId()) {
  const name = await dialogs.prompt({
    title: 'New folder',
    label: 'Folder name',
    initial: ws().freeName(parentId, 'New folder'),
    confirmLabel: 'Create',
    validate: nameValidator,
  });
  if (!name) return;
  return guard('Unable to create the folder.', async () => {
    const entry = await ws().createFolder(parentId, name);
    if (parentId) appActions.setExpanded(parentId, true);
    return entry;
  });
}

export async function renameEntry(id: EntryId) {
  const e = ws().get(id);
  if (!e) return;
  const ext = e.kind === 'file' ? extensionOf(e.name) : '';
  const name = await dialogs.prompt({
    title: e.kind === 'folder' ? 'Rename folder' : 'Rename',
    label: 'Name',
    initial: e.name,
    confirmLabel: 'Rename',
    selectRange: [0, ext ? e.name.length - ext.length - 1 : e.name.length],
    validate: nameValidator,
  });
  if (!name || name === e.name) return;
  return renameTo(id, await keepExtension(e.name, name));
}

/**
 * Typing a name without an extension keeps the current one, so "Notes" stays a
 * Markdown document. Changing the extension on purpose asks first, because it
 * changes how the file opens.
 */
async function keepExtension(oldName: string, newName: string): Promise<string> {
  const oldExt = extensionOf(oldName);
  // Dotfiles (".dockerignore", ".env") are kept exactly as typed.
  if (!oldExt || (newName.startsWith('.') && !newName.slice(1).includes('.'))) return newName;
  const newExt = extensionOf(newName);
  // "Report 2.0" or "v1.final" have a dot but no real extension.
  if (!/^[a-z][a-z0-9]{0,7}$/.test(newExt)) return `${newName}.${oldExt}`;
  if (newExt.toLowerCase() === oldExt.toLowerCase()) return newName;
  const ok = await dialogs.confirm({
    title: `Change the file type to .${newExt}?`,
    message: `"${newName}" will no longer open as a .${oldExt} file. Keep .${oldExt} to leave it as it is.`,
    confirmLabel: `Use .${newExt}`,
    cancelLabel: `Keep .${oldExt}`,
  });
  return ok ? newName : `${newName}.${oldExt}`;
}

export async function renameTo(id: EntryId, name: string) {
  if (!(await editorActions.saveBeforeAction())) return;
  return guard('Unable to rename.', () => ws().rename(id, name));
}

/** Closes a tab. Leaves the document first so the view doesn't reopen it while closing. */
export async function closeTab(id: EntryId) {
  if (!(await editorActions.saveBeforeAction([id]))) return;
  const route = useRouter.getState().route;
  const b = useEditor.getState().buffers[id];
  const dirty = !!b && b.status !== 'loading' && b.text !== b.savedText;
  if (!dirty && route.name === 'doc' && route.id === id) {
    const { tabs } = useEditor.getState();
    const rest = tabs.filter((t) => t !== id);
    const other = editorActions.otherPane();
    const next = other && other !== id ? other : rest[Math.min(tabs.indexOf(id), rest.length - 1)];
    navigate(next ? { name: 'doc', id: next } : { name: 'home' }, { replace: true });
  }
  await editorActions.close(id);
}

/**
 * Closes several tabs. When the document on screen is among them, it moves to `keep`
 * (or the last remaining tab, or Home) first so the view doesn't reopen it.
 */
export async function closeTabs(ids: EntryId[], keep?: EntryId) {
  const { pinned } = useEditor.getState();
  const closing = ids.filter((t) => !pinned.includes(t));
  if (!closing.length) return;
  if (!(await editorActions.saveBeforeAction())) return;
  const route = useRouter.getState().route;
  if (route.name === 'doc' && closing.includes(route.id)) {
    const rest = useEditor.getState().tabs.filter((t) => !closing.includes(t));
    const other = editorActions.otherPane();
    const next = [keep, other].find((t) => t && rest.includes(t)) ?? rest[rest.length - 1];
    navigate(next ? { name: 'doc', id: next } : { name: 'home' }, { replace: true });
  }
  for (const t of closing) await editorActions.close(t);
}

/** Closes every unpinned tab except `id`, which ends up on screen. */
export async function closeOtherTabs(id: EntryId) {
  await closeTabs(
    useEditor.getState().tabs.filter((t) => t !== id),
    id,
  );
  if (useEditor.getState().tabs.includes(id)) await openEntry(id);
}

export function closeTabsToRight(id: EntryId) {
  const { tabs } = useEditor.getState();
  return closeTabs(tabs.slice(tabs.indexOf(id) + 1), id);
}

export function closeAllTabs() {
  return closeTabs(useEditor.getState().tabs);
}

export async function moveEntries(ids: EntryId[], targetId?: EntryId | null) {
  if (!ids.length) return;
  let target = targetId;
  if (target === undefined) {
    target = await dialogs.pickFolder({
      title: ids.length > 1 ? `Move ${ids.length} items` : `Move "${ws().get(ids[0]!)?.name}"`,
      confirmLabel: 'Move here',
      excludeIds: ids,
    });
    if (target === undefined) return;
  }
  const tree = ws().tree;
  if (ids.some((id) => !tree.canMove(id, target))) {
    toast({ message: "A folder can't be moved into itself.", tone: 'error' });
    return;
  }
  const previous = new Map(ids.map((id) => [id, ws().get(id)?.parentId ?? null]));
  if (!(await editorActions.saveBeforeAction())) return;
  const moved = await guard('Unable to move.', () => ws().move(ids, target));
  if (!moved?.length) return;
  if (target) appActions.setExpanded(target, true);
  const dest = target ? ws().get(target)?.name : 'the workspace root';
  toast({
    message:
      moved.length === 1
        ? `Moved "${moved[0]!.name}" to ${dest}.`
        : `Moved ${moved.length} items to ${dest}.`,
    action: {
      label: 'Undo',
      run: () => {
        void (async () => {
          for (const m of moved) await ws().move([m.id], previous.get(m.id) ?? null);
        })();
      },
    },
  });
}

export async function duplicateEntry(id: EntryId) {
  const affected = Object.keys(useEditor.getState().buffers).filter((doc) =>
    ws().tree.isWithin(doc, id),
  );
  if (!(await editorActions.saveBeforeAction(affected))) return;
  const copy = await guard('Unable to duplicate.', () => ws().duplicate(id));
  if (copy) toast({ message: `Created "${copy.name}".`, tone: 'success' });
  return copy;
}

export async function trashEntries(ids: EntryId[]) {
  if (!ids.length) return;
  const affected = Object.keys(useEditor.getState().buffers).filter((id) =>
    ids.some((root) => ws().tree.isWithin(id, root)),
  );
  if (!(await editorActions.saveBeforeAction(affected))) return;
  const trashed = await guard('Unable to move to Trash.', () => ws().trash(ids));
  if (!trashed?.length) return;
  const first = ws().get(trashed[0]!);
  const route = useRouter.getState().route;
  if (route.name === 'doc' && ws().tree.isTrashed(route.id)) {
    const next = useEditor.getState().activeId;
    if (next && !ws().tree.isTrashed(next)) navigate({ name: 'doc', id: next }, { replace: true });
    else navigate({ name: 'home' }, { replace: true });
  }
  if (route.name === 'folder' && route.id && ws().tree.isTrashed(route.id))
    navigate({ name: 'home' }, { replace: true });
  undoTrashToast = {
    ids: trashed,
    toast: toast({
      message:
        trashed.length === 1
          ? `"${first?.name}" moved to Trash.`
          : `${trashed.length} items moved to Trash.`,
      action: { label: 'Undo', run: () => void restoreEntries(trashed, true) },
    }),
  };
}

/** The latest "moved to Trash · Undo" toast, closed once its items are deleted for good. */
let undoTrashToast: { ids: EntryId[]; toast: number } | null = null;
function dropStaleUndo() {
  if (undoTrashToast?.ids.some((id) => !ws().get(id))) {
    useToasts.getState().dismiss(undoTrashToast.toast);
    undoTrashToast = null;
  }
}

export async function restoreEntries(ids: EntryId[], quiet = false) {
  const restored = await guard('Unable to restore.', () => ws().restore(ids));
  if (!restored?.length) return;
  for (const r of restored) appActions.reveal(r.id);
  if (!quiet) {
    toast({
      message:
        restored.length === 1
          ? `Restored "${restored[0]!.name}".`
          : `Restored ${restored.length} items.`,
      tone: 'success',
      action:
        restored[0]!.kind === 'file'
          ? { label: 'Open', run: () => void openEntry(restored[0]!.id) }
          : undefined,
    });
  }
}

export async function deletePermanently(ids: EntryId[]) {
  if (!ids.length) return;
  const name = ws().get(ids[0]!)?.name;
  const ok = await dialogs.confirm({
    title: 'Delete permanently?',
    message:
      ids.length === 1
        ? `"${name}" will be deleted forever, including its version history. This can't be undone.`
        : `${ids.length} items will be deleted forever, including their version history. This can't be undone.`,
    confirmLabel: 'Delete forever',
    danger: true,
  });
  if (!ok) return;
  await guard('Unable to delete.', () => ws().deletePermanently(ids));
  dropStaleUndo();
}

export async function emptyTrash() {
  const count = ws().tree.trashedRoots().length;
  if (!count) return;
  const ok = await dialogs.confirm({
    title: 'Empty Trash?',
    message: `${count} item${count > 1 ? 's' : ''} will be deleted forever, including version history. This can't be undone.`,
    confirmLabel: 'Empty Trash',
    danger: true,
  });
  if (!ok) return;
  await guard('Unable to empty the Trash.', () => ws().emptyTrash());
  dropStaleUndo();
}

export async function toggleFavorite(id: EntryId) {
  const e = ws().get(id);
  if (!e) return;
  await guard('Unable to update favorites.', () => ws().setFavorite(id, !e.favorite));
}

/** Adds or removes several entries from Favorites, skipping those already in that state. */
export async function favoriteEntries(ids: EntryId[], favorite: boolean) {
  const changed = ids.filter((id) => {
    const e = ws().get(id);
    return e && !!e.favorite !== favorite;
  });
  for (const id of changed)
    await guard('Unable to update favorites.', () => ws().setFavorite(id, favorite));
  if (changed.length > 1)
    toast({
      message: `${changed.length} items ${favorite ? 'added to' : 'removed from'} Favorites.`,
    });
}

/** Resolves to the first imported file, once the import is done. */
export async function runImport(
  items: ImportItem[],
  targetId: EntryId | null = contextFolderId(),
): Promise<EntryId | undefined> {
  if (!items.length) return;
  if (!(await editorActions.saveBeforeAction())) return;
  const progressToast = toast({
    message: `Importing ${items.length} item${items.length > 1 ? 's' : ''}…`,
    duration: 60_000,
  });
  try {
    const result = await importItems(ws(), targetId, items, (name, remaining) =>
      dialogs.conflict({ name, count: remaining }),
    );
    dismissToast(progressToast);
    for (const { id, handle, binary } of result.diskLinks)
      await diskLinks.link(id, handle, { binary });
    // Ask for write access while the picker's click still counts as a user gesture.
    void diskLinks.requestAll(result.diskLinks.map((l) => l.id));
    await linkImportedFolders(items, targetId, result.skipped);
    if (targetId) appActions.setExpanded(targetId, true);
    const parts = [`${result.files} file${result.files === 1 ? '' : 's'}`];
    if (result.folders) parts.push(`${result.folders} folder${result.folders === 1 ? '' : 's'}`);
    if (result.replaced) parts.push(`${result.replaced} replaced`);
    const skipped = result.skipped.filter(
      (s) => s.reason !== 'Already exists.' && s.reason !== 'Import cancelled.',
    );
    toast({
      message: `Imported ${parts.join(', ')}.`,
      detail: skipped.length
        ? `${skipped.length} skipped: ${skipped
            .slice(0, 3)
            .map((s) => `${s.path} (${s.reason})`)
            .join('; ')}${skipped.length > 3 ? '…' : ''}`
        : undefined,
      tone: skipped.length ? 'info' : 'success',
    });
    // Take the user to what they just imported: into the imported folder, or the first file.
    if (result.firstFolderId) {
      appActions.reveal(result.firstFolderId);
      appActions.setExpanded(result.firstFolderId, true);
      await openEntry(result.firstFolderId);
    } else if (result.firstFileId) await openEntry(result.firstFileId);
    return result.firstFileId;
  } catch (err) {
    dismissToast(progressToast);
    toastError('The import stopped before finishing. Files imported so far were kept.', err);
  }
}

/** Keeps a handle to each folder imported from disk, so files added there later can be imported. */
async function linkImportedFolders(
  items: ImportItem[],
  targetId: EntryId | null,
  skipped: ImportResult['skipped'],
) {
  const unread = new Set(skipped.filter((s) => s.reason === UNREADABLE_REASON).map((s) => s.path));
  const roots = new Map<FileSystemDirectoryHandle, string[]>();
  for (const { root, path } of items) {
    if (!root || unread.has(path)) continue;
    roots.set(root, [...(roots.get(root) ?? []), path.slice(root.name.length + 1)]);
  }
  for (const [root, seen] of roots) {
    const name = sanitizeName(root.name).toLowerCase();
    const folder = ws()
      .tree.childrenOf(targetId)
      .find((e) => e.kind === 'folder' && e.name.toLowerCase() === name);
    if (folder) await folderSync.link(folder.id, root, seen);
  }
}

/** "Sync folder with disk" on a linked folder (runs from a click, so it can ask for permission). */
export const syncFolder = (id: EntryId) => folderSync.syncNow(id);

/** Links an already imported folder to its folder on disk and imports the files it is missing. */
export const linkFolderToDisk = (id: EntryId) => folderSync.pickAndLink(id);

function dismissToast(id: number) {
  useToasts.getState().dismiss(id);
}

export async function exportEntry(
  id: EntryId | null,
  format: 'file' | 'html' | 'zip' | 'pdf' | 'print' | 'txt' | 'site',
) {
  await editorActions.flushAll();
  const drafts = editorActions.drafts();
  await guard('Unable to export.', async () => {
    if (format === 'zip') {
      const workspace = ws();
      const { saved, missing } = await exportZip(workspace, id, drafts);
      if (missing.length)
        toast({
          tone: 'error',
          message: `${missing.length} file${missing.length === 1 ? '' : 's'} could not be read and ${missing.length === 1 ? 'is' : 'are'} not in the zip.`,
          detail: missing.slice(0, 5).join(', ') + (missing.length > 5 ? '…' : ''),
          duration: 20_000,
        });
      if (saved && !id) void backup.exported(workspace).catch(console.error);
      return;
    }
    if (format === 'site') return exportSite(ws(), { rootId: id, drafts });
    if (!id) return;
    if (format === 'file') return exportFile(ws(), id, drafts.get(id));
    if (format === 'html') return exportHtml(ws(), id, drafts.get(id));
    if (format === 'txt') return exportText(ws(), id, drafts.get(id));
    if (format === 'pdf') {
      // A real PDF file, made here; the print dialog isn't needed (or available on phones).
      const { runConversion, exportConversion } = await import('./convert');
      const result = await runConversion(id, 'pdf');
      if (!(await exportConversion(result))) return;
      const warnings = result.report.notes.filter((n) => n.severity === 'warning');
      if (warnings.length)
        toast({
          message: `Saved ${result.name}. ${warnings[0]!.message}`,
          action: { label: 'Details', run: () => void dialogs.convert(id, 'pdf') },
        });
      return;
    }
    if (format === 'print') {
      if (!canPrint) return exportEntry(id, 'pdf');
      // Prints the reading view through the system dialog ("Save as PDF" as the printer).
      await openEntry(id);
      useUi.getState().setReadingMode(true);
      setTimeout(() => window.print(), 400);
    }
  });
}

/** Links a plain-text mention of `targetId` in `sourceId` (from "Unlinked mentions"). */
export async function linkMention(sourceId: EntryId, targetId: EntryId) {
  const target = ws().get(targetId);
  if (!target) return;
  if (!(await editorActions.saveBeforeAction([sourceId]))) return;
  await guard('Unable to add the link.', () => ws().linkMention(sourceId, baseName(target.name)));
}

export async function addTagTo(id: EntryId) {
  const tag = await dialogs.prompt({
    title: 'Add tag',
    label: 'Tag',
    confirmLabel: 'Add',
    validate: (v) =>
      isValidTag(normalizeTag(v)) ? null : 'Tags can use letters, numbers, -, _ and /.',
  });
  if (!tag) return;
  if (!(await editorActions.saveBeforeAction([id]))) return;
  await guard('Unable to add the tag.', () => ws().addTag(id, tag));
}

export async function removeTagFrom(id: EntryId, tag: string) {
  if (!(await editorActions.saveBeforeAction([id]))) return;
  await guard('Unable to remove the tag.', () => ws().removeTag(id, tag));
}

export async function renameTagEverywhere(tag: string) {
  const next = await dialogs.prompt({
    title: `Rename #${tag}`,
    label: 'New tag name',
    initial: tag,
    confirmLabel: 'Rename',
    validate: (v) =>
      isValidTag(normalizeTag(v)) ? null : 'Tags can use letters, numbers, -, _ and /.',
  });
  if (!next || normalizeTag(next) === tag) return;
  if (!(await editorActions.saveBeforeAction())) return;
  const ids = session().knowledge.docsWithTag(ws().tree, tag);
  const changed = await guard('Unable to rename the tag.', () =>
    ws().renameTag(ids, tag, normalizeTag(next)),
  );
  if (changed) {
    toast({
      message: `Renamed #${tag} to #${normalizeTag(next)} in ${changed.length} document${changed.length === 1 ? '' : 's'}.`,
      tone: 'success',
    });
    navigate({ name: 'tags', tag: normalizeTag(next) }, { replace: true });
  }
}

export async function restoreVersion(id: EntryId, versionId: string) {
  if (!(await editorActions.saveBeforeAction([id]))) return;
  const restored = await guard('Unable to restore this version.', () =>
    ws().restoreVersion(id, versionId),
  );
  if (restored)
    toast({
      message: 'Version restored. The previous text was saved to history.',
      tone: 'success',
    });
}

export function selectedOrActive(): Entry | undefined {
  const id = useEditor.getState().activeId;
  return id ? ws().get(id) : undefined;
}

export async function newWorkspace() {
  const name = await dialogs.prompt({
    title: 'New workspace',
    label: 'Workspace name',
    initial: 'New workspace',
    confirmLabel: 'Create',
    validate: nameValidator,
  });
  if (!name) return;
  if (!(await editorActions.saveBeforeAction())) return;
  await guard('Unable to create the workspace.', async () => {
    await appActions.createWorkspace(name.trim());
    await editorActions.restoreSession();
    navigate({ name: 'home' });
  });
}

export async function switchWorkspace(id: string) {
  if (!(await editorActions.saveBeforeAction())) return;
  await guard('Unable to open the workspace.', async () => {
    await appActions.switchWorkspace(id);
    await editorActions.restoreSession();
    navigate({ name: 'home' });
  });
}

export async function renameWorkspace() {
  const s = useApp.getState().session;
  if (!s) return;
  const name = await dialogs.prompt({
    title: 'Rename workspace',
    label: 'Workspace name',
    initial: s.workspace.name,
    confirmLabel: 'Rename',
    validate: nameValidator,
  });
  if (!name) return;
  await guard('Unable to rename the workspace.', () =>
    appActions.renameWorkspace(s.workspace.id, name.trim()),
  );
}

export async function deleteWorkspace() {
  const s = useApp.getState().session;
  if (!s) return;
  const ok = await dialogs.confirm({
    title: `Delete "${s.workspace.name}"?`,
    message:
      "Every document, folder and version in this workspace will be deleted from this device. Export it first if you want a copy. This can't be undone.",
    confirmLabel: 'Delete workspace',
    danger: true,
  });
  if (!ok) return;
  if (!(await editorActions.saveBeforeAction())) return;
  await guard('Unable to delete the workspace.', async () => {
    await appActions.deleteWorkspace(s.workspace.id);
    await editorActions.restoreSession();
    navigate({ name: 'home' });
  });
}

/**
 * Opens a backup (or any exported zip) as a new workspace, exactly as it was. The current
 * workspace isn't touched, and nothing is created until the whole zip has been read.
 */
export async function restoreBackup(file: File) {
  const progress = toast({ message: `Reading "${file.name}"…`, duration: 600_000 });
  try {
    const zip = await backup.open(file, file.name);
    if (!zip) return;
    const items = (await readZip(zip)).map(({ path, file }) => ({
      path,
      file: file ?? new Blob(),
      folder: !file,
    }));
    if (!items.length) throw new Error('This backup is empty.');
    const name = file.name
      .replace(/\.zip(\.enc)?$/i, '')
      .replace(/ \([a-z0-9]{8}\) (\S+) \d{6}.*$/i, ' $1');
    // Reading a big backup takes a while; save what was typed meanwhile.
    if (!(await editorActions.saveBeforeAction())) return;
    await appActions.createWorkspace(`${name} (restored)`);
    const result = await importItems(
      ws(),
      null,
      items,
      async () => ({ action: 'keep-both', applyToAll: true }),
      undefined,
      true,
    );
    await editorActions.restoreSession();
    navigate({ name: 'home' });
    toast({
      message: `Restored ${result.files} file${result.files === 1 ? '' : 's'} into a new workspace.`,
      detail: result.skipped.length
        ? `${result.skipped.length} could not be restored: ${result.skipped
            .slice(0, 3)
            .map((s) => s.path)
            .join(', ')}`
        : 'Your other workspace is unchanged. Switch between them from the workspace menu.',
      tone: result.skipped.length ? 'error' : 'success',
      duration: 10_000,
    });
  } catch (err) {
    console.error(err);
    toast({
      message: 'The backup could not be restored completely.',
      detail: err instanceof Error ? err.message : undefined,
      tone: 'error',
      duration: 10_000,
    });
  } finally {
    dismissToast(progress);
  }
}

/**
 * Creates the document a link points at but that doesn't exist yet: `[[Name]]` next to
 * the linking document (or at `Folder/Name` when the link has a path), a path link at
 * its path when that folder exists. The link itself is left as written, so it resolves.
 */
export async function createLinkedDocument(
  fromId: EntryId,
  link: { kind: 'wiki' | 'markdown'; target: string },
) {
  const tree = ws().tree;
  let parentId: EntryId | null = tree.get(fromId)?.parentId ?? null;
  let name: string;
  if (link.kind === 'wiki') {
    const parts = link.target.trim().split('/');
    name = parts.pop()!.trim();
    if (parts.length) {
      const folder = tree.findByPath(parts.join('/'));
      parentId = folder?.kind === 'folder' ? folder.id : null;
    }
  } else {
    const path = resolvePath(tree.dirOf(fromId), safeDecodeURI(link.target.split('#')[0]!));
    if (path === null) return;
    const parts = path.split('/');
    name = parts.pop()!;
    const folder = parts.length ? tree.findByPath(parts.join('/')) : undefined;
    if (parts.length && folder?.kind !== 'folder') {
      toast({ message: `The folder "${parts.join('/')}" doesn't exist.`, tone: 'error' });
      return;
    }
    parentId = folder?.id ?? null;
  }
  if (!name) return;
  const file = /\.[a-z0-9]+$/i.test(name) ? name : `${name}.md`;
  return guard('Unable to create the document.', async () => {
    const entry = await ws().createFile(parentId, file, `# ${baseName(file)}\n\n`, {
      uniquify: false,
    });
    if (parentId) appActions.setExpanded(parentId, true);
    editorActions.requestFocus(entry.id, { end: true });
    await openEntry(entry.id);
    return entry;
  });
}

function safeDecodeURI(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
