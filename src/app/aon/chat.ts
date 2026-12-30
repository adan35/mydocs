import { createId } from '@/domain/ids';
import { toast, toastError } from '../toast-store';
import type { EntryId } from '@/domain/types';
import { aiSource, complete, AiError, type AiRequest } from '../ai';
import * as A from '../actions';
import { session, useApp, ws } from '../app-store';
import { useRouter } from '../router';
import { editorActions, useEditor } from '../editor-store';
import {
  currentChat,
  loadChats,
  messagesOf,
  saveChat,
  useAon,
  type ChatMessage,
  type Quote,
} from './chats';
import { ensureAonFile, instructionsFor } from './memory';
import { fileBudget, filesForModel, type Attachment } from './files';
import { aonPage } from './page';
import { chatSystem, inTag, mightBeToolCall, parseToolCall, withQuote } from './protocol';
import { jobIsVisible, MAX_JOBS, runJob, type Job } from './jobs';
import { aonCanSee, newTurn, runTool } from './tools';
import type { Undo } from '../projects';

export { useAon, type ChatMessage, type Quote } from './chats';

let controller: AbortController | null = null;
const MAX_STEPS = 6;
/** Characters of earlier conversation sent along with a question. */
const HISTORY_CHARS = 12_000;

const patch = (id: string, fn: (m: ChatMessage) => Partial<ChatMessage>) =>
  useAon.setState((s) => ({
    chats: s.chats.map((c) =>
      c.messages.some((m) => m.id === id)
        ? { ...c, messages: c.messages.map((m) => (m.id === id ? { ...m, ...fn(m) } : m)) }
        : c,
    ),
  }));

export function stopAon() {
  controller?.abort();
}
useApp.subscribe((s, before) => s.session !== before.session && stopAon());

/** Sends one question and lets AON use its tools until it has an answer. */
export async function askAon(question: string) {
  if (useAon.getState().busy || !question.trim()) return;
  // Taken now: what is on screen may change while the earlier chats load.
  const { quote, files } = useAon.getState();
  const { store } = ws();
  useAon.setState({ busy: true, quote: null, files: [] });
  try {
    await loadChats();
    if (useApp.getState().session?.workspace.store === store) await answer(question, quote, files);
  } finally {
    useAon.setState({ busy: false });
  }
}

