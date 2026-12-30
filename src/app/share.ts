import { create } from 'zustand';
import type { EntryId } from '@/domain/types';
import { extractLinks } from '@/domain/links';
import { fileTypeOf, sanitizeName } from '@/domain/names';
import { OLD_SHARED_FOLDER, SHARED_FOLDER } from '@/domain/projects';
import { ws, useApp } from './app-store';
import { api, ApiError } from './cloud';
import { editorActions } from './editor-store';
import { prefs } from './prefs';
import { navigate, useRouter } from './router';
import { openEntry } from './actions';
import { ATTACHMENTS_FOLDER } from './attachments';
import { toastError } from './toast-store';
import { resolveMarkdownLink } from './workspace';

export type ShareRole = 'owner' | 'edit' | 'view';
export type LinkRole = 'off' | 'view' | 'edit';

/** A local document that is live-shared. Stored on this device, per workspace. */
export interface Binding {
  id: string;
  /** Link secret, when the document was opened from a link. */
  key?: string;
  role: ShareRole;
  /** Who shared it, once it is in that person's folder. */
  owner?: string;
  /** A whole file (Word, Excel, PDF…): people get a copy instead of editing together. */
  file?: boolean;
  /** Pictures shared with the text: the path written in the document → the file here. */
  images?: Record<string, EntryId>;
}

export interface ShareInfo {
  name: string;
  owner: { name: string; email: string };
  role: ShareRole;
  linkRole: LinkRole;
  file: boolean;
  files: Record<string, { size: number; at: number }>;
  /** Owner only. */
  linkKey?: string;
  members?: Record<string, 'view' | 'edit'>;
  teams?: { id: string; name: string; members: string[]; role: 'view' | 'edit' }[];
  /** MyDocs can send the invite emails itself. */
  canEmail?: boolean;
  /** The folder it was shared with, e.g. `Project/Notes`. */
  folder?: string;
}

export interface Invite {
  id: string;
  name: string;
  ownerName: string;
  role: string;
  at: number;
  folder?: string;
}

const storeKey = (wsId: string) => `mydoc:shares:${wsId}`;

export const useShares = create<{ bindings: Record<EntryId, Binding> }>(() => ({ bindings: {} }));

function load() {
  const s = useApp.getState().session;
  useShares.setState({
    bindings: s ? prefs.get<Record<EntryId, Binding>>(storeKey(s.workspace.id), {}) : {},
  });
}
load();
let loadedFor = useApp.getState().session?.workspace.id;
useApp.subscribe((s) => {
  if (s.session?.workspace.id === loadedFor) return;
  loadedFor = s.session?.workspace.id;
  load();
});

export function setBinding(entryId: EntryId, binding: Binding | null) {
  const s = useApp.getState().session;
  if (!s) return;
  const bindings = { ...useShares.getState().bindings };
  if (binding) bindings[entryId] = binding;
  else delete bindings[entryId];
  prefs.set(storeKey(s.workspace.id), bindings);
  useShares.setState({ bindings });
}

/** Changes part of a binding, if the document is still shared. */
export function patchBinding(entryId: EntryId, patch: Partial<Binding>) {
  const b = useShares.getState().bindings[entryId];
  if (b) setBinding(entryId, { ...b, ...patch });
}

/** The link to a shared document. Without `key`, only people invited by email can open it. */
export const shareUrl = (id: string, key?: string) =>
  `${location.origin}${location.pathname}#/s/${encodeURIComponent(id)}${key ? `?k=${encodeURIComponent(key)}` : ''}`;

/** Reads typed or pasted addresses, including "Name <a@b.com>" lists copied from a mail app. */
export function parseEmails(text: string): { emails: string[]; bad: string[] } {
  const emails = new Set<string>();
  const bad: string[] = [];
  for (const part of text.replace(/"[^"]*"/g, ' ').split(/[,;\n]/)) {
    const found = part.match(/[^\s<>]+@[^\s<>@]+\.[^\s<>@]+/g);
    if (found) for (const e of found) emails.add(e.toLowerCase());
    else if (part.trim()) bad.push(part.trim());
  }
  return { emails: [...emails], bad };
}

