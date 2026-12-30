import { createId } from '@/domain/ids';
import { toast } from '../toast-store';
import type { EntryId } from '@/domain/types';
import { aiSource, complete, AiError, type AiRequest } from '../ai';
import * as A from '../actions';
import { session, useApp, ws } from '../app-store';
import { useRouter } from '../router';
import { editorActions, useEditor } from '../editor-store';
import { currentChat, loadChats, saveChat, useAon, type ChatMessage, type Quote } from './chats';
import { AON_FILE, STARTER, instructionsFor } from './memory';
import { fileBudget, filesForModel, type Attachment } from './files';
import { aonPage } from './page';
import { chatSystem, mightBeToolCall, parseToolCall, withQuote } from './protocol';
import { aonCanSee, runTool } from './tools';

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
    .filter((m) => m.sources.every((s) => aonCanSee(s.id)))
    .map((m) => ({ role: m.role, content: withQuote(m.text, m.quote) }));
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
  try {
    await session().ready;
    for (let step = 0; step < MAX_STEPS; step++) {
      let acc = '';
      const { text } = await complete(
        { system, messages, maxTokens: 1500 },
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
      const out = await runTool(call);
      patch(reply.id, (m) => ({
        sources: [
          ...m.sources,
          ...(out.read ?? []).filter((r) => !m.sources.some((s) => s.id === r.id)),
        ],
        created: [...m.created, ...(out.created ?? [])],
      }));
      messages.push(
        { role: 'assistant', content: text.trim() },
        {
          role: 'user',
          content: `<tool_result name="${call.tool}">\n${out.result}\n</tool_result>`,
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

function describe(tool: string, args: Record<string, unknown>): string {
  const arg = String(args.query ?? args.path ?? args.title ?? '').slice(0, 60);
  const verb: Record<string, string> = {
    search: 'Searched for',
    read: 'Read',
    recent: 'Looked at recent documents',
    tags: 'Looked at tags',
    reminders: 'Checked reminders',
    tasks: 'Looked at open tasks',
    orphans: 'Looked for unlinked documents',
    create_note: 'Created note',
  };
  return `${verb[tool] ?? tool}${arg ? ` “${arg}”` : ''}`;
}

export const toggleAon = () => useAon.getState().setOpen(!useAon.getState().open);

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
  const tree = ws().tree;
  const existing = tree
    .childrenOf(null)
    .find((e) => e.kind === 'file' && e.name.toLocaleLowerCase() === AON_FILE.toLocaleLowerCase());
  const id = existing?.id ?? (await ws().createFile(null, AON_FILE, STARTER)).id;
  await A.openEntry(id);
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
