import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, Cloud, CornerDownLeft, Laptop, Search } from 'lucide-react';
import type { EntryId } from '@/domain/types';
import { useUi } from '@/app/ui-store';
import { session, useApp } from '@/app/app-store';
import { openEntry } from '@/app/actions';
import { editorActions } from '@/app/editor-store';
import { navigate } from '@/app/router';
import { useAiSettings } from '@/app/ai';
import { providerInfo, searchProviders } from '@/app/ai-providers';
import { FileIcon } from '../components/FileIcon';
import { Highlight } from '../components/Highlight';
import { fuzzyScore } from '../components/fuzzy';
import { formatShortcut, relativeTime, useTree } from '../hooks';
import { getCommands } from '../commands';
import { restoreFocusIfLost } from '../focus';
import { lockBackground } from '../modal';

interface Item {
  key: string;
  group?: string;
  icon: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  hint?: ReactNode;
  run(): void;
}

function PaletteFrame({
  label,
  placeholder,
  query,
  setQuery,
  items,
  footer,
  emptyText,
  start = 0,
}: {
  label: string;
  placeholder: string;
  query: string;
  setQuery(q: string): void;
  items: Item[];
  footer?: ReactNode;
  emptyText: string;
  /** The row highlighted before anything is typed. */
  start?: number;
}) {
  const [index, setIndex] = useState(start);
  const listId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // What had focus before the overlay took it. Read while rendering: autoFocus moves focus
  // into the field before any effect runs.
  const [previous] = useState(() => document.activeElement as HTMLElement | null);
  // Released before a command runs and again on unmount; the lock tolerates both.
  const unlock = useRef<() => void>(() => {});
  const close = () => useUi.getState().setOverlay(null);
  useEffect(() => setIndex(query ? 0 : start), [query, start]);
  useEffect(() => {
    unlock.current = lockBackground();
    return () => {
      unlock.current();
      restoreFocusIfLost(previous);
    };
  }, [previous]);
  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${index}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [index]);
  const run = (item: Item | undefined) => {
    if (!item) return;
    close();
    // A command may focus something in the app straight away (Find, for one), which an
    // inert background would refuse.
    unlock.current();
    item.run();
  };
  let lastGroup: string | undefined;
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center px-2 pt-[8vh] sm:px-4 sm:pt-[12vh]"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <div className="absolute inset-0 bg-[var(--scrim)]" aria-hidden onClick={close} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        className="popover animate-in relative flex max-h-[min(560px,80vh)] w-full max-w-[620px] flex-col overflow-hidden"
        // Keys are handled here, not only on the field, so they work wherever focus is in
        // the frame.
        onKeyDown={(e) => {
          const inField = e.target === inputRef.current;
          // Typed while the frame itself has focus: the text still goes to the field.
          if (
            !inField &&
            !(e.target as HTMLElement).closest('button, a[href]') &&
            e.key.length === 1 &&
            !e.ctrlKey &&
            !e.metaKey &&
            !e.altKey
          ) {
            inputRef.current?.focus();
            return;
          }
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setIndex((i) => Math.min(items.length - 1, i + 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setIndex((i) => Math.max(0, i - 1));
          } else if (e.key === 'Enter' && (inField || e.target === e.currentTarget)) {
            e.preventDefault();
            run(items[index]);
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            close();
          } else if (e.key === 'Tab') {
            // Modal: focus stays in the search field; the list follows the arrow keys.
            e.preventDefault();
            inputRef.current?.focus();
          }
        }}
        // The frame, group labels and the footer take no focus. A click there used to drop
        // focus to the page, where no key reaches the overlay; the field keeps it instead.
        onMouseDown={(e) => {
          if ((e.target as HTMLElement).closest('button, a[href], input')) return;
          e.preventDefault();
          inputRef.current?.focus({ preventScroll: true });
        }}
      >
        <div className="flex items-center gap-2.5 border-b border-hairline px-4">
          <Search size={16} className="shrink-0 text-steel" aria-hidden />
          <input
            ref={inputRef}
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls={listId}
            aria-activedescendant={items[index] ? `${listId}-${index}` : undefined}
            aria-label={label}
            className="h-13 min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-stone"
            placeholder={placeholder}
            value={query}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            type="button"
            className="hidden rounded-xs sm:inline-flex hover:[&>kbd]:text-ink"
            aria-label="Close"
            title="Close (Esc)"
            onClick={close}
          >
            <kbd className="kbd">Esc</kbd>
          </button>
        </div>
        <div
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label={label}
          className="scroll-area min-h-0 flex-1 p-1.5"
        >
          {!items.length && (
            <p className="px-3 py-8 text-center text-[14px] text-steel">{emptyText}</p>
          )}
          {items.map((item, i) => {
            const header = item.group && item.group !== lastGroup ? item.group : null;
            lastGroup = item.group;
            return (
              <div key={item.key}>
                {header && <div className="section-label px-2.5 pt-2.5 pb-1">{header}</div>}
                <div
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === index}
                  data-index={i}
                  className={`flex cursor-pointer items-center gap-3 rounded-md px-2.5 py-2 ${i === index ? 'bg-active' : ''}`}
                  onMouseMove={() => i !== index && setIndex(i)}
                  onClick={() => run(item)}
                >
                  <span className="flex w-5 shrink-0 justify-center text-steel [&>svg]:size-4">
                    {item.icon}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] text-ink">{item.title}</span>
                    {item.subtitle && (
                      <span className="block truncate text-caption text-steel">
                        {item.subtitle}
                      </span>
                    )}
                  </span>
                  {item.hint}
                  {i === index && (
                    <CornerDownLeft size={14} className="shrink-0 text-stone" aria-hidden />
                  )}
                </div>
              </div>
            );
          })}
        </div>
        {footer && (
          <div className="flex items-center gap-3 border-t border-hairline px-4 py-2 text-xs text-stone">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function CommandPalette() {
  const [query, setQuery] = useState('');
  const commands = useMemo(() => getCommands(), []);
  const items = useMemo<Item[]>(() => {
    // Keep each group together (stable sort), in the order groups first appear.
    const order = new Map<string | undefined, number>();
    for (const c of commands) if (!order.has(c.group)) order.set(c.group, order.size);
    const groupRank = (c: (typeof commands)[number]) => order.get(c.group)!;
    const scored = commands
      .map((c) => ({
        c,
        m:
          fuzzyScore(query, `${c.title}`) ??
          (query && c.keywords && fuzzyScore(query, c.keywords)
            ? { score: -500, positions: [] }
            : null),
      }))
      .filter((x) => x.m)
      .sort((a, b) => (query ? b.m!.score - a.m!.score : groupRank(a.c) - groupRank(b.c)));
    return scored.map(({ c, m }) => ({
      key: c.id,
      group: query ? undefined : c.group,
      icon: c.icon,
      title: <Highlight text={c.title} positions={m!.positions} />,
      hint: c.shortcut ? <kbd className="kbd">{formatShortcut(c.shortcut)}</kbd> : undefined,
      run: c.run,
    }));
  }, [commands, query]);
  return (
    <PaletteFrame
      label="Command palette"
      placeholder="Type a command…"
      query={query}
      setQuery={setQuery}
      items={items}
      emptyText="No matching commands."
    />
  );
}

export function QuickOpen() {
  const [query, setQuery] = useState('');
  const tree = useTree()!;
  const recents = useApp((s) => s.recents);
  const openCounts = useApp((s) => s.openCounts);
  const items = useMemo<Item[]>(() => {
    const q = query.trim();
    const toItem = (id: EntryId, positions?: number[], group?: string): Item | null => {
      const e = tree.get(id);
      if (!e || tree.isTrashed(id)) return null;
      const dir = tree.dirOf(id);
      return {
        key: id,
        group,
        icon: <FileIcon entry={e} />,
        title: <Highlight text={e.name} positions={positions} />,
        subtitle: dir || 'Workspace root',
        hint:
          !q && e.updatedAt ? (
            <span className="text-xs text-stone">{relativeTime(e.updatedAt)}</span>
          ) : undefined,
        run: () => {
          if (e.kind === 'file') editorActions.requestFocus(id);
          void openEntry(id);
        },
      };
    };
    if (!q) {
      const recent = recents
        .map((r) => toItem(r.id, undefined, 'Recent'))
        .filter(Boolean) as Item[];
      if (recent.length) return recent.slice(0, 12);
      return tree
        .liveFiles()
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, 12)
        .map((e) => toItem(e.id, undefined, 'Recently modified')!)
        .filter(Boolean);
    }
    // Exact title, then prefix, then fuzzy name, path and tag matches; documents
    // opened recently or often rank higher.
    const recentSet = new Map(recents.map((r, i) => [r.id, 60 - i * 2]));
    const ql = q.toLowerCase();
    const tagQuery = ql.replace(/^#/, '');
    const knowledge = session().knowledge;
    const scored: { id: EntryId; score: number; positions: number[] }[] = [];
    for (const e of tree.liveEntries()) {
      const name = e.name.toLowerCase();
      const stem = name.replace(/\.[^.]+$/, '');
      const byName = fuzzyScore(q, e.name);
      const byPath = byName ? null : fuzzyScore(q, tree.pathOf(e.id));
      let m = byName ?? (byPath ? { score: byPath.score - 300, positions: [] } : null);
      if (!m && e.kind === 'file' && tagQuery.length > 1) {
        const tagHit = knowledge.tagsOf(e.id).some((t) => t.startsWith(tagQuery));
        if (tagHit) m = { score: -400, positions: [] };
      }
      if (!m) continue;
      let score = m.score;
      if (stem === ql || name === ql) score += 2000;
      else if (name.startsWith(ql)) score += 600;
      score += recentSet.get(e.id) ?? 0;
      score += Math.min(120, Math.log2((openCounts[e.id] ?? 0) + 1) * 25);
      if (e.kind === 'folder') score -= 5;
      scored.push({ id: e.id, score, positions: m.positions });
    }
    scored.sort((a, b) => b.score - a.score);
    const out = scored
      .slice(0, 50)
      .map((s) => toItem(s.id, s.positions))
      .filter(Boolean) as Item[];
    // Offer full-text search as the last option.
    out.push({
      key: '__search',
      icon: <Search />,
      title: `Search contents for "${q}"`,
      subtitle: 'Full-text search across every document',
      run: () => navigate({ name: 'search', q }),
    });
    return out;
  }, [query, tree, recents, openCounts]);
  return (
    <PaletteFrame
      label="Open document"
      placeholder="Open a document or folder…"
      query={query}
      setQuery={setQuery}
      items={items}
      emptyText="No documents yet."
      footer={
        <>
          <span>
            <kbd className="kbd">↑↓</kbd> to navigate
          </span>
          <span>
            <kbd className="kbd">Enter</kbd> to open
          </span>
        </>
      }
    />
  );
}

export function AiProviderPicker() {
  const [query, setQuery] = useState('');
  const ai = useAiSettings();
  const items = searchProviders(query).map<Item>(({ id, via }) => {
    const p = providerInfo(id);
    const current = id === ai.provider;
    const hasKey = id !== 'local' && !!(current ? ai.key : ai.saved[id]?.key)?.trim();
    return {
      key: id,
      group: query.trim() ? undefined : p.group,
      icon: id === 'local' ? <Laptop /> : <Cloud />,
      title: p.label,
      subtitle: via ? `Includes ${via}` : p.about,
      hint: (hasKey || current) && (
        <span className="flex shrink-0 items-center gap-1.5 text-xs text-steel">
          {hasKey && 'Key added'}
          {current && (
            <>
              <Check size={14} aria-hidden />
              <span className="sr-only">Selected</span>
            </>
          )}
        </span>
      ),
      run: () => ai.update({ provider: id }),
    };
  });
  return (
    <PaletteFrame
      label="Choose AI provider"
      placeholder="Search, like Gemini or Kimi…"
      query={query}
      setQuery={setQuery}
      items={items}
      start={Math.max(
        0,
        items.findIndex((i) => i.key === ai.provider),
      )}
      emptyText="No match. OpenRouter reaches most other models with one key."
    />
  );
}