/** The invite as a message the user checks and sends: in Gmail, or in the phone's mail app. */
export function composeUrl(o: {
  to: string[];
  /** What was shared, and where it opens. */
  name: string;
  url: string;
  /** The signed-in account, so Gmail opens the right mailbox. */
  from: string;
  phone: boolean;
}) {
  const to = encodeURIComponent(o.to.join(','));
  const subject = encodeURIComponent(`I shared "${o.name}" with you`);
  const text = `body=${encodeURIComponent(
    `Hi,\n\nI shared "${o.name}" with you on MyDocs.\n\nOpen it here:\n${o.url}\n\nPlease sign in with the Google account that got this email.\n`,
  )}`;
  // Several people go in Bcc: collaborators are never shown each other's addresses.
  const many = o.to.length > 1 ? `bcc=${to}&` : '';
  const one = many ? '' : to;
  return o.phone
    ? `mailto:${one}?${many}subject=${subject}&${text}`
    : `https://mail.google.com/mail/?authuser=${encodeURIComponent(o.from)}&view=cm&fs=1&to=${one}&${many}su=${subject}&${text}`;
}

export const fetchInfo = (b: Binding) =>
  api<ShareInfo>(`/api/shares/${encodeURIComponent(b.id)}`, { key: b.key });

/** Starts sharing a document with the text it has right now. */
export async function startSharing(entryId: EntryId): Promise<Binding> {
  const entry = ws().get(entryId);
  if (!entry) throw new ApiError('This document no longer exists.', 404);
  if (!ws().isEditable(entry)) return shareFile(entryId, entry.name);
  const text = editorActions.textOf(entryId) ?? (await ws().readText(entryId));
  const { id } = await api<{ id: string; linkKey: string }>('/api/shares', {
    body: { name: entry.name, text },
  });
  const binding: Binding = { id, role: 'owner' };
  setBinding(entryId, binding);
  await uploadImages(entryId, imageTargets(text));
  return binding;
}

const MAX_SHARED_FILE = 10 * 1024 * 1024;
const filePath = (id: string, name: string) =>
  `/api/shares/${encodeURIComponent(id)}/file?name=${encodeURIComponent(name)}`;
/** The name a whole shared file is kept under. */
const WHOLE = 'file';

async function sharedBlob(entryId: EntryId): Promise<Blob> {
  const blob = await ws().readBlob(entryId);
  if (!blob) throw new ApiError('This file no longer exists.', 404);
  if (blob.size > MAX_SHARED_FILE) throw new ApiError('Shared files can be at most 10 MB.', 413);
  return blob;
}

