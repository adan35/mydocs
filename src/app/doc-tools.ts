import type { EntryId, Version } from '@/domain/types';
import { addComment, setComment, type Comment } from '@/domain/comments';
import { splitFrontMatter } from '@/domain/markdown-scan';
import { NAME_ERROR_MESSAGES, baseName, isMarkdownName, validateName } from '@/domain/names';
import { plainInline } from '@/domain/outline';
import { TEMPLATES_FOLDER, openEntry, templatesFolder, trashEntries, wikiLinkTo } from './actions';
import { session, ws } from './app-store';
import { dialogs } from './dialog-store';
import { editDoc, editWithUndo, setDocProperty } from './doc-edits';
import { editorActions, useEditor } from './editor-store';
import { toast, toastError } from './toast-store';

/** Tools for one document: comments, moving text out, saved blocks, comparing, named versions. */

/** A part of a document's source, with the whole text it was picked in. */
export interface Picked {
  from: number;
  to: number;
  text: string;
}

const quote = (p: Picked) => p.text.slice(p.from, p.to);
/** The document still has the picked text in its place (someone may have edited it meanwhile). */
const still = (p: Picked, text: string) =>
  text === p.text || (p.to > p.from && text.slice(p.from, p.to) === quote(p));

const MOVED = 'The document changed in the meantime. Select the text and try again.';

export async function commentOn(id: EntryId, picked: Picked) {
  if (addComment(picked.text, picked.from, picked.to, 'x') === null) {
    toast({ message: "A comment can't go inside code or properties. Select other text." });
    return;
  }
  const words = plainInline(quote(picked).split('\n')[0]!).slice(0, 60);
  const note = await dialogs.prompt({
    title: words ? `Comment on “${words}”` : 'Add a comment',
    label: 'Comment',
    confirmLabel: 'Add comment',
    validate: (v) => (v.trim() ? null : 'Type a comment.'),
  });
  if (!note) return;
  await editWithUndo(
    id,
    'Comment added',
    (text) => (still(picked, text) ? addComment(text, picked.from, picked.to, note) : null),
    undefined,
    MOVED,
  );
}

export async function editComment(id: EntryId, c: Comment) {
  const note = await dialogs.prompt({
    title: 'Edit comment',
    label: 'Comment',
    initial: c.note,
    confirmLabel: 'Save',
    validate: (v) => (v.trim() ? null : 'Type a comment, or resolve it instead.'),
  });
  if (note && note !== c.note)
    await editWithUndo(id, 'Comment changed', (text) => setComment(text, c, note));
}

export const resolveComment = (id: EntryId, c: Comment) =>
  editWithUndo(id, 'Comment resolved', (text) => setComment(text, c, ''));

export const nameValidator = (value: string) => {
  const err = validateName(value);
  return err ? NAME_ERROR_MESSAGES[err] : null;
};

/** A file name from the first words of a text. */
const nameFrom = (text: string) =>
  plainInline(
    text
      .trim()
      .split('\n')[0]!
      .replace(/^\s*(?:#{1,6}|[-*+>]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, ''),
  )
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .trim();

/** Moves the picked text to a new document beside this one and leaves a link in its place. */
export async function moveToNewDocument(id: EntryId, picked: Picked) {
  const entry = ws().get(id);
  const part = quote(picked);
  if (!entry || !part.trim()) return void toast({ message: 'Select the text to move first.' });
  if (picked.from < splitFrontMatter(picked.text).bodyOffset)
    return void toast({ message: "The document's properties can't be moved. Select other text." });
  const name = await dialogs.prompt({
    title: 'Move to a new document',
    label: 'Name',
    initial: nameFrom(part),
    confirmLabel: 'Move',
    validate: nameValidator,
  });
  if (!name) return;
  try {
    // The new document first: until it is saved, the text stays where it is.
    const made = await ws().createFile(
      entry.parentId,
      isMarkdownName(name) ? name : `${name}.md`,
      `${part.trim()}\n`,
    );
    const start = part.length - part.trimStart().length;
    const link =
      part.slice(0, start) + wikiLinkTo(made.id) + part.slice(start + part.trim().length);
    const undo = await editDoc(
      id,
      (text) =>
        still(picked, text) ? text.slice(0, picked.from) + link + text.slice(picked.to) : null,
      'The text is copied to the new document, but this document has changed since, so the text is still here too.',
    );
    if (!undo) return;
    toast({
      message: `Moved to ${baseName(made.name)}`,
      tone: 'success',
      action: {
        label: 'Undo',
        // Not undone (the link has changed since): the new document has the only copy.
        run: () => void undo().then((undone) => (undone ? trashEntries([made.id]) : undefined)),
      },
    });
  } catch (err) {
    toastError('Unable to create the document.', err);
  }
}

/** Saves the picked text in the Templates folder, where the "/" menu offers it. */
export async function saveBlock(picked: Picked) {
  const part = quote(picked).trim();
  if (!part) return void toast({ message: 'Select the text to save first.' });
  const name = await dialogs.prompt({
    title: 'Save as a reusable block',
    label: 'Name',
    initial: nameFrom(part),
    confirmLabel: 'Save',
    validate: nameValidator,
  });
  if (!name) return;
  try {
    const folder = templatesFolder() ?? (await ws().createFolder(null, TEMPLATES_FOLDER));
    const made = await ws().createFile(
      folder.id,
      isMarkdownName(name) ? name : `${name}.md`,
      `${part}\n`,
    );
    toast({
      message: `Saved. Type /${baseName(made.name)} to insert it.`,
      tone: 'success',
      action: { label: 'Open', run: () => void openEntry(made.id) },
    });
  } catch (err) {
    toastError('Unable to save the block.', err);
  }
}

/** Names a saved version, or the document as it is now. Resolves to false when cancelled. */
export async function nameVersion(id: EntryId, version?: Pick<Version, 'id' | 'name'>) {
  const name = await dialogs.prompt({
    title: version?.name ? 'Rename version' : 'Name this version',
    label: version?.name ? 'Name (empty to remove it)' : 'Name',
    initial: version?.name ?? '',
    confirmLabel: 'Save',
    validate: (v) => (v.trim() || version?.name ? null : 'Type a name.'),
  });
  if (name === null || !(await editorActions.saveBeforeAction([id]))) return false;
  try {
    await ws().nameVersion(id, name, version?.id);
    toast({
      message: name ? `Saved as “${name}”. Named versions are always kept.` : 'Name removed.',
      tone: 'success',
    });
    return true;
  } catch (err) {
    toastError('Unable to name the version.', err);
    return false;
  }
}

export async function compareWith(id: EntryId) {
  const other = await dialogs.pickDocument('Compare with', id);
  if (other) await dialogs.compare(id, other);
}

export async function changeIcon(id: EntryId) {
  const current = session().knowledge.propsOf(id)?.icon ?? '';
  const icon = await dialogs.icon(current);
  if (icon !== null && icon !== current)
    await setDocProperty({ id }, 'icon', icon, icon ? `Icon set to ${icon}` : 'Icon removed');
}

/** Opens any document, to come across something forgotten. */
export function openRandom() {
  const { tree } = ws();
  const { knowledge } = session();
  const templates = templatesFolder()?.id;
  const from = knowledge
    .documents()
    .filter(
      (id) =>
        !tree.isTrashed(id) &&
        !knowledge.propsOf(id)?.archived &&
        !(templates && tree.isWithin(id, templates)) &&
        id !== useEditor.getState().activeId,
    );
  const id = from[Math.floor(Math.random() * from.length)];
  if (id) void openEntry(id);
  else toast({ message: 'There is no other document yet.' });
}
