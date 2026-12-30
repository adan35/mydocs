import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUp,
  FileText,
  Folder,
  History,
  MessageSquarePlus,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { aiSource } from '@/app/ai';
import { openEntry } from '@/app/actions';
import {
  askAon,
  openAonFile,
  stopAon,
  undoCreated,
  useAon,
  type ChatMessage,
} from '@/app/aon/chat';
import { aonPage, SELECTION_IDEAS } from '@/app/aon/page';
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
import { relativeTime, useLayout } from '../hooks';
import { Hudhud } from './Hudhud';
import { AttachButton, FileChips, pasteFiles } from './Attach';
import { MicButton } from './MicButton';
import { QuoteChip } from './QuoteChip';
import { useHudhud } from './useHudhud';

const MOOD: Record<string, string> = {
  listening: 'Listening…',
  thinking: 'Thinking…',
  searching: 'Searching your documents…',
  success: 'Done',
  sleeping: 'Resting. Ask me anything.',
};

function Answer({ m }: { m: ChatMessage }) {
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
          <p className="text-danger">{m.text}</p>
        ) : (
          <div className="prose prose-compact" dangerouslySetInnerHTML={{ __html: html }} />
        ))}
      {m.sources.length > 0 && (
        <div className="flex flex-wrap gap-1.5" aria-label="Documents AON read">
          {m.sources.map((s) => (
            <button
              key={s.id}
              type="button"
              className="btn btn-secondary h-7 max-w-full gap-1 px-2 text-caption"
              onClick={() => {
                // Stay in this chat instead of going to that document's own.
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
    </div>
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
  const messages = useAon((s) => messagesOf(s, s.current));
  const chat = useAon((s) => s.chats.find((c) => c.id === s.current));
  const route = useRouter((s) => s.route);
  const ideas = quote ? SELECTION_IDEAS : (aonPage(route) ?? aonPage({ name: 'home' })!).ideas;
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

  const send = (text = draft) => {
    if (!text.trim() || busy || reading) return;
    setDraft('');
    void askAon(text);
  };

  return (
    <aside
      aria-label="AON"
      data-testid="aon-panel"
      className={`flex min-h-0 flex-col bg-canvas no-print ${
        desktop
          ? 'h-full w-[380px] shrink-0 border-l border-hairline'
          : 'fixed inset-y-0 right-0 z-[45] shadow-3'
      }`}
      style={desktop ? undefined : { width: phone ? '100vw' : 'min(420px, 100vw)' }}
      onKeyDown={(e) => e.key === 'Escape' && useAon.getState().setOpen(false)}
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
        className="scroll-area flex min-h-0 flex-1 flex-col gap-4 p-3"
      >
        {setup && (
          <div className="rounded-lg border border-hairline bg-surface p-3 text-caption text-steel">
            {source === 'sign-in'
              ? 'Sign in with Google to use the free allowance, or add your own API key.'
              : 'AON needs an API key or a local model.'}{' '}
            <button
              type="button"
              className="font-medium text-primary underline"
              onClick={() => navigate({ name: 'settings' })}
            >
              Open settings
            </button>
          </div>
        )}
        {messages.length === 0 && (
          <div className="flex flex-col gap-3 text-steel">
            {showHudhud && (
              <div className="flex items-end gap-3">
                <Hudhud state={mood} size={88} />
                <p className="pb-1 text-caption">
                  Hi, I&rsquo;m <span className="font-semibold text-ink">Hudhud</span>, AON&rsquo;s
                  helper.
                </p>
              </div>
            )}
            <p className="text-ink">
              Ask me to find something, answer from your notes, or set a reminder. I read only the
              documents I need for each question.
            </p>
            <div className="flex flex-col gap-1.5">
              {ideas.map((idea) => (
                <button
                  key={idea}
                  type="button"
                  className="rounded-md border border-hairline px-3 py-1.5 text-left text-caption text-charcoal hover:bg-hover"
                  onClick={() =>
                    idea.includes('…')
                      ? (setDraft(idea.replace('…', '')), input.current?.focus())
                      : send(idea)
                  }
                >
                  {idea}
                </button>
              ))}
            </div>
            <p className="text-caption">
              In any document, type <code>@aon</code> and a request, then press Enter.{' '}
              <button
                type="button"
                className="text-primary underline"
                onClick={() => void openAonFile()}
              >
                Edit what AON remembers
              </button>
            </p>
          </div>
        )}
        {messages.map((m) =>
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
            <Answer key={m.id} m={m} />
          ),
        )}
        {busy && messages[messages.length - 1]?.text === '' && (
          <p className="text-caption text-steel">Working…</p>
        )}
      </div>
      {(quote || files.length > 0) && (
        <div className="flex flex-col gap-1.5 px-3 pb-2">
          {quote && <QuoteChip quote={quote} />}
          <FileChips />
        </div>
      )}
      <form
        className="flex items-end gap-2 border-t border-hairline p-3"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <div className="mb-1">
          <AttachButton />
        </div>
        <textarea
          onPaste={pasteFiles}
          ref={input}
          className="input min-h-[40px] flex-1 resize-none py-2"
          rows={2}
          aria-label="Message AON"
          placeholder="Ask AON…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              send();
            }
          }}
        />
        <MicButton
          className="icon-btn mb-1"
          onText={(t) => setDraft((d) => (d && !/\s$/.test(d) ? `${d} ${t}` : d + t))}
        />
        {busy ? (
          <button type="button" className="btn btn-secondary" aria-label="Stop" onClick={stopAon}>
            <Square size={14} />
          </button>
        ) : (
          <button
            type="submit"
            className="btn btn-primary"
            aria-label="Send"
            disabled={!draft.trim() || reading > 0}
          >
            <ArrowUp size={16} />
          </button>
        )}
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
