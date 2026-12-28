import {
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import { ArrowDown, ArrowUp, CalendarDays, Rows3, SquareKanban, Table2 } from 'lucide-react';
import { setDocProperty, toggleDocTag, useDocRows, type DocRow } from '@/app/doc-edits';
import { dialogs } from '@/app/dialog-store';
import { prefs } from '@/app/prefs';
import { session, ws } from '@/app/app-store';
import { asDate } from '@/domain/properties';
import { isValidTag, normalizeTag } from '@/domain/tags';
import { openMenu, openMenuAt } from '../components/Menu';
import { EmptyState, Page } from '../components/Page';
import { entryMenu } from '../entry-menu';
import { relativeTime, useLayout } from '../hooks';
import { DocPeek, usePeek } from './DocPeek';
import { dueLabel, dueTone, openDueMenu } from './due';
import { navigate, type TableMode } from '@/app/router';
import { FileIcon } from '../components/FileIcon';
import { BoardView, type BoardColumn } from './BoardView';
import { CalendarView } from './CalendarView';
import { Filter, onListKey } from './TasksView';
import './table-tasks.css';

const COLUMNS = [
  ['name', 'Name'],
  ['status', 'Status'],
  ['tags', 'Tags'],
  ['due', 'Due'],
  ['tasks', 'Tasks'],
  ['folder', 'Folder'],
  ['edited', 'Edited'],
] as const;
type Column = (typeof COLUMNS)[number][0];
type GroupBy = 'none' | 'status' | 'folder';
const GROUPS: Record<GroupBy, string> = { none: 'None', status: 'Status', folder: 'Folder' };
const MODES: { id: TableMode; label: string; icon: React.ReactNode }[] = [
  { id: 'table', label: 'Table', icon: <Table2 size={14} aria-hidden /> },
  { id: 'board', label: 'Board', icon: <SquareKanban size={14} aria-hidden /> },
  { id: 'calendar', label: 'Calendar', icon: <CalendarDays size={14} aria-hidden /> },
];
interface TableState {
  mode: TableMode;
  sort: Column;
  dir: 1 | -1;
  group: GroupBy;
}
const VIEW_KEY = 'mydoc:table-view';
const STATUSES = ['Idea', 'In progress', 'Waiting', 'Done'];
/** Status filters offered above the table, most used first. */
const MAX_CHIPS = 6;

/** Statuses are free text in the file; the color follows the words people commonly use. */
function tone(status: string) {
  const s = status.toLowerCase();
  if (/\b(done|complete|completed|finished|published|closed)\b/.test(s)) return 'done';
  if (/\b(wait|waiting|hold|blocked|review|paused)\b/.test(s)) return 'wait';
  if (/\b(progress|doing|active|started|ongoing)\b/.test(s)) return 'progress';
  return undefined;
}

function rank(status: string): string {
  const i = STATUSES.findIndex((s) => s.toLowerCase() === status.toLowerCase());
  return `${i < 0 ? 8 : i}${status.toLowerCase()}`;
}

const VALUE: Record<Column, (r: DocRow) => string | number | null> = {
  name: (r) => r.name.toLowerCase(),
  status: (r) => (r.status ? rank(r.status) : null),
  tags: (r) => r.tags[0] ?? null,
  due: (r) => asDate(r.due),
  tasks: (r) => (r.total ? r.done / r.total : null),
  folder: (r) => r.folder.toLowerCase(),
  edited: (r) => r.updatedAt,
};
const text = new Intl.Collator(undefined, { numeric: true });

/** Rows without a value stay last, whichever way the column is sorted. */
function sortRows(rows: DocRow[], sort: Column, dir: 1 | -1): DocRow[] {
  return rows
    .map((r) => ({ r, v: VALUE[sort](r) }))
    .sort((a, b) => {
      if (a.v === null || b.v === null)
        return Number(a.v === null) - Number(b.v === null) || b.r.updatedAt - a.r.updatedAt;
      const c = typeof a.v === 'number' ? a.v - (b.v as number) : text.compare(a.v, String(b.v));
      return c * dir || b.r.updatedAt - a.r.updatedAt;
    })
    .map((x) => x.r);
}

/** `index` counts from the header row, as `aria-rowindex` does. */
type Item = { key: string; index: number; top: number } & (
  { row: DocRow } | { row?: undefined; title: string; count: number }
);

const isDone = (r: DocRow) => tone(r.status) === 'done';

export function TableView({ mode: asked }: { mode?: TableMode }) {
  const all = useDocRows();
  const { phone } = useLayout();
  const [query, setQuery] = useState('');
  const q = useDeferredValue(query).trim().toLowerCase();
  const [status, setStatus] = useState('');
  const [view, setView] = useState<TableState>(() => ({
    sort: 'edited',
    dir: -1,
    group: 'none',
    mode: 'table',
    ...prefs.get<Partial<TableState>>(VIEW_KEY, {}),
  }));
  const update = (patch: Partial<TableState>) => {
    const next = { ...view, ...patch };
    prefs.set(VIEW_KEY, next);
    setView(next);
  };
  const mode = asked ?? view.mode;
  useEffect(() => {
    if (mode !== view.mode) update({ mode });
  });
  const { peek, toggle, close } = usePeek();

  const found = useMemo(
    () =>
      q
        ? all.filter((r) =>
            [r.name, r.folder, r.status, ...r.tags.map((t) => `#${t}`)]
              .join(' ')
              .toLowerCase()
              .includes(q),
          )
        : all,
    [all, q],
  );
  // Statuses in use, counted together whatever their case.
  const inUse = useMemo(() => {
    const m = new Map<string, { name: string; count: number }>();
    for (const r of all) if (r.status) m.set(r.status.toLowerCase(), { name: r.status, count: 0 });
    for (const r of found) {
      const s = m.get(r.status.toLowerCase());
      if (s) s.count++;
    }
    return m;
  }, [all, found]);
  // On the board every status has its column already.
  const active = mode !== 'board' && inUse.has(status) ? status : '';
  const rows = useMemo(
    () =>
      sortRows(
        active ? found.filter((r) => r.status.toLowerCase() === active) : found,
        view.sort,
        view.dir,
      ),
    [found, active, view.sort, view.dir],
  );
  const { items, height } = useMemo(
    () => layout(rows, view.group, phone ? 104 : 46),
    [rows, view.group, phone],
  );
  const body = useRef<HTMLDivElement>(null);
  const range = useVisible(body);
  const visible = items.filter((i) => i.top > range.top - 700 && i.top < range.bottom + 700);

  const chips = [...inUse.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, MAX_CHIPS)
    .sort((a, b) => rank(a[1].name).localeCompare(rank(b[1].name)));

  const columns = useMemo<BoardColumn[]>(() => {
    if (mode !== 'board') return [];
    const all = new Map<string, BoardColumn>();
    const names = [...STATUSES.map((s) => inUse.get(s.toLowerCase())?.name ?? s)];
    for (const [key, s] of inUse)
      if (!names.some((n) => n.toLowerCase() === key)) names.push(s.name);
    names.sort((a, b) => rank(a).localeCompare(rank(b)));
    for (const status of [...names, ''])
      all.set(status.toLowerCase(), { status, kind: tone(status), rows: [] });
    for (const r of rows) all.get(r.status.toLowerCase())!.rows.push(r);
    return [...all.values()];
  }, [mode, inUse, rows]);

  const setProp = (r: DocRow, key: 'status' | 'due', value: string, message: string) => {
    if (value !== r[key]) void setDocProperty(r, key, value, message);
  };
  const setStatusOf = (r: DocRow, s: string) =>
    setProp(r, 'status', s, s ? `${r.name} is now ${s}` : 'Status removed');
  const setDueOf = (r: DocRow, due: string) =>
    setProp(r, 'due', due, due ? `${r.name} is due ${dueLabel(due)}` : 'Date removed');
  const statusMenu = (el: HTMLElement, r: DocRow) => {
    const names = [...STATUSES];
    for (const s of inUse.values())
      if (!names.some((n) => n.toLowerCase() === s.name.toLowerCase())) names.push(s.name);
    const pick = (s: string) => setStatusOf(r, s);
    openMenuAt(
      el,
      [
        ...names.slice(0, 12).map((s) => ({
          label: s,
          checked: s.toLowerCase() === r.status.toLowerCase(),
          onSelect: () => pick(s),
        })),
        'separator',
        {
          label: 'Other…',
          onSelect: () =>
            void dialogs
              .prompt({
                title: 'Status',
                label: 'Status',
                initial: r.status,
                confirmLabel: 'Set',
                validate: (v) => (v.trim() ? null : 'Type a status.'),
              })
              .then((v) => v && pick(v)),
        },
        ...(r.status ? [{ label: 'No status', onSelect: () => pick('') }] : []),
      ],
      'Status',
    );
  };
  const tagMenu = (el: HTMLElement, r: DocRow) => {
    const common = session()
      .knowledge.allTags(ws().tree)
      .sort((a, b) => b.count - a.count)
      .map((t) => t.tag)
      .filter((t) => !r.tags.includes(t))
      .slice(0, 8);
    openMenuAt(
      el,
      [
        ...[...r.tags, ...common].map((t) => ({
          label: `#${t}`,
          checked: r.tags.includes(t),
          onSelect: () => void toggleDocTag(r, t),
        })),
        'separator',
        {
          label: 'New tag…',
          onSelect: () =>
            void dialogs
              .prompt({
                title: 'Add tag',
                label: 'Tag',
                confirmLabel: 'Add',
                validate: (v) =>
                  isValidTag(normalizeTag(v)) ? null : 'Tags can use letters, numbers, -, _ and /.',
              })
              .then((v) => v && !r.tags.includes(normalizeTag(v)) && void toggleDocTag(r, v)),
        },
      ],
      'Tags',
    );
  };

  const cell = (r: DocRow, label: string, open: (el: HTMLElement) => void) => ({
    type: 'button' as const,
    className: 'cell-btn',
    'aria-label': label,
    disabled: !r.editable,
    title: r.editable
      ? undefined
      : "This document's front matter can't be read, so it can't be changed here.",
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => open(e.currentTarget),
  });

  return (
    <div className="flex h-full min-h-0">
      <div className="min-w-0 flex-1">
        <Page
          wide
          title={MODES.find((m) => m.id === mode)!.label}
          subtitle={
            rows.length === all.length
              ? `${all.length} ${all.length === 1 ? 'document' : 'documents'}`
              : `${rows.length} of ${all.length} documents`
          }
          actions={
            <div role="group" aria-label="View" className="segmented">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="tap segment px-2.5"
                  aria-pressed={mode === m.id}
                  onClick={() => navigate({ name: 'table', view: m.id }, { replace: true })}
                >
                  {m.icon} {m.label}
                </button>
              ))}
            </div>
          }
        >
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <Filter value={query} onChange={setQuery} label="Filter documents" />
            <div
              className="flex min-w-0 flex-wrap gap-2 max-sm:order-3 max-sm:w-full"
              role="group"
              aria-label="Status"
            >
              {(mode === 'board' ? [] : chips).map(([key, s]) => (
                <button
                  key={key}
                  type="button"
                  className="note-pill"
                  aria-pressed={active === key}
                  onClick={() => setStatus(active === key ? '' : key)}
                >
                  {s.name} <span className="opacity-75">{s.count}</span>
                </button>
              ))}
            </div>
            {mode === 'table' && (
              <button
                type="button"
                className="btn btn-secondary ml-auto"
                aria-haspopup="menu"
                onClick={(e) =>
                  openMenuAt(
                    e.currentTarget,
                    (Object.keys(GROUPS) as GroupBy[]).map((g) => ({
                      label: GROUPS[g],
                      checked: view.group === g,
                      onSelect: () => update({ group: g }),
                    })),
                    'Group by',
                  )
                }
              >
                <Rows3 size={16} aria-hidden /> Group: {GROUPS[view.group]}
              </button>
            )}
          </div>

          {mode === 'calendar' ? (
            <CalendarView rows={rows} query={q} isDone={isDone} onOpen={toggle} onDue={setDueOf} />
          ) : rows.length === 0 ? (
            <EmptyState
              icon={<Table2 />}
              title={all.length ? 'No documents match' : 'No documents yet'}
            >
              {all.length
                ? `Clear the filter to see all ${all.length}.`
                : 'Every Markdown document you make or import is listed here.'}
            </EmptyState>
          ) : mode === 'board' ? (
            <BoardView
              columns={columns}
              open={peek?.id}
              onOpen={(r, el) => toggle({ id: r.id }, el)}
              onStatusMenu={statusMenu}
              onMove={setStatusOf}
            />
          ) : (
            <div className="card doc-table">
              <div role="table" aria-label="Documents" aria-rowcount={items.length + 1}>
                <div role="row" className="doc-head doc-cols">
                  {COLUMNS.map(([id, label]) => {
                    const on = view.sort === id;
                    return (
                      <div
                        key={id}
                        role="columnheader"
                        className={`col-${id}`}
                        aria-sort={on ? (view.dir > 0 ? 'ascending' : 'descending') : undefined}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            update({
                              sort: id,
                              dir: on ? (view.dir > 0 ? -1 : 1) : id === 'edited' ? -1 : 1,
                            })
                          }
                        >
                          {label}
                          <span className={on ? '' : 'is-off'} aria-hidden>
                            {on && view.dir < 0 ? <ArrowDown size={14} /> : <ArrowUp size={14} />}
                          </span>
                        </button>
                      </div>
                    );
                  })}
                </div>
                <div
                  ref={body}
                  role="rowgroup"
                  className="relative"
                  style={{ height }}
                  onKeyDown={onListKey}
                >
                  {visible.map((i) => {
                    const style: CSSProperties = { transform: `translateY(${i.top}px)` };
                    if (!i.row)
                      return (
                        <div
                          key={i.key}
                          role="row"
                          aria-rowindex={i.index}
                          className="doc-group"
                          style={style}
                        >
                          <span role="cell">
                            {i.title} <span>{i.count}</span>
                          </span>
                        </div>
                      );
                    const r = i.row;
                    const kind = tone(r.status);
                    return (
                      <div
                        key={i.key}
                        role="row"
                        aria-rowindex={i.index}
                        className={`doc-row doc-cols ${peek?.id === r.id ? 'is-on' : ''}`}
                        style={style}
                        onContextMenu={(e) => {
                          const entry = ws().get(r.id);
                          if (!entry) return;
                          e.preventDefault();
                          openMenu({
                            items: entryMenu(entry),
                            at: { x: e.clientX, y: e.clientY },
                            label: entry.name,
                          });
                        }}
                      >
                        <div role="cell" className="col-name">
                          <button
                            type="button"
                            className="name-btn"
                            data-nav
                            title={r.folder ? `${r.folder}/${r.name}` : r.name}
                            onClick={(e) => toggle({ id: r.id }, e.currentTarget)}
                          >
                            <FileIcon
                              entry={{ kind: 'file', name: `${r.name}.md`, id: r.id }}
                              className="shrink-0 text-steel"
                            />
                            <span className="truncate">{r.name}</span>
                          </button>
                        </div>
                        <div role="cell" className="col-status">
                          <button
                            {...cell(r, `Status: ${r.status || 'none'}. Change`, (el) =>
                              statusMenu(el, r),
                            )}
                          >
                            {r.status ? (
                              <span className="status-tag" data-kind={kind}>
                                {r.status}
                              </span>
                            ) : (
                              <span className="cell-empty">Add status</span>
                            )}
                          </button>
                        </div>
                        <div role="cell" className="col-tags">
                          <button
                            {...cell(r, `Tags: ${r.tags.join(', ') || 'none'}. Change`, (el) =>
                              tagMenu(el, r),
                            )}
                          >
                            {r.tags.slice(0, 2).map((t) => (
                              <span key={t} className="tag-chip">
                                <span className="truncate">{t}</span>
                              </span>
                            ))}
                            {r.tags.length > 2 && (
                              <span className="text-caption text-steel">+{r.tags.length - 2}</span>
                            )}
                            {!r.tags.length && <span className="cell-empty">Add tag</span>}
                          </button>
                        </div>
                        <div role="cell" className="col-due">
                          <button
                            {...cell(
                              r,
                              `Due: ${r.due ? dueLabel(r.due) : 'no date'}. Change`,
                              (el) => openDueMenu(el, r.due, (due) => setDueOf(r, due)),
                            )}
                            data-tone={kind === 'done' ? undefined : dueTone(r.due)}
                          >
                            {r.due ? (
                              <span className={`truncate ${kind === 'done' ? 'cell-quiet' : ''}`}>
                                {dueLabel(r.due)}
                              </span>
                            ) : (
                              <span className="cell-empty">Add date</span>
                            )}
                          </button>
                        </div>
                        <div role="cell" className="col-tasks">
                          {r.total > 0 && (
                            <span
                              className="doc-progress"
                              role="img"
                              aria-label={`${r.done} of ${r.total} tasks done`}
                            >
                              <i
                                style={
                                  { '--done': `${(r.done / r.total) * 100}%` } as CSSProperties
                                }
                              />
                              {r.done}/{r.total}
                            </span>
                          )}
                        </div>
                        <div role="cell" className="col-folder">
                          <span className="cell-text">{r.folder}</span>
                        </div>
                        <div role="cell" className="col-edited">
                          <span className="cell-text">{relativeTime(r.updatedAt)}</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </Page>
      </div>
      {peek && <DocPeek peek={peek} onClose={close} />}
    </div>
  );
}

const GROUP_HEIGHT = 40;

/** Places every row (and group title) so only the ones on screen need drawing. */
function layout(rows: DocRow[], group: GroupBy, rowHeight: number) {
  const items: Item[] = [];
  let top = 0;
  const add = (r: DocRow) => {
    items.push({ key: r.id, index: items.length + 2, top, row: r });
    top += rowHeight;
  };
  if (group === 'none') rows.forEach(add);
  else {
    const groups = new Map<string, DocRow[]>();
    for (const r of rows) {
      const k = r[group].toLowerCase();
      const g = groups.get(k);
      if (g) g.push(r);
      else groups.set(k, [r]);
    }
    const order = [...groups.entries()].sort(([a], [b]) =>
      // Without a status or folder comes last.
      !a || !b
        ? Number(!a) - Number(!b)
        : group === 'status'
          ? rank(a).localeCompare(rank(b))
          : text.compare(a, b),
    );
    for (const [k, g] of order) {
      const title = g[0]![group] || (group === 'status' ? 'No status' : 'Workspace root');
      items.push({ key: `group:${k}`, index: items.length + 2, top, title, count: g.length });
      top += GROUP_HEIGHT;
      g.forEach(add);
    }
  }
  return { items, height: top };
}

/** The part of `ref` inside its scrolling page, in the element's own pixels. */
function useVisible(ref: React.RefObject<HTMLElement | null>) {
  const [range, setRange] = useState({ top: 0, bottom: 1200 });
  const measure = useRef(() => {});
  measure.current = () => {
    const el = ref.current;
    const page = el?.closest('.scroll-area');
    if (!el || !page) return;
    const box = page.getBoundingClientRect();
    const top = Math.round(box.top - el.getBoundingClientRect().top);
    setRange((r) =>
      // Rows are drawn 700px past each edge, so small scrolls need no new render.
      Math.abs(r.top - top) < 200 && Math.abs(r.bottom - r.top - box.height) < 200
        ? r
        : { top, bottom: top + box.height },
    );
  };
  useLayoutEffect(() => measure.current());
  useEffect(() => {
    const run = () => measure.current();
    addEventListener('scroll', run, { capture: true, passive: true });
    addEventListener('resize', run);
    return () => {
      removeEventListener('scroll', run, { capture: true });
      removeEventListener('resize', run);
    };
  }, []);
  return range;
}
