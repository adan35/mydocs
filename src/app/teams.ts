import { create } from 'zustand';
import type { Entry, EntryId } from '@/domain/types';
import type { Tree } from '@/domain/tree';
import { ws } from './app-store';
import { ATTACHMENTS_FOLDER } from './attachments';
import { api, useAccount } from './cloud';
import { startSharing, stopSharing, updateSharing, useShares } from './share';

/** People the user shares with as one. Kept by the sharing service, so it is the same on every device. */
export interface Team {
  id: string;
  name: string;
  members: string[];
  /** How many documents are shared with it. */
  documents: number;
}

export const useTeams = create<{ teams: Team[] | null }>(() => ({ teams: null }));
useAccount.subscribe((a, b) => {
  if (a.user?.email !== b.user?.email) useTeams.setState({ teams: null });
});

export async function loadTeams() {
  useTeams.setState({ teams: await api<Team[]>('/api/teams') });
}

/** Changes who is in a team everywhere it is used. Loads the list again even after an error. */
export const saveTeam = (t: { id: string; name: string; members: string[]; isNew: boolean }) =>
  api<Team>('/api/teams', { body: t }).finally(() => loadTeams().catch(() => {}));

export const deleteTeam = (id: string) =>
  api(`/api/teams/${encodeURIComponent(id)}`, { method: 'DELETE' }).finally(() =>
    loadTeams().catch(() => {}),
  );

export interface ShareItem {
  entry: Entry;
  /** Where it was in the shared folder, starting with that folder's own name. */
  folder?: string;
}

/**
 * The files a selection of files and folders stands for. Attachment folders are left out:
 * the pictures a document shows are sent with it.
 */
export function filesToShare(tree: Tree, ids: EntryId[]): ShareItem[] {
  const items: ShareItem[] = [];
  const walk = (entry: Entry, folder?: string) => {
    if (entry.kind === 'file') return void items.push({ entry, folder });
    if (folder && entry.name === ATTACHMENTS_FOLDER) return;
    const path = folder ? `${folder}/${entry.name}` : entry.name;
    for (const child of tree.childrenOf(entry.id)) walk(child, path);
  };
  for (const id of ids) {
    const entry = tree.get(id);
    if (entry && !tree.isTrashed(id)) walk(entry);
  }
  return items;
}

/** Runs `fn` for each item in turn; one that fails doesn't stop the rest. */
async function each(
  items: ShareItem[],
  fn: (item: ShareItem) => Promise<unknown>,
  onDone: (n: number) => void,
  signal: AbortSignal,
) {
  const failed: { item: ShareItem; reason: string }[] = [];
  for (const [n, item] of items.entries()) {
    if (signal.aborted) break;
    try {
      await fn(item);
    } catch (e) {
      failed.push({ item, reason: e instanceof Error ? e.message : 'Something went wrong.' });
    }
    onDone(n + 1);
  }
  return failed;
}

/** Shares every item with a team, or with people by email. Safe to run again: what is already shared is only updated. */
export const shareAll = (
  items: ShareItem[],
  who: { team: string } | { emails: string[] },
  role: 'view' | 'edit',
  onDone: (n: number) => void,
  signal: AbortSignal,
) =>
  each(
    items,
    async ({ entry, folder }) => {
      const existing = useShares.getState().bindings[entry.id];
      const b = existing ?? (await startSharing(entry.id));
      // Whole files are copies: nobody but the owner changes them.
      const as = b.file ? 'view' : role;
      try {
        await updateSharing(b.id, {
          folder,
          ...('team' in who
            ? { addTeam: { id: who.team, role: as } }
            : { addMembers: { emails: who.emails, role: as } }),
        });
      } catch (e) {
        // Nobody can open it, so don't leave a copy online.
        if (!existing) await stopSharing(entry.id).catch(() => {});
        throw e;
      }
    },
    onDone,
    signal,
  );

export const stopSharingAll = (
  items: ShareItem[],
  onDone: (n: number) => void,
  signal: AbortSignal,
) => each(items, ({ entry }) => stopSharing(entry.id), onDone, signal);

/** Files that can't be edited together are uploaded whole and count towards the 100 MB. */
export const uploadBytes = (items: ShareItem[]) =>
  items.reduce((sum, { entry }) => sum + (ws().isEditable(entry) ? 0 : entry.size), 0);