async function shareFile(entryId: EntryId, name: string): Promise<Binding> {
  const body = await sharedBlob(entryId);
  const { id } = await api<{ id: string }>('/api/shares', { body: { name, text: '', file: true } });
  try {
    await api(filePath(id, WHOLE), { method: 'PUT', body });
  } catch (e) {
    await api(`/api/shares/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    throw e;
  }
  const binding: Binding = { id, role: 'owner', file: true };
  setBinding(entryId, binding);
  return binding;
}

/** Replaces the online copy of a shared file with the one on this device. */
export async function sendLatest(entryId: EntryId) {
  const b = useShares.getState().bindings[entryId];
  if (b) await api(filePath(b.id, WHOLE), { method: 'PUT', body: await sharedBlob(entryId) });
}

/** Gets the owner's current file as a new one beside this copy, so nothing here is overwritten. */
export async function getLatest(entryId: EntryId) {
  const b = useShares.getState().bindings[entryId];
  const old = ws().get(entryId);
  if (!b || !old) return;
  const info = await fetchInfo(b);
  const blob = await api<Blob>(filePath(b.id, WHOLE), { key: b.key, blob: true });
  const entry = await ws().createFile(old.parentId, info.name, blob);
  setBinding(entryId, null);
  setBinding(entry.id, b);
  await openEntry(entry.id);
}

/** Paths of the workspace pictures a text shows, as written. */
export function imageTargets(text: string): string[] {
  const targets = extractLinks(text)
    .filter((l) => (l.kind === 'image' || l.embed) && fileTypeOf(l.target) === 'image')
    .map((l) => l.target);
  return [...new Set(targets)];
}

/** The picture a shared document's path means here; other paths resolve the usual way. */
export function sharedImage(docId: EntryId, target: string) {
  const images = useShares.getState().bindings[docId]?.images;
  const id = images && Object.hasOwn(images, target) ? images[target] : undefined;
  return id ? ws().get(id) : undefined;
}

/**
 * Uploads pictures a shared document shows. While others can edit it, pass `only` with the
 * pictures attached here: a path someone else typed could name one of this user's private ones.
 */
export async function uploadImages(
  entryId: EntryId,
  targets: string[],
  only?: Set<EntryId>,
): Promise<boolean> {
  const { tree } = ws();
  const failed: string[] = [];
  let reason: unknown;
  let sent = false;
  for (const target of targets) {
    const b = useShares.getState().bindings[entryId];
    if (!b) return sent;
    if (sharedImage(entryId, target)) continue;
    const entry = resolveMarkdownLink(tree, tree.dirOf(entryId), target);
    if (!entry || fileTypeOf(entry.name) !== 'image' || (only && !only.has(entry.id))) continue;
    try {
      const body = await sharedBlob(entry.id);
      await api(filePath(b.id, target), { method: 'PUT', body, key: b.key });
      const images = useShares.getState().bindings[entryId]?.images;
      patchBinding(entryId, { images: { ...images, [target]: entry.id } });
      sent = true;
    } catch (e) {
      failed.push(entry.name);
      reason = e;
    }
  }
  if (failed.length) toastError(`Others can't see these pictures: ${failed.join(', ')}.`, reason);
  return sent;
}

/** Saves pictures other people put in a shared document into the assets folder beside it. */
export async function downloadImages(entryId: EntryId) {
  const b = useShares.getState().bindings[entryId];
  if (!b) return;
  const { files } = await fetchInfo(b);
  for (const target of Object.keys(files)) {
    if (fileTypeOf(target) !== 'image' || sharedImage(entryId, target)) continue;
    const blob = await api<Blob>(filePath(b.id, target), { key: b.key, blob: true });
    const doc = ws().get(entryId);
    if (!doc) return;
    const folder = await ws().ensureFolder(doc.parentId, ATTACHMENTS_FOLDER);
    const name = sanitizeName(target.slice(target.lastIndexOf('/') + 1), 'image');
    const entry = await ws().createFile(folder.id, name, blob);
    const images = useShares.getState().bindings[entryId]?.images;
    patchBinding(entryId, { images: { ...images, [target]: entry.id } });
  }
}

export const updateSharing = (
  id: string,
  patch: {
    linkRole?: LinkRole;
    rotateKey?: boolean;
    addMember?: { email: string; role: 'view' | 'edit' };
    addMembers?: { emails: string[]; role: 'view' | 'edit' };
    removeMember?: string;
    addTeam?: { id: string; role: 'view' | 'edit' };
    removeTeam?: string;
    folder?: string;
  },
) => api<ShareInfo>(`/api/shares/${encodeURIComponent(id)}/settings`, { body: patch });

/** The most people one invite email can go to; the server enforces it (worker/src/email.ts). */
export const MAX_EMAILS = 20;

/** Emails people who already have access. With `folder`, the link opens their Shared page. */
export const emailInvites = (id: string, to: string[], folder?: string) =>
  api(`/api/shares/${encodeURIComponent(id)}/email`, { body: { to, folder } });

/** Ends sharing for everyone. The document stays on this device as a normal one. */
export async function stopSharing(entryId: EntryId) {
  const b = useShares.getState().bindings[entryId];
  if (!b) return;
  await api(`/api/shares/${encodeURIComponent(b.id)}`, { method: 'DELETE' });
  setBinding(entryId, null);
}

/** Stops syncing this copy; it stays here as a normal document. */
export const leaveShare = (entryId: EntryId) => setBinding(entryId, null);

export const listInvites = () => api<Invite[]>('/api/shares');

/** Someone else wrote this path, so each part is cleaned and the depth is limited. */
const partsOf = (info: ShareInfo) =>
  (info.folder ?? '')
    .split('/')
    .filter(Boolean)
    .slice(0, 20)
    .map((part) => sanitizeName(part, 'Folder'));

/** The folder for what this person shared, and the folders in it that they put the document in. */
async function folderOf(info: ShareInfo) {
  let folder = await ws().ensureFolder(null, SHARED_FOLDER);
  folder = await ws().ensureFolder(folder.id, sanitizeName(info.owner.name, 'Someone'));
  for (const part of partsOf(info)) folder = await ws().ensureFolder(folder.id, part);
  return folder;
}

const rootFolder = (name: string) =>
  ws()
    .tree.childrenOf(null)
    .find((e) => e.kind === 'folder' && e.name.toLowerCase() === name.toLowerCase());

/** Documents that arrived before each person had a folder, and are still where they arrived. */
function unsorted() {
  const { tree } = ws();
  return Object.entries(useShares.getState().bindings).filter(
    ([id, b]) =>
      b.role !== 'owner' &&
      !b.owner &&
      tree.get(id) &&
      !tree.isTrashed(id) &&
      [SHARED_FOLDER, OLD_SHARED_FOLDER].includes(tree.pathOf(id).split('/')[0]!),
  );
}

export const needsSorting = () =>
  !!useApp.getState().session && (!!rootFolder(OLD_SHARED_FOLDER) || unsorted().length > 0);

/**
 * Moves them into those folders. Call it only while no document is live: a move also updates
 * links in the text, and a live document would send that change to everyone.
 */
export async function sortShared() {
  const infos = await Promise.all(
    unsorted().map(async ([id, b]) => ({
      id,
      // Live editing waits for this, so not for long.
      info: await Promise.race([
        fetchInfo(b).catch(() => null),
        new Promise<null>((resolve) => setTimeout(resolve, 5000, null)),
      ]),
    })),
  );
  const old = rootFolder(OLD_SHARED_FOLDER);
  if (old && !rootFolder(SHARED_FOLDER)) await ws().rename(old.id, SHARED_FOLDER);
  for (const { id, info } of infos) {
    if (!info || !ws().get(id)) continue;
    let from = ws().tree.parentOf(id);
    patchBinding(id, { owner: info.owner.name });
    // One the user has put somewhere else stays there.
    if (ws().tree.dirOf(id).split('/').slice(1).join('/') !== partsOf(info).join('/')) continue;
    await ws().move([id], (await folderOf(info)).id);
    // Folders it was the last one in.
    while (from && !ws().tree.childrenOf(from.id).length) {
      const up = ws().tree.parentOf(from.id);
      await ws().trash([from.id]);
      from = up;
    }
  }
}

/** Shows it in place of the link's page, so Back doesn't return there and open it again. */
async function show(entryId: EntryId) {
  if (useRouter.getState().route.name === 'share')
    navigate({ name: 'doc', id: entryId }, { replace: true });
  await openEntry(entryId);
  return entryId;
}

const opening = new Map<string, Promise<EntryId>>();

/**
 * Opens a shared document: the copy already here, or a new one in the "Shared" folder.
 * The text arrives once the live connection syncs.
 */
export function openShared(id: string, key?: string): Promise<EntryId> {
  // Asked twice at once, it must not make two copies.
  const run = opening.get(id) ?? openOnce(id, key).finally(() => opening.delete(id));
  opening.set(id, run);
  return run;
}

async function openOnce(id: string, key?: string): Promise<EntryId> {
  const copies = Object.entries(useShares.getState().bindings).filter(([, b]) => b.id === id);
  const existing = copies.find(([entryId]) => ws().get(entryId));
  // Copies the user deleted must not keep a connection or block opening a fresh one.
  for (const [entryId] of copies)
    if (entryId !== existing?.[0] && !ws().get(entryId)) setBinding(entryId, null);
  if (existing) return show(existing[0]);
  const info = await fetchInfo({ id, key, role: 'view' });
  const content = info.file ? await api<Blob>(filePath(id, WHOLE), { key, blob: true }) : '';
  const entry = await ws().createFile((await folderOf(info)).id, info.name, content);
  setBinding(entry.id, {
    id,
    key,
    role: info.role,
    owner: info.owner.name,
    ...(info.file ? { file: true } : {}),
  });
  return show(entry.id);
}

export interface SharedHistory {
  authors: { name: string; email?: string }[];
  sessions: {
    a: number;
    start: number;
    end: number;
    edits: number;
    lines: { type: 'add' | 'del'; text: string }[];
    truncated: boolean;
  }[];
  older: number;
  blame: { a: number; t: number; text: string }[];
  blameTruncated: boolean;
}

/** Who changed what in a shared document, from the server's record of every edit. */
export const fetchHistory = (b: Binding) =>
  api<SharedHistory>(`/api/shares/${encodeURIComponent(b.id)}/history`, { key: b.key });
