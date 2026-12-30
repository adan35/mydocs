import { useDeferredValue, useMemo, useState } from 'react';
import { CalendarPlus, ChevronLeft, ChevronRight, NotebookPen, Square } from 'lucide-react';
import {
  setDocProperty,
  setTaskDue,
  useDocRows,
  useTasks,
  type DocRow,
  type DocTask,
} from '@/app/doc-edits';
import { dailyNotes, openDailyNote } from '@/app/actions';
import { addDays, addMonths } from '@/domain/repeat';
import { isoDate } from '@/domain/templates';
import { FileIcon } from '../components/FileIcon';
import { useLayout } from '../hooks';
import { DOC_DRAG } from './BoardView';
import { Page } from '../components/Page';
import { DocPeek, usePeek } from './DocPeek';
import { atNoon, dueLabel, openDueMenu } from './due';
import { tone } from './TableView';
import { Filter } from '../components/Filter';
import { TASK_DRAG } from './TasksView';
import './table-tasks.css';

/** Items shown in a day before "+3 more". */
const PER_DAY = 3;

type Item = { key: string; title: string; quiet?: boolean } & (
  { row: DocRow; task?: undefined } | { row?: undefined; task: DocTask }
);

const isDone = (r: DocRow) => tone(r.status) === 'done';

