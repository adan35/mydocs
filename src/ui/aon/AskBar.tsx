import { useEffect, useRef, useState } from 'react';
import { ArrowUp, EyeOff, Sparkles, TextQuote } from 'lucide-react';
import { askAon, useAon, type Quote } from '@/app/aon/chat';
import { aonPage, SELECTION_IDEAS } from '@/app/aon/page';
import { MAX_QUOTE } from '@/app/aon/protocol';
import { aonCanSee } from '@/app/aon/tools';
import { ws } from '@/app/app-store';
import { useEditor, viewKey } from '@/app/editor-store';
import { docTypeOf } from '@/app/graph';
import { useMeeting } from '@/app/meeting/meeting';
import { useReadAloud } from '@/app/read-aloud';
import { useRouter, type Route } from '@/app/router';
import { useSettings } from '@/app/settings-store';
import { useSprint } from '@/app/sprint';
import { toast } from '@/app/toast-store';
import { useUi } from '@/app/ui-store';
import { useIndexVersion, useLayout, useTree } from '../hooks';
import { QuoteChip } from './QuoteChip';

const isField = (el: Element | null) =>
  !!el?.closest('input, textarea, select, [contenteditable="true"]');

/** Someone is typing outside the bar, so the bar stays out of the way. */
function useTyping(): boolean {
  const [typing, setTyping] = useState(() => isField(document.activeElement));
  useEffect(() => {
    // After focusout nothing has focus yet, so look once focus has settled.
    let t = 0;
    const check = () => {
      clearTimeout(t);
      t = window.setTimeout(() => {
        const el = document.activeElement;
        setTyping(isField(el) && !el!.closest('[data-ask-bar]'));
      }, 0);
    };
    addEventListener('focusin', check);
    addEventListener('focusout', check);
    return () => {
      clearTimeout(t);
      removeEventListener('focusin', check);
      removeEventListener('focusout', check);
    };
  }, []);
  return typing;
}

/** The text selected in an open document, if AON may see that document. */
async function selectedText(): Promise<Quote | null> {
  const sel = getSelection();
  const at = sel?.anchorNode;
  const el = at instanceof Element ? at : at?.parentElement;
  const box = el?.closest('.cm-editor, [data-testid="preview-pane"]');
  const { route } = useRouter.getState();
  const pane = box?.closest('[data-pane]');
  if (!sel || !box || !pane || route.name !== 'doc') return null;
  const { activeId } = useEditor.getState();
  // An embed shows another document, which may be a private one.
  const id = pane.getAttribute('data-pane') === 'active' ? activeId : null;
  const embeds = [...box.querySelectorAll('.wiki-embed, .embed-body')].some((e) =>
    sel.containsNode(e, true),
  );
  if (!id || embeds || !aonCanSee(id)) return null;
  let text = sel.toString();
  if (box.matches('.cm-editor')) {
    // The page holds only the lines on screen; the editor knows the whole selection.
    const { EditorView } = await import('@codemirror/view');
    const state = EditorView.findFromDOM(box as HTMLElement)?.state;
    if (state) text = state.sliceDoc(state.selection.main.from, state.selection.main.to);
  }
  text = text.trim();
  if (text.length > MAX_QUOTE) text = `${text.slice(0, MAX_QUOTE)}\n(cut: the selection is longer)`;
  return text.length > 2 ? { path: ws().tree.pathOf(id), text } : null;
}

function useSelectedText(route: Route): Quote | null {
  const [quote, setQuote] = useState<Quote | null>(null);
  useEffect(() => {
    // Leaving a document removes its text without a selectionchange.
    setQuote(null);
    let t = 0;
    let run = 0;
    const onChange = () => {
      clearTimeout(t);
      const mine = ++run;
      t = window.setTimeout(
        () => void selectedText().then((q) => mine === run && setQuote(q)),
        250,
      );
    };
    document.addEventListener('selectionchange', onChange);
    return () => {
      run++;
      clearTimeout(t);
      document.removeEventListener('selectionchange', onChange);
    };
  }, [route]);
  return quote;
}

/** Whether this page has something to ask about. Spreadsheets have their own Ask AON button. */
function useAskable(route: Route): boolean {
  const tree = useTree();
  useIndexVersion();
  const pane = useEditor((s) => s.pane);
  const modes = useUi((s) => s.viewModes);
  const fallback = useSettings((s) => s.defaultViewMode);
  if (route.name !== 'doc') return !!aonPage(route);
  const doc = tree?.get(route.id);
  const type = doc && docTypeOf(doc.name);
  if (!type || type === 'sheet' || !aonCanSee(doc.id)) return false;
  const mode = modes[viewKey(useEditor.getState(), doc.id, pane)] ?? modes[doc.id] ?? fallback;
  return !(type === 'markdown' && mode === 'sheet');
}