async function answer(question: string, quote: Quote | null, attached: Attachment[]) {
  const chat = currentChat();
  const tree = ws().tree;
  const about = chat.scope && tree.get(chat.scope);
  // A folder is private when AON may not see what is in it.
  const visible =
    about &&
    aonCanSee(about.id) &&
    (about.kind === 'file' || tree.childrenOf(about.id).every((e) => aonCanSee(e.id)));
  // What came from a file that is private by now is not sent again.
  const history = chat.messages
    .filter((m) => !m.error && m.text && (!m.quote || !chat.scope || visible))
    .filter((m) => m.sources.every((s) => aonCanSee(s.id)) && (m.jobs ?? []).every(jobIsVisible))
    .map((m) => ({ role: m.role, content: withQuote(m.text, m.quote) + jobNotes(m.jobs) }));
  let kept = 0;
  const past = history
    .reverse()
    .filter((m) => (kept += m.content.length) < HISTORY_CHARS)
    .reverse();
  const mine: ChatMessage = {
    id: createId(),
    role: 'user',
    text: question.trim(),
    quote: quote ?? undefined,
    files: attached,
    steps: [],
    sources: [],
    created: [],
  };
  const reply: ChatMessage = {
    id: createId(),
    role: 'assistant',
    text: '',
    steps: [],
    sources: [],
    created: [],
  };
  // Files stay part of the conversation, so a follow-up question can still be about them.
  // Not a picture the model refused or now can't take: it would fail every later question too.
  const pictures = aiSource() !== 'default-key';
  const earlier = chat.messages.flatMap((m, i) =>
    (m.files ?? []).filter((f) => !f.image || (pictures && !chat.messages[i + 1]?.error)),
  );
  const files = filesForModel([...earlier, ...attached], fileBudget());
  useAon.setState((s) => ({
    asked: chat.id,
    chats: s.chats.map((c) =>
      c.id === chat.id ? { ...c, at: Date.now(), messages: [...c.messages, mine, reply] } : c,
    ),
  }));
  // Saved before the answer too, so that closing the app never loses the question.
  saveChat(chat.id);
  controller = new AbortController();
  const { signal } = controller;

  // The document last open says nothing about a question asked on the Board.
  const route = useRouter.getState().route;
  const activeId = route.name === 'doc' ? useEditor.getState().activeId : null;
  const system = chatSystem({
    now: new Date(),
    instructions: instructionsFor(tree, ws().allTexts(), activeId ?? undefined),
    page: aonPage(route)?.where,
    about: visible ? `the ${about.kind} ${tree.pathOf(about.id)}` : undefined,
    current:
      activeId && tree.get(activeId) && aonCanSee(activeId) ? tree.pathOf(activeId) : undefined,
  });
  const messages: AiRequest['messages'] = [
    ...past,
    {
      role: 'user',
      content: files.text + withQuote(mine.text, mine.quote),
      images: files.images,
    },
  ];
  const turn = newTurn(
    !!quote || !!files.text || !!files.images.length || chat.messages.some((m) => m.quote),
  );
  try {
    await session().ready;
    for (let step = 0; step < MAX_STEPS; step++) {
      let acc = '';
      const { text } = await complete(
        { system, messages, maxTokens: 3000 },
        {
          signal,
          onText(chunk) {
            acc += chunk;
            if (!mightBeToolCall(acc)) patch(reply.id, () => ({ text: acc }));
          },
        },
      );
      const call = parseToolCall(text);
      if (!call) {
        patch(reply.id, () => ({ text: text.trim() || 'I have nothing to add.' }));
        return;
      }
      patch(reply.id, (m) => ({ text: '', steps: [...m.steps, describe(call.tool, call.args)] }));
      const out = await runTool(call, turn);
      patch(reply.id, (m) => ({
        sources: [
          ...m.sources,
          ...(out.read ?? []).filter((r) => !m.sources.some((s) => s.id === r.id)),
        ],
        created: [...m.created, ...(out.created ?? [])],
        jobs: addJobs(m.jobs, out.jobs),
      }));
      messages.push(
        { role: 'assistant', content: text.trim() },
        {
          role: 'user',
          content: inTag('tool_result', { name: call.tool }, out.result),
        },
      );
    }
    patch(reply.id, () => ({
      text: 'That took too many steps. Try a more specific question.',
      error: true,
    }));
  } catch (e) {
    if (signal.aborted) patch(reply.id, (m) => ({ text: m.text || 'Stopped.' }));
    else
      patch(reply.id, () => ({
        text: e instanceof AiError || e instanceof Error ? e.message : 'Something went wrong.',
        error: true,
      }));
  } finally {
    saveChat(chat.id);
  }
}

/** A job asked for twice shows once. */
function addJobs(have: Job[] = [], more: Job[] = []): Job[] {
  const seen = new Set(have.map((j) => JSON.stringify(j.work)));
  return [...have, ...more.filter((j) => !seen.has(JSON.stringify(j.work)))].slice(0, MAX_JOBS);
}

/** What became of the card, so that a later question can be about it. */
const jobNotes = (jobs: Job[] = []) =>
  jobs.map((j) => `\n(card: ${j.title}: ${j.state ?? 'not confirmed yet'})`).join('');

/** How to put back what a card did, for as long as the app is open. */
const undos = new Map<string, { job: string; undo: Undo }[]>();
export const canUndoJobs = (messageId: string) => undos.has(messageId);
const working = new Set<string>();

function setJobs(messageId: string, change: (j: Job) => Job['state']) {
  patch(messageId, (m) => ({ jobs: m.jobs?.map((j) => ({ ...j, state: change(j) })) }));
  const chat = useAon.getState().chats.find((c) => c.messages.some((m) => m.id === messageId));
  if (chat) saveChat(chat.id);
}

const messageOf = (id: string) =>
  useAon
    .getState()
    .chats.flatMap((c) => c.messages)
    .find((m) => m.id === id);

