import { useState, type CSSProperties, type ReactNode } from 'react';
import { CircleDot } from 'lucide-react';
import type { DocRow } from '@/app/doc-edits';
import { ws } from '@/app/app-store';
import { FileIcon } from '../components/FileIcon';
import { openMenu } from '../components/Menu';
import { entryMenu } from '../entry-menu';
import { dueLabel, dueTone } from './due';

/** A document dragged by its id; the calendar takes it too. */
export const DOC_DRAG = 'application/x-mydoc-doc';
/** Cards drawn per column before "Show more". */
const PAGE = 50;

export interface BoardColumn {
  /** The status as documents write it; '' for none. */
  status: string;
  kind?: string;
  rows: DocRow[];
}

/** Documents as cards, a column per status. Dropping a card in a column changes its status. */
export function BoardView({
  columns,
  open,
  onOpen,
  onStatusMenu,
  onMove,
}: {
  columns: BoardColumn[];
  /** The document shown beside the board. */
  open?: string;
  onOpen(r: DocRow, el: HTMLElement): void;
  onStatusMenu(el: HTMLElement, r: DocRow): void;
  onMove(r: DocRow, status: string): void;
}) {
  const card = (r: DocRow, kind?: string) => (
    <li
      key={r.id}
      className={`board-card ${open === r.id ? 'is-on' : ''}`}
      draggable={r.editable}
      onDragStart={(e) => {
        e.dataTransfer.setData(DOC_DRAG, r.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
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
      <div className="flex items-start gap-1">
        <button
          type="button"
          className="board-name"
          title={r.folder ? `${r.folder}/${r.name}` : r.name}
          onClick={(e) => onOpen(r, e.currentTarget)}
        >
          <FileIcon
            entry={{ kind: 'file', name: `${r.name}.md`, id: r.id }}
            className="mt-0.5 shrink-0 text-steel"
          />
          <span className="min-w-0 break-words">{r.name}</span>
        </button>
        <button
          type="button"
          className="icon-btn -mt-1 -mr-1 shrink-0"
          aria-label={`Status: ${r.status || 'none'}. Change for ${r.name}`}
          title={r.editable ? 'Change status' : "This document's front matter can't be read"}
          aria-haspopup="menu"
          disabled={!r.editable}
          onClick={(e) => onStatusMenu(e.currentTarget, r)}
        >
          <CircleDot size={15} />
        </button>
      </div>
      {(r.due || r.tags.length > 0 || r.total > 0) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-steel">
          {r.due && (
            <span data-tone={kind === 'done' ? undefined : dueTone(r.due)}>{dueLabel(r.due)}</span>
          )}
          {r.tags.slice(0, 2).map((t) => (
            <span key={t} className="tag-chip min-w-0">
              <span className="truncate">{t}</span>
            </span>
          ))}
          {r.total > 0 && (
            <span
              className="doc-progress !px-0 !text-[12.5px]"
              role="img"
              aria-label={`${r.done} of ${r.total} tasks done`}
            >
              <i style={{ '--done': `${(r.done / r.total) * 100}%` } as CSSProperties} />
              {r.done}/{r.total}
            </span>
          )}
        </div>
      )}
    </li>
  );

  return (
    <BoardColumns
      drag={DOC_DRAG}
      columns={columns.map(({ status, kind, rows }) => ({
        key: status.toLowerCase(),
        title: status || 'No status',
        kind,
        items: rows,
      }))}
      card={(r, c) => card(r, c.kind)}
      onDrop={(id, c) => {
        const row = columns.flatMap((x) => x.rows).find((r) => r.id === id);
        if (row) onMove(row, columns.find((x) => x.status.toLowerCase() === c.key)!.status);
      }}
    />
  );
}

interface Column<T> {
  key: string;
  title: string;
  kind?: string;
  items: T[];
}

/** Columns of cards. `onDrop` gets what the card put in `drag`, and the column it landed in. */
export function BoardColumns<T>({
  columns,
  drag,
  card,
  onDrop,
}: {
  columns: Column<T>[];
  drag: string;
  card(item: T, column: Column<T>): ReactNode;
  onDrop(dragged: string, column: Column<T>): void;
}) {
  const [over, setOver] = useState<string | null>(null);
  const [limits, setLimits] = useState<Record<string, number>>({});
  return (
    <div
      className="board"
      role="group"
      aria-label="Board"
      tabIndex={-1}
      onDragEnd={() => setOver(null)}
    >
      {columns.map((c) => {
        const { key, title, kind, items } = c;
        const limit = limits[key] ?? PAGE;
        return (
          <section
            key={key}
            aria-label={title}
            className={`board-column ${over === key ? 'is-over' : ''}`}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(drag)) return;
              e.preventDefault();
              setOver(key);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
            }}
            onDrop={(e) => {
              setOver(null);
              const dragged = e.dataTransfer.getData(drag);
              if (!dragged) return;
              e.preventDefault();
              onDrop(dragged, c);
            }}
          >
            <h2 className="flex items-center gap-2 px-1 pb-2 text-[14px]">
              <span className="status-tag" data-kind={kind}>
                {title}
              </span>
              <span className="text-steel">{items.length.toLocaleString()}</span>
            </h2>
            <ul className="space-y-2">{items.slice(0, limit).map((i) => card(i, c))}</ul>
            {items.length > limit && (
              <button
                type="button"
                className="btn btn-ghost mt-2 w-full"
                onClick={() => setLimits((l) => ({ ...l, [key]: limit + 200 }))}
              >
                Show more ({(items.length - limit).toLocaleString()})
              </button>
            )}
            {!items.length && <p className="px-1 text-caption text-stone">Nothing here</p>}
          </section>
        );
      })}
    </div>
  );
}
