import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  FileText,
  Folder,
  Check,
  Copy,
  History,
  Maximize2,
  Minimize2,
  RotateCcw,
  MessageSquarePlus,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { aiSource } from '@/app/ai';
import { openEntry } from '@/app/actions';
import { askAgain, askAon, stopAon, undoCreated, useAon, type ChatMessage } from '@/app/aon/chat';
import { attachFiles } from '@/app/aon/files';
import { toastError } from '@/app/toast-store';
import { SHORTCUTS } from '@/app/shortcuts';
import { glance, type Fact } from '@/app/aon/glance';
import { useTasks } from '@/app/doc-edits';
import {
  chatsIn,
  deleteChat,
  loadChats,
  messagesOf,
  newChat,
  projectOf,
  scopeName,
  scopeNow,
  showChat,
  type Chat,
} from '@/app/aon/chats';
import { ws } from '@/app/app-store';
import { sameProject } from '@/app/projects';
import type { EntryId } from '@/domain/types';
import { navigate, useRouter } from '@/app/router';
import { useSettings } from '@/app/settings-store';
import { renderMarkdown } from '@/lib/markdown/render';
import { openMenuAt, type MenuEntry } from '../components/Menu';
import { formatShortcut, relativeTime, useLayout } from '../hooks';
import { Hudhud } from './Hudhud';
import { JobsCard } from './JobsCard';
import { AttachButton, FileChips, pasteFiles } from './Attach';
import { MicButton } from './MicButton';
import { QuoteChip } from './QuoteChip';
import { useHudhud } from './useHudhud';

/** In the whole window the conversation keeps a readable width in the middle. */
const ROOM = 'mx-auto w-full max-w-[760px]';

const MOOD: Record<string, string> = {
  listening: 'Listening…',
  thinking: 'Thinking…',
  searching: 'Searching your documents…',
  success: 'Answer ready',
  sleeping: 'Resting. Ask me anything.',
};

function Answer({ m, last }: { m: ChatMessage; last: boolean }) {
  const [copied, setCopied] = useState(false);
  const html = useMemo(() => (m.text ? renderMarkdown(m.text).html : ''), [m.text]);
  return (
    <div className="flex flex-col gap-1.5">
      {m.steps.length > 0 && (
        <ul className="text-caption text-steel" aria-label="What AON did">
          {m.steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ul>
      )}
      {m.text &&
        (m.error ? (
          <div className="flex flex-col items-start gap-2">
            <p className="text-danger">{m.text}</p>
            {last && (
              <button
                type="button"
                className="btn btn-secondary h-8"
                onClick={() => askAgain(m.id)}
              >
                <RotateCcw size={14} aria-hidden /> Try again
              </button>
            )}
          </div>
        ) : (
          <div className="prose prose-compact" dangerouslySetInnerHTML={{ __html: html }} />
        ))}
      {!!m.jobs?.length && <JobsCard messageId={m.id} jobs={m.jobs} />}
      {m.sources.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Documents AON read">
          {m.sources.map((s) => (
            <button
              key={s.id}
              type="button"
              className="btn btn-secondary h-7 max-w-full gap-1 px-2 text-caption"
              onClick={() => {
                // Stay in this chat instead of going to that document's own.
                useAon.setState({ full: false });
                const { current } = useAon.getState();
                void openEntry(s.id).then(() => useAon.setState({ current }));
              }}
              title={s.path}
            >
              <FileText size={14} aria-hidden />
              <span className="truncate">{s.path}</span>
            </button>
          ))}
        </div>
      )}
      {m.created.length > 0 && (
        <div>
          <button
            type="button"
            className="btn btn-secondary h-7 px-2 text-caption"
            onClick={() => void undoCreated(m.id)}
          >
            Undo: move to Trash
          </button>
        </div>
      )}
      {m.text && !m.error && last && (
        <button
          type="button"
          className="icon-btn -ml-1.5"
          aria-label={copied ? 'Copied' : 'Copy the answer'}
          title="Copy the answer"
          onClick={() =>
            void navigator.clipboard.writeText(m.text).then(
              () => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              },
              (err) => toastError('Unable to copy.', err),
            )
          }
        >
          {copied ? <Check size={14} /> : <Copy size={14} />}
        </button>
      )}
    </div>
  );
}

const SELECTION: Fact[] = ['Explain this', 'Summarize this', 'Make a checklist note of this'].map(
  (ask) => ({ fact: ask, ask }),
);

