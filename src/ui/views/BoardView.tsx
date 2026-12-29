import { useState, type CSSProperties } from 'react';
import { CircleDot } from 'lucide-react';
import type { DocRow } from '@/app/doc-edits';
import { ws } from '@/app/app-store';
import { FileIcon } from '../components/FileIcon';
import { openMenu } from '../components/Menu';
import { entryMenu } from '../entry-menu';
import { dueLabel, dueTone } from './due';

/** Shared with the calendar: a document dragged by its id. */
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
  const [over, setOver] = useState<string | null>(null);
  const [limits, setLimits] = useState<Record<string, number>>({});

  const card = (r: DocRow, kind?: string) => (
    <li
      key={r.id}
      className={`board-card ${open === r.id ? 'is-on' : ''}`}
      draggable={r.editable}
      onDragStart={(e) => {
        e.dataTransfer.setData(DOC_DRAG, r.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      onDragEnd={() => setOver(null)}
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
    <div className="board" role="group" aria-label="Board" tabIndex={-1}>
      {columns.map(({ status, kind, rows }) => {
        const key = status.toLowerCase();
        const limit = limits[key] ?? PAGE;
        const title = status || 'No status';
        return (
          <section
            key={key}
            aria-label={title}
            className={`board-column ${over === key ? 'is-over' : ''}`}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes(DOC_DRAG)) return;
              e.preventDefault();
              setOver(key);
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
            }}
            onDrop={(e) => {
              setOver(null);
              const id = e.dataTransfer.getData(DOC_DRAG);
              const row = columns.flatMap((c) => c.rows).find((r) => r.id === id);
              if (!row) return;
              e.preventDefault();
              onMove(row, status);
            }}
          >
            <h2 className="flex items-center gap-2 px-1 pb-2 text-[14px]">
              <span className="status-tag" data-kind={kind}>
                {title}
              </span>
              <span className="text-steel">{rows.length.toLocaleString()}</span>
            </h2>
            <ul className="space-y-2">{rows.slice(0, limit).map((r) => card(r, kind))}</ul>
            {rows.length > limit && (
              <button
                type="button"
                className="btn btn-ghost mt-2 w-full"
                onClick={() => setLimits((l) => ({ ...l, [key]: limit + 200 }))}
              >
                Show more ({(rows.length - limit).toLocaleString()})
              </button>
            )}
            {!rows.length && <p className="px-1 text-caption text-stone">Nothing here</p>}
          </section>
        );
      })}
    </div>
  );
}
