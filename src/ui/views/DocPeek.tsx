import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, X } from 'lucide-react';
import type { EntryId } from '@/domain/types';
import { baseName } from '@/domain/names';
import { editTask, toggleTaskAt } from '@/domain/tasks';
import { openEntry } from '@/app/actions';
import { ws } from '@/app/app-store';
import { editDoc } from '@/app/doc-edits';
import { editorActions, useEditor } from '@/app/editor-store';
import { Preview } from '../document/Preview';
import { FileIcon } from '../components/FileIcon';
import { useIndexVersion, useTree } from '../hooks';

export interface Peek {
  id: EntryId;
  /** The task line to point at. */
  line?: number;
}

/** What the open list row and its way back to the keyboard need. */
export function usePeek() {
  const [peek, setPeek] = useState<Peek | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const tree = useTree()!;
  const live = peek && tree.get(peek.id) && !tree.isTrashed(peek.id) ? peek : null;
  return {
    peek: live,
    /** Opens a document beside the list; the same row again closes it. */
    toggle(next: Peek, el: HTMLElement) {
      opener.current = el;
      setPeek(live?.id === next.id && live.line === next.line ? null : next);
    },
    close() {
      setPeek(null);
      if (opener.current?.isConnected) opener.current.focus({ preventScroll: true });
    },
  };
}

/** The document behind a row, beside the list: edits made in the list show here at once. */
export function DocPeek({ peek, onClose }: { peek: Peek; onClose(): void }) {
  const { id, line } = peek;
  useIndexVersion();
  const tree = useTree()!;
  const buffer = useEditor((s) => s.buffers[id]);
  const text =
    (buffer && buffer.status !== 'loading' ? editorActions.textOf(id) : undefined) ??
    ws().allTexts().get(id) ??
    '';
  const entry = tree.get(id)!;
  const body = useRef<HTMLDivElement>(null);
  const previous = useRef({ id, text });
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      // A menu or dialog above the panel closes first.
      if (document.querySelector('[role="menu"], [role="dialog"][aria-modal="true"]')) return;
      close.current();
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  // Where it covers the list, the keyboard goes in with it.
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    if (matchMedia('(max-width: 1099px)').matches) panel.current?.focus();
  }, [id]);

  // Point at the task's line, and flash the line an edit just changed.
  useEffect(() => {
    const was = previous.current;
    previous.current = { id, text };
    let changed = -1;
    if (was.id === id && was.text !== text) {
      const old = was.text.split('\n');
      changed = text.split('\n').findIndex((l, i) => l !== old[i]);
    }
    // The preview draws in a deferred render of its own.
    const t = setTimeout(() => {
      const root = body.current;
      if (!root) return;
      const at = (n: number) => root.querySelector<HTMLElement>(`li[data-line="${n}"]`);
      root.querySelectorAll('.peek-line').forEach((el) => el.classList.remove('peek-line'));
      const here = line === undefined ? null : at(line);
      here?.classList.add('peek-line');
      const hit = changed >= 0 ? at(changed) : null;
      hit?.classList.remove('peek-flash');
      void hit?.offsetWidth;
      hit?.classList.add('peek-flash');
      (hit ?? here)?.scrollIntoView({ block: 'nearest' });
    }, 60);
    return () => clearTimeout(t);
  }, [id, line, text]);

  const openHere = () => {
    const raw = line === undefined ? undefined : text.split('\n')[line];
    if (raw)
      editorActions.requestFocus(id, { find: [raw.replace(/^\s*\S+\s+\[.\]\s+/, '').trim()] });
    void openEntry(id);
  };

  return (
    <>
      <div className="peek-scrim" onClick={onClose} aria-hidden />
      <aside
        ref={panel}
        tabIndex={-1}
        className="peek outline-none"
        aria-label={`Document: ${baseName(entry.name)}`}
      >
        <header className="flex items-center gap-2 border-b border-hairline py-2.5 pr-2 pl-4">
          <FileIcon entry={entry} className="shrink-0 text-steel" />
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[15px] font-semibold text-ink">{entry.name}</h2>
            <p className="truncate text-caption text-steel">{tree.dirOf(id) || 'Workspace root'}</p>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Open document"
            title="Open document"
            onClick={openHere}
          >
            <ArrowUpRight size={18} />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close document"
            title="Close"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </header>
        <div ref={body} className="scroll-area min-h-0 flex-1 px-4 pt-3 pb-10">
          {text.trim() ? (
            <Preview
              key={id}
              docId={id}
              text={text}
              onToggleTask={(n) =>
                void editDoc(id, (t) => {
                  const raw = text.split('\n')[n];
                  return raw === undefined
                    ? null
                    : editTask(t, { line: n, raw }, (l) => toggleTaskAt(l, 0));
                })
              }
            />
          ) : (
            <p className="py-6 text-center text-[14px] text-steel">This document is empty.</p>
          )}
        </div>
      </aside>
    </>
  );
}