/** An empty chat: what stands out on the page right now, each a tap away from a question about it. */
function Start({ onAsk }: { onAsk: (question: string) => void }) {
  const route = useRouter((s) => s.route);
  const quote = useAon((s) => s.quote);
  // Also re-counts when a document changes.
  const tasks = useTasks();
  const { title, facts } = useMemo(
    () => (quote ? { title: 'Selected text', facts: SELECTION } : glance(route)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `tasks` stands for the documents
    [route, quote, tasks],
  );
  if (!facts.length)
    return <p className="pt-1 text-steel">Ask about your documents, or say what to do.</p>;
  return (
    <section aria-label={title} data-testid="aon-glance">
      <h3 className="section-label px-2 pb-1">{title}</h3>
      <ul>
        {facts.map(({ fact, ask }) => (
          <li key={ask}>
            <button
              type="button"
              className="w-full rounded-md px-2 py-2 text-left hover:bg-hover"
              onClick={() => onAsk(ask)}
            >
              <span className="block font-medium text-ink">{fact}</span>
              {ask !== fact && <span className="block text-caption text-steel">{ask}</span>}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** This page's chats, then those of its project or folder, then all others. */
function historyMenu(): MenuEntry[] {
  const { chats, current } = useAon.getState();
  const here = scopeNow();
  const item = (c: Chat): MenuEntry => ({
    label: messagesOf(useAon.getState(), c.id)[0]?.text.slice(0, 60) || 'Empty chat',
    hint: `${c.scope === here ? '' : `${scopeName(c.scope)}, `}${relativeTime(c.at)}`,
    checked: c.id === current,
    onSelect: () => showChat(c.id),
  });
  const { tree } = ws();
  // The project's chats, wherever its folders are; without one, those of the same folder.
  const project = projectOf(here);
  const folder = here ? tree.parentOf(here) : undefined;
  const isNear = (scope: EntryId) =>
    project ? sameProject(projectOf(scope), project) : !!folder && tree.isWithin(scope, folder.id);
  const recent = [...chats].sort((a, b) => b.at - a.at);
  const mine = chatsIn(chats, here);
  const near = recent.filter((c) => !mine.includes(c) && c.scope !== null && isNear(c.scope));
  const rest = recent.filter((c) => !mine.includes(c) && !near.includes(c));
  const group = (label: string, icon: React.ReactNode, list: Chat[]): MenuEntry[] =>
    list.length ? [{ label, icon, submenu: list.slice(0, 50).map(item) }] : [];
  const open = chats.find((c) => c.id === current);
  const more = [
    ...group(`In ${project ?? folder?.name ?? ''}`, <Folder />, near),
    ...group('Other chats', <History />, rest),
  ];
  if (open)
    more.push({
      label: 'Delete this chat',
      icon: <Trash2 />,
      danger: true,
      onSelect: () => {
        if (useAon.getState().asked === open.id) stopAon();
        deleteChat(open.id);
      },
    });
  return [
    ...(mine.length
      ? mine.slice(0, 20).map(item)
      : [{ label: `No chats yet: ${scopeName(here)}`, disabled: true }]),
    ...(more.length ? ['separator' as const, ...more] : []),
  ];
}

export function AonPanel() {
  const { phone, desktop } = useLayout();
  const { busy, quote, files, reading, current } = useAon();
  const full = useAon((s) => s.full) && desktop;
  const panel = useRef<HTMLElement>(null);
  const messages = useAon((s) => messagesOf(s, s.current));
  const chat = useAon((s) => s.chats.find((c) => c.id === s.current));
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const source = aiSource();
  const setup = source === 'none' || source === 'sign-in';
  const showHudhud = useSettings((s) => s.showHudhud);
  const mood = useHudhud(draft.trim() !== '');

  useEffect(() => {
    input.current?.focus();
    void loadChats();
  }, []);
  useEffect(() => {
    log.current?.scrollTo({ top: log.current.scrollHeight });
  }, [messages, current]);

  // The page behind a full window chat can't be reached by keyboard.
  useEffect(() => {
    if (!full) return;
    input.current?.focus();
    const row = panel.current!.parentElement!;
    const behind = [...row.children].filter((e) => e !== panel.current);
    if (row.previousElementSibling) behind.push(row.previousElementSibling);
    behind.forEach((e) => e.setAttribute('inert', ''));
    return () => behind.forEach((e) => e.removeAttribute('inert'));
  }, [full]);
  // Going to a page from the chat shows that page.
  useEffect(
    () =>
      useRouter.subscribe((now, before) => {
        if (now.route !== before.route) useAon.setState({ full: false });
      }),
    [],
  );

  const send = () => {
    if (!draft.trim() || busy || reading) return;
    setDraft('');
    void askAon(draft);
  };

  return (
    <aside
      ref={panel}
      aria-label="AON"
      data-testid="aon-panel"
      // Files dropped here go along with the question instead of being imported.
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(e) => {
        if (setup || !e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        void attachFiles([...e.dataTransfer.files]);
      }}
      className={`flex min-h-0 flex-col bg-canvas no-print ${
        full
          ? 'fixed inset-0 z-[45]'
          : desktop
            ? 'h-full w-[380px] shrink-0 border-l border-hairline'
            : 'fixed inset-y-0 right-0 z-[45] shadow-3'
      }`}
      style={desktop ? undefined : { width: phone ? '100vw' : 'min(420px, 100vw)' }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        if (full) useAon.setState({ full: false });
        else useAon.getState().setOpen(false);
      }}
    >
      <header className="flex items-center gap-2 border-b border-hairline px-3 py-2">
        {showHudhud ? (
          <Hudhud state={mood} size={32} />
        ) : (
          <Sparkles size={16} className="text-primary" aria-hidden />
        )}
        <h2 className="text-[15px] font-semibold text-ink">AON</h2>
        <span className="flex-1 truncate text-caption text-steel" data-testid="hudhud-mood">
          {MOOD[mood] ?? scopeName(chat ? chat.scope : scopeNow())}
        </span>
        {chat && (
          <button
            type="button"
            className="icon-btn"
            aria-label="New chat"
            title="New chat"
            onClick={() => {
              newChat();
              input.current?.focus();
            }}
          >
            <MessageSquarePlus size={16} />
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          aria-label="Chat history"
          title="Chat history"
          aria-haspopup="menu"
          onClick={(e) => openMenuAt(e.currentTarget, historyMenu(), 'Chat history')}
        >
          <History size={16} />
        </button>
        {desktop && (
          <button
            type="button"
            className="icon-btn"
            aria-label={full ? 'Beside the page' : 'Full window'}
            title={`${full ? 'Beside the page' : 'Full window'} (${formatShortcut(SHORTCUTS.aonFull)})`}
            onClick={() => useAon.setState({ full: !full })}
          >
            {full ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          aria-label="Close AON"
          onClick={() => useAon.getState().setOpen(false)}
        >
          <X size={16} />
        </button>
      </header>
      <div
        ref={log}
        role="log"
        aria-live="polite"
        aria-label="Conversation with AON"
        className="scroll-area min-h-0 flex-1 p-3"
      >
        <div className={`flex min-h-full flex-col gap-4 ${ROOM}`}>
          {setup && messages.length > 0 && (
            <div className="rounded-lg border border-hairline bg-surface p-3 text-caption text-steel">
              AON needs an API key or a local model.{' '}
              <button
                type="button"
                className="font-medium text-primary underline"
                onClick={() => navigate({ name: 'settings' })}
              >
                Open settings
              </button>
            </div>
          )}
          {messages.length === 0 &&
            (setup ? (
              <div className="flex flex-col items-start gap-3 pt-1">
                <p className="text-steel">
                  {source === 'sign-in'
                    ? 'Sign in with Google to use the free allowance, or add your own API key.'
                    : 'AON needs an API key or a local model to answer.'}
                </p>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => navigate({ name: 'settings' })}
                >
                  Open settings
                </button>
              </div>
            ) : (
              <Start
                onAsk={(question) => {
                  if (!reading) void askAon(question);
                }}
              />
            ))}
          {messages.map((m, i) =>
            m.role === 'user' ? (
              <div
                key={m.id}
                className="max-w-[90%] self-end whitespace-pre-wrap rounded-lg bg-active px-3 py-2 text-ink"
              >
                {m.quote && (
                  <blockquote className="mb-1 line-clamp-2 border-l-2 border-hairline-strong pl-2 text-caption text-steel">
                    {m.quote.text}
                  </blockquote>
                )}
                {!!m.files?.length && (
                  <p className="mb-1 text-caption text-steel">
                    {m.files.map((f) => f.name).join(', ')}
                  </p>
                )}
                <p>{m.text}</p>
              </div>
            ) : (
              <Answer key={m.id} m={m} last={!busy && i === messages.length - 1} />
            ),
          )}
          {busy && messages[messages.length - 1]?.text === '' && (
            <p className="text-caption text-steel">Working…</p>
          )}
        </div>
      </div>
      <form
        hidden={setup}
        className="px-3 pt-1 pb-3"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <div
          className={`ask-box flex flex-col rounded-xl border border-hairline-strong p-1.5 ${ROOM}`}
        >
          {(quote || files.length > 0) && (
            <div className="flex flex-col gap-1.5 p-1">
              {quote && <QuoteChip quote={quote} />}
              <FileChips />
            </div>
          )}
          <textarea
            onPaste={pasteFiles}
            ref={input}
            className="scroll-area field-sizing-content max-h-40 min-h-9 w-full resize-none bg-transparent px-2 py-1.5 text-ink placeholder:text-stone"
            rows={1}
            aria-label="Message AON"
            placeholder="Ask, or say what to do…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                send();
              }
            }}
          />
          <div className="flex items-center gap-1">
            <AttachButton />
            <MicButton
              className="icon-btn"
              onText={(t) => setDraft((d) => (d && !/\s$/.test(d) ? `${d} ${t}` : d + t))}
            />
            <span className="flex-1" />
            {busy ? (
              <button
                type="button"
                className="btn btn-secondary h-9 px-3"
                aria-label="Stop"
                onClick={stopAon}
              >
                <Square size={14} />
              </button>
            ) : (
              <button
                type="submit"
                className={draft.trim() ? 'btn btn-primary h-9 px-3' : 'icon-btn'}
                aria-label="Send"
                disabled={!draft.trim() || reading > 0}
              >
                <ArrowUp size={16} />
              </button>
            )}
          </div>
        </div>
      </form>
      {source === 'local' && (
        <p className="px-3 pb-3 text-caption text-steel" data-testid="aon-private-note">
          Private mode: answers come from the model on your computer and nothing is sent to the
          internet. Small models can be slower and less careful.
        </p>
      )}
    </aside>
  );
}