/**
 * "Ask AON" at the bottom of the page. It asks about what is on screen, or about the selected
 * text, and the answer comes in the AON panel. Hidden while someone types or something else
 * floats there.
 */
export function AskBar() {
  const route = useRouter((s) => s.route);
  const { phone } = useLayout();
  const askable = useAskable(route);
  const typing = useTyping();
  const selected = useSelectedText(route);
  const busy = useAon((s) => s.busy);
  const quote = useAon((s) => s.quote);
  const otherPill = [
    useSprint((s) => !!s.active),
    useMeeting((s) => !!s.record),
    useReadAloud((s) => s.at >= 0),
  ].some(Boolean);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLButtonElement>(null);

  const close = () => {
    setOpen(false);
    if (!useAon.getState().open) useAon.setState({ quote: null });
  };
  // Another page, another question.
  useEffect(() => close, [route]);
  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    const away = (e: PointerEvent) => !bar.current?.contains(e.target as Node) && close();
    addEventListener('pointerdown', away, true);
    return () => removeEventListener('pointerdown', away, true);
  }, [open]);

  if (!askable || busy || otherPill || (!open && typing && !selected)) return null;

  const place =
    'no-print absolute bottom-4 left-1/2 z-20 -translate-x-1/2 motion-safe:transition-opacity';
  if (!open)
    return (
      <div className={place} data-ask-bar data-testid="ask-bar">
        <button
          ref={pill}
          type="button"
          className="btn btn-secondary animate-in rounded-full whitespace-nowrap shadow-2"
          // Keeps the selection, and the cursor where it was, until the bar opens.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => {
            useAon.setState({ quote: selected });
            // A phone has no room for a bar above the keyboard: go straight to the panel.
            if (phone) useAon.getState().setOpen(true);
            else setOpen(true);
          }}
        >
          {selected ? (
            <TextQuote size={16} aria-hidden />
          ) : (
            <Sparkles size={16} className="text-primary" aria-hidden />
          )}
          {selected ? 'Ask about selection' : 'Ask AON'}
        </button>
      </div>
    );

  const send = (text: string) => {
    if (!text.trim()) return;
    setDraft('');
    void askAon(text);
    useAon.getState().setOpen(true);
  };
  const ideas = quote ? SELECTION_IDEAS : (aonPage(route)?.ideas ?? []);
  return (
    <div
      ref={bar}
      role="group"
      aria-label="Ask AON"
      data-ask-bar
      data-testid="ask-bar"
      className={`${place} popover flex w-[min(560px,calc(100%-32px))] flex-col gap-2 border border-hairline p-2.5`}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        close();
        requestAnimationFrame(() => pill.current?.focus());
      }}
    >
      {quote && <QuoteChip quote={quote} />}
      <form
        className="flex items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          send(draft);
        }}
      >
        <input
          ref={input}
          className="input min-w-0 flex-1"
          aria-label="Ask AON"
          placeholder={quote ? 'Ask about the selected text…' : 'Ask about this page or anything…'}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <button
          type="submit"
          className="btn btn-primary"
          aria-label="Send"
          disabled={!draft.trim()}
        >
          <ArrowUp size={16} />
        </button>
      </form>
      <div className="flex items-center gap-1.5">
        <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
          {ideas.map((idea) => (
            <button
              key={idea}
              type="button"
              className="rounded-full border border-hairline px-3 py-1 text-caption text-charcoal hover:bg-hover"
              onClick={() =>
                idea.endsWith('…')
                  ? (setDraft(idea.replace('…', '')), input.current?.focus())
                  : send(idea)
              }
            >
              {idea}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="icon-btn shrink-0"
          aria-label="Hide this button"
          title="Hide this button"
          onClick={() => {
            close();
            useSettings.getState().update({ showAskBar: false });
            toast({
              message: 'Button hidden. Turn it back on in Settings, under AON.',
              action: {
                label: 'Undo',
                run: () => useSettings.getState().update({ showAskBar: true }),
              },
            });
          }}
        >
          <EyeOff size={16} />
        </button>
      </div>
    </div>
  );
}