/** Does the jobs the user left ticked on a card, one after the other; the rest is skipped. */
export async function confirmJobs(messageId: string, chosen: ReadonlySet<string>) {
  if (working.has(messageId)) return;
  working.add(messageId);
  try {
    const waiting = (messageOf(messageId)?.jobs ?? []).filter((j) => !j.state);
    setJobs(messageId, (j) => j.state ?? (chosen.has(j.id) ? undefined : 'skipped'));
    const { store } = ws();
    for (const job of waiting.filter((j) => chosen.has(j.id))) {
      if (useApp.getState().session?.workspace.store !== store) return;
      // Saved before it starts, so that closing the app halfway never offers it twice.
      setJobs(messageId, (j) => (j.id === job.id ? 'running' : j.state));
      let undo: Undo | null = null;
      try {
        undo = await runJob(job);
      } catch (err) {
        toastError(`Not done: ${job.title}`, err);
      }
      if (undo) undos.set(messageId, [{ job: job.id, undo }, ...(undos.get(messageId) ?? [])]);
      setJobs(messageId, (j) => (j.id === job.id ? (undo ? 'done' : 'failed') : j.state));
    }
  } finally {
    working.delete(messageId);
  }
}

/** Puts back what a card did, the last job first. */
export async function undoJobs(messageId: string) {
  const list = undos.get(messageId);
  if (!list || working.has(messageId)) return;
  undos.delete(messageId);
  for (const { job, undo } of list) {
    const back = await undo().catch(() => false);
    if (back) setJobs(messageId, (j) => (j.id === job ? 'undone' : j.state));
    else undos.set(messageId, [...(undos.get(messageId) ?? []), { job, undo }]);
  }
}
useApp.subscribe((s, before) => s.session !== before.session && undos.clear());

/** Asks a question again whose answer failed, with what came along with it. */
export function askAgain(answerId: string) {
  const messages = messagesOf(useAon.getState(), useAon.getState().current);
  const q = messages[messages.findIndex((m) => m.id === answerId) - 1];
  if (!q || useAon.getState().busy) return;
  useAon.setState({ quote: q.quote ?? null, files: q.files ?? [] });
  void askAon(q.text);
}

function describe(tool: string, args: Record<string, unknown>): string {
  const arg = String(args.query ?? args.path ?? args.title ?? args.folder ?? '').slice(0, 60);
  const verb: Record<string, string> = {
    search: 'Searched for',
    read: 'Read',
    recent: 'Looked at recent documents',
    tags: 'Looked at tags',
    reminders: 'Checked reminders',
    tasks: 'Looked at open tasks',
    today: 'Looked at what is due',
    sprints: 'Looked at sprints and projects',
    files: 'Looked at your files',
    propose: 'Prepared changes for you to confirm',
    orphans: 'Looked for unlinked documents',
    create_note: 'Created note',
  };
  return `${verb[tool] ?? tool}${arg ? ` “${arg}”` : ''}`;
}

export const toggleAon = () => useAon.getState().setOpen(!useAon.getState().open);
/** Opens the chat over the whole window, or puts it back beside the page. */
export function toggleAonFull() {
  const { open, full, setOpen } = useAon.getState();
  if (!open) setOpen(true);
  useAon.setState({ full: useAon.getState().open && !(open && full) });
}

/** Moves the notes an answer created to the Trash. */
export async function undoCreated(messageId: string) {
  const chat = useAon.getState().chats.find((c) => c.messages.some((m) => m.id === messageId));
  const m = chat?.messages.find((x) => x.id === messageId);
  if (!chat || !m?.created.length) return;
  await A.trashEntries(m.created);
  patch(messageId, (x) => ({ created: [], steps: [...x.steps, 'Moved the note to Trash'] }));
  saveChat(chat.id);
}

/** Opens the workspace's AON.md, creating it from a starter first. */
export async function openAonFile() {
  await A.openEntry(await ensureAonFile());
}

/** After minutes are accepted: offer to turn the dated action items into reminder notes. */
export function offerReminders(docId: EntryId) {
  toast({
    message: 'Minutes added.',
    action: {
      label: 'Add reminders for action items',
      run: () =>
        void (async () => {
          await editorActions.flush(docId);
          const path = ws().tree.pathOf(docId);
          useAon.getState().setOpen(true);
          void askAon(
            `Read "${path}" and create a reminder note for each action item that has a due date. Then list the action items that have no date, so I can decide.`,
          );
        })(),
    },
  });
}