/** The Calendar page: everything with a due date, a month at a time. */
export function CalendarView() {
  const all = useDocRows();
  const [query, setQuery] = useState('');
  const q = useDeferredValue(query).trim().toLowerCase();
  const { peek, toggle, close } = usePeek();
  const rows = useMemo(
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
  return (
    <div className="flex h-full min-h-0">
      <div className="min-w-0 flex-1">
        <Page
          wide
          title="Calendar"
          subtitle="Tasks and documents on the day they are due"
          actions={<Filter value={query} onChange={setQuery} label="Filter calendar" />}
        >
          <Month
            rows={rows}
            query={q}
            onOpen={toggle}
            onDue={(r, due) =>
              void setDocProperty(
                r,
                'due',
                due,
                due ? `${r.name} is due ${dueLabel(due)}` : 'Date removed',
              )
            }
          />
        </Page>
      </div>
      {peek && <DocPeek peek={peek} onClose={close} />}
    </div>
  );
}

/** Documents and open tasks on the day they are due, with the daily notes there are. */
function Month({
  rows,
  query,
  onOpen,
  onDue,
}: {
  rows: DocRow[];
  query: string;
  onOpen(at: { id: string; line?: number }, el: HTMLElement): void;
  onDue(r: DocRow, due: string): void;
}) {
  const { phone } = useLayout();
  const tasks = useTasks();
  const today = isoDate();
  const [month, setMonth] = useState(() => `${today.slice(0, 7)}-01`);
  const [day, setDay] = useState(today);
  const [over, setOver] = useState('');

  const days = useMemo(() => {
    // Weeks start on Monday, as in the due menu.
    const first = addDays(month, -((atNoon(month).getDay() + 6) % 7));
    const out: string[] = [];
    const after = addMonths(month, 1);
    for (let d = first; d < after || out.length % 7; d = addDays(d, 1)) out.push(d);
    return out;
  }, [month]);
  const byDay = useMemo(() => {
    const m = new Map<string, Item[]>();
    const add = (due: string, item: Item) => {
      const list = m.get(due);
      if (list) list.push(item);
      else m.set(due, [item]);
    };
    for (const row of rows)
      if (row.due) add(row.due, { key: row.id, title: row.name, quiet: isDone(row), row });
    for (const task of tasks)
      if (
        task.due &&
        !task.done &&
        (!query || `${task.title} ${task.docName}`.toLowerCase().includes(query))
      )
        add(task.due, { key: task.key, title: task.title, task });
    return m;
  }, [rows, tasks, query]);
  const notes = dailyNotes();

  const move = (item: Item, to: string) => {
    if (to === (item.row ?? item.task).due) return;
    if (item.row) onDue(item.row, to);
    else void setTaskDue(item.task, to, to ? `Moved to ${dueLabel(to)}` : 'Date removed');
  };
  const show = (to: string) => {
    setMonth(`${to.slice(0, 7)}-01`);
    setDay(to);
  };
  const openItem = (i: Item, el: HTMLElement) =>
    onOpen(i.row ? { id: i.row.id } : { id: i.task.docId, line: i.task.line }, el);
  const icon = (i: Item, size: number) =>
    i.row ? (
      <FileIcon
        entry={{ kind: 'file', name: `${i.row.name}.md`, id: i.row.id }}
        size={size}
        className="shrink-0 text-steel"
      />
    ) : (
      <Square size={size} aria-hidden className="shrink-0 text-steel" />
    );
  const long = (d: string) =>
    atNoon(d).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  const agenda = byDay.get(day) ?? [];
  return (
    <div>
      <div className="mb-3 flex items-center gap-1">
        <h2 className="mr-auto text-[17px] font-semibold text-ink" aria-live="polite">
          {atNoon(month).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </h2>
        <button
          type="button"
          className="icon-btn"
          aria-label="Previous month"
          onClick={() => show(addMonths(month, -1))}
        >
          <ChevronLeft size={18} />
        </button>
        <button type="button" className="btn btn-secondary h-8" onClick={() => show(today)}>
          Today
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Next month"
          onClick={() => show(addMonths(month, 1))}
        >
          <ChevronRight size={18} />
        </button>
      </div>
      <div className="calendar card">
        {days.slice(0, 7).map((d) => (
          <div key={d} className="calendar-head" aria-hidden>
            {atNoon(d).toLocaleDateString(undefined, { weekday: 'short' })}
          </div>
        ))}
        {days.map((d) => {
          const items = byDay.get(d) ?? [];
          const count = `${items.length} due${notes.has(d) ? ', daily note' : ''}`;
          return (
            <div
              key={d}
              className={`calendar-day ${over === d ? 'is-over' : ''}`}
              data-out={d.slice(0, 7) !== month.slice(0, 7) || undefined}
              data-on={d === day || undefined}
              data-testid={`day-${d}`}
              onClick={() => setDay(d)}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.some((t) => t === DOC_DRAG || t === TASK_DRAG)) return;
                e.preventDefault();
                setOver(d);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver('');
              }}
              onDrop={(e) => {
                setOver('');
                const key = e.dataTransfer.getData(DOC_DRAG) || e.dataTransfer.getData(TASK_DRAG);
                const item = [...byDay.values()].flat().find((i) => i.key === key);
                if (!item) return;
                e.preventDefault();
                move(item, d);
              }}
            >
              <button
                type="button"
                className="calendar-date"
                aria-pressed={d === day}
                aria-current={d === today ? 'date' : undefined}
                aria-label={`${long(d)}, ${count}`}
                onClick={() => setDay(d)}
              >
                {Number(d.slice(8))}
                {notes.has(d) && <i aria-hidden title="Daily note" />}
              </button>
              {phone ? (
                <span className="calendar-dots" aria-hidden>
                  {items.slice(0, 4).map((i) => (
                    <u key={i.key} />
                  ))}
                </span>
              ) : (
                <>
                  {items.slice(0, PER_DAY).map((i) => (
                    <button
                      key={i.key}
                      type="button"
                      className={`calendar-item ${i.quiet ? 'cell-quiet' : ''}`}
                      title={i.title}
                      draggable={i.row ? i.row.editable : true}
                      onDragStart={(e) => {
                        e.dataTransfer.setData(i.row ? DOC_DRAG : TASK_DRAG, i.key);
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                      onDragEnd={() => setOver('')}
                      onClick={(e) => openItem(i, e.currentTarget)}
                    >
                      {icon(i, 13)}
                      <span className="truncate">{i.title}</span>
                    </button>
                  ))}
                  {items.length > PER_DAY && (
                    <span className="px-1.5 text-[12px] text-steel">
                      +{items.length - PER_DAY} more
                    </span>
                  )}
                </>
              )}
            </div>
          );
        })}
      </div>

      <section className="mt-5" aria-label={long(day)}>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h2 className="mr-auto text-[15px] font-semibold text-ink">{long(day)}</h2>
          <button
            type="button"
            className="btn btn-secondary h-8"
            onClick={() => void openDailyNote(day)}
          >
            {notes.has(day) ? <NotebookPen size={15} /> : <CalendarPlus size={15} />}
            {notes.has(day) ? 'Open daily note' : 'Create daily note'}
          </button>
        </div>
        {agenda.length ? (
          <ul className="task-list">
            {agenda.map((i) => (
              <li key={i.key} className="flex min-h-12 items-center gap-1 px-2">
                <button
                  type="button"
                  className="name-btn min-w-0 flex-1"
                  onClick={(e) => openItem(i, e.currentTarget)}
                >
                  {icon(i, 16)}
                  <span className="truncate">{i.title}</span>
                  {i.task && (
                    <span className="ml-auto max-w-[40%] shrink-0 truncate text-caption font-normal text-steel">
                      {i.task.docName}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  className="due-btn"
                  disabled={i.row && !i.row.editable}
                  aria-label={`Change the date of ${i.title}`}
                  onClick={(e) => openDueMenu(e.currentTarget, day, (to) => move(i, to))}
                >
                  Move
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[14px] text-steel">Nothing is due on this day.</p>
        )}
      </section>
    </div>
  );
}
