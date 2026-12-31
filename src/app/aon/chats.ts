import { create } from 'zustand';
import { createId } from '@/domain/ids';
import type { EntryId } from '@/domain/types';
import { session, useApp, ws } from '../app-store';
import { sameProject } from '../projects';
import { navigate, useRouter } from '../router';
import { toast } from '../toast-store';
import { canWrite } from '../workspace';
import { aonEnabled } from './enabled';
import type { Attachment } from './files';
import type { Job } from './jobs';

/** Text the user selected in a document, to ask about. */
export interface Quote {
  path: string;
  text: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** The selected text a question is about. */
  quote?: Quote;
  /** Files that came with a question. */
  files?: Attachment[];
  /** Tools AON used, shown as small steps under the answer. */
  steps: string[];
  /** Documents the answer drew on. */
  sources: { id: EntryId; path: string }[];
  /** Notes this answer created, so they can be undone. */
  created: EntryId[];
  /** What AON prepared for the user to confirm. */
  jobs?: Job[];
  error?: boolean;
}

/** One conversation. It belongs to a file or a folder, or to the whole workspace (null). */
export interface Chat {
  id: string;
  scope: EntryId | null;
  /** When the last question was asked. */
  at: number;
  messages: ChatMessage[];
}

interface ChatState {
  open: boolean;
  /** The chat covers the whole window. */
  full: boolean;
  busy: boolean;
  chats: Chat[];
  /** The chat on screen; null before the first question of a new one. */
  current: string | null;
  /** The chat the last question went to, which may not be the one on screen. */
  asked: string | null;
  /** Selected text that goes along with the next question. */
  quote: Quote | null;
  /** Files that go along with the next question. */
  files: Attachment[];
  /** How many picks of files are still being read. */
  reading: number;
  setOpen(open: boolean): void;
}

export const useAon = create<ChatState>((set) => ({
  open: false,
  full: false,
  busy: false,
  chats: [],
  current: null,
  asked: null,
  quote: null,
  files: [],
  reading: 0,
  setOpen(open) {
    if (open && aonEnabled()) set({ open: true });
    else {
      set({ open: false, full: false, quote: null });
      showLatest();
    }
  },
}));

const NONE: ChatMessage[] = [];
/** The messages of a chat; for `useAon`, which needs the same empty list each time. */
export const messagesOf = (s: ChatState, id: string | null) =>
  s.chats.find((c) => c.id === id)?.messages ?? NONE;

const PREFIX = 'chat:';

/** The file or folder on screen, which the chat is about. */
export function scopeNow(): EntryId | null {
  const { route } = useRouter.getState();
  return route.name === 'doc' || route.name === 'folder' ? route.id : null;
}

/** The project a file or folder is part of: the nearest folder that is one. */
export function projectOf(id: EntryId | null): string | undefined {
  const s = useApp.getState().session;
  if (!s || !id) return undefined;
  const { tree } = s.workspace;
  const projects = s.knowledge.projects(tree);
  const self = tree.get(id);
  return [...tree.ancestors(id), ...(self ? [self] : [])].findLast((e) => projects.has(e.id))?.name;
}

/** Whether two chats belong to the same thing. A project has one folder in each sprint. */
function sameScope(a: EntryId | null, b: EntryId | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const projects = session().knowledge.projects(ws().tree);
  return projects.has(a) && projects.has(b) && sameProject(ws().get(a)?.name, ws().get(b)?.name);
}

export const chatsIn = (chats: Chat[], scope: EntryId | null) =>
  chats.filter((c) => sameScope(c.scope, scope)).sort((a, b) => b.at - a.at);

const showLatest = () =>
  useAon.setState((s) => ({ current: chatsIn(s.chats, scopeNow())[0]?.id ?? null }));

// Each file and folder has its own chat: going to another one shows that one's latest. Pages
// that belong to no file, such as Notes, leave an open chat alone, so it can be read there.
let scope = scopeNow();
useRouter.subscribe(() => {
  if (scope === scopeNow()) return;
  scope = scopeNow();
  if (scope || !useAon.getState().open) showLatest();
});

let loading: Promise<void> | null = null;
useApp.subscribe((s, before) => {
  if (s.session === before.session) return;
  loading = null;
  useAon.setState({ chats: [], current: null, asked: null, quote: null, files: [] });
  if (s.session && useAon.getState().open) void loadChats();
});

/**
 * Reads this workspace's chats, once.
 * shortcut: all of them at once, keep an index when people have thousands.
 */
export function loadChats(): Promise<void> {
  loading ??= (async () => {
    const { store } = ws();
    try {
      const saved = [...(await store.listMeta<Chat>(PREFIX)).values()];
      if (useApp.getState().session?.workspace.store !== store) return;
      // Closed in the middle of an answer.
      for (const m of saved.flatMap((c) => c.messages))
        if (m.role === 'assistant') {
          m.text ||= 'Stopped.';
          for (const j of m.jobs ?? []) if (j.state === 'running') j.state = 'stopped';
        }
      useAon.setState({ chats: saved });
      showLatest();
    } catch (err) {
      console.warn('Earlier chats could not be loaded.', err);
    }
  })();
  return loading;
}

export function saveChat(id: string) {
  const chat = useAon.getState().chats.find((c) => c.id === id);
  if (!chat || !canWrite()) return;
  // Pictures are large, so only their names are kept.
  const messages = chat.messages.map((m) => ({
    ...m,
    files: m.files?.map(({ name, text }) => ({ name, text })),
  }));
  ws()
    .store.setMeta(PREFIX + id, { ...chat, messages })
    .catch((err) => console.warn('The chat could not be saved.', err));
}

/** The chat on screen, or a new one for this page. */
export function currentChat(): Chat {
  const s = useAon.getState();
  const found = s.chats.find((c) => c.id === s.current);
  if (found) return found;
  const chat: Chat = { id: createId(), scope: scopeNow(), at: Date.now(), messages: [] };
  useAon.setState({ chats: [...s.chats, chat], current: chat.id });
  return chat;
}

export const newChat = () => useAon.setState({ current: null, quote: null, files: [] });

/** Shows a chat, with the file or folder it is about when that still exists. */
export function showChat(id: string) {
  const chat = useAon.getState().chats.find((c) => c.id === id);
  if (!chat) return;
  const about = chat.scope && ws().get(chat.scope);
  if (about && about.id !== scopeNow() && !ws().tree.isTrashed(about.id))
    navigate({ name: about.kind === 'folder' ? 'folder' : 'doc', id: about.id });
  useAon.setState({ current: id });
}

export function deleteChat(id: string) {
  const chat = useAon.getState().chats.find((c) => c.id === id);
  if (!chat) return;
  const { store } = ws();
  useAon.setState((s) => ({ chats: s.chats.filter((c) => c.id !== id) }));
  showLatest();
  store.deleteMeta([PREFIX + id]).catch((err) => console.warn('Unable to delete the chat.', err));
  toast({
    message: 'Chat deleted',
    action: {
      label: 'Undo',
      run: () => {
        if (useApp.getState().session?.workspace.store !== store) return;
        useAon.setState((s) => ({ chats: [...s.chats, chat] }));
        saveChat(id);
        showChat(id);
      },
    },
  });
}

/** What a chat is about, in words. */
export function scopeName(id: EntryId | null): string {
  if (!id) return 'Whole workspace';
  return ws().get(id)?.name ?? 'Deleted file';
}
