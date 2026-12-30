import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  Check,
  ChevronRight,
  FileText,
  FolderKanban,
  MoreHorizontal,
  ListChecks,
  Plus,
  Repeat2,
  X,
} from 'lucide-react';
import { setTaskDue, setTaskRepeat, tickTask, useTasks, type DocTask } from '@/app/doc-edits';
import { prefs } from '@/app/prefs';
import { addTask, sameProject, useProjects } from '@/app/projects';
import { useApp, ws } from '@/app/app-store';
import { isoDate } from '@/domain/templates';
import { readTask } from '@/domain/when';
import { Filter } from '../components/Filter';
import { EmptyState, Page } from '../components/Page';
import { openMenuAt } from '../components/Menu';
import { DocPeek, usePeek } from './DocPeek';
import { projectItems, taskItems } from './task-menu';
import { atNoon, dayFrom, dueLabel, dueTone, openDueMenu } from './due';
import './table-tasks.css';

/** A task dragged by its key; the Board, Backlog and Calendar take it too. */
export const TASK_DRAG = 'application/x-mydoc-task';
const GROUP_KEY = 'mydoc:tasks-group';
/** The project the last task was added to. */
const PROJECT_KEY = 'mydoc:task-project';
/** Rows drawn per group, and groups drawn, before "Show more". */
const PAGE = 50;
/** How long a ticked task stays, so the tick is seen before the row leaves. */
const LINGER = 850;

type GroupBy = 'date' | 'document';
interface Group {
  id: string;
  title: string;
  note?: string;
  tasks: DocTask[];
}

export function TasksView() {
  const all = useTasks();
  const projects = useProjects();
  const session = useApp((s) => s.session);
  const [query, setQuery] = useState('');
  const q = useDeferredValue(query).trim().toLowerCase();
  const [by, setBy] = useState<GroupBy>(() => prefs.get<GroupBy>(GROUP_KEY, 'date'));
  const [day, setDay] = useState('');
  const [showDone, setShowDone] = useState(false);
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [over, setOver] = useState('');
  const { peek, toggle, close } = usePeek();
  const list = useRef<HTMLDivElement>(null);
  const timers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const running = timers.current;
    return () => running.forEach(clearTimeout);
  }, []);
  useGlide(list);

  const today = isoDate();
  const open = useMemo(() => all.filter((t) => !t.done || leaving.has(t.key)), [all, leaving]);
  const { groups, done } = useMemo(() => {
    const matches = (t: DocTask) => {
      if (day && t.due !== day) return false;
      if (!q) return true;
      const tags = session?.knowledge.tagsOf(t.docId).map((x) => `#${x}`) ?? [];
      return [t.title, t.docName, ws().tree.dirOf(t.docId), ...tags]
        .join(' ')
        .toLowerCase()
        .includes(q);
    };
    const when = (t: DocTask) => t.due || '9999-99-99';
    const shown = open
      .filter(matches)
      .sort((a, b) => (when(a) < when(b) ? -1 : when(a) > when(b) ? 1 : 0));
    return {
      groups: by === 'date' ? byDate(shown, today) : byDocument(shown),
      done: all.filter((t) => t.done && !leaving.has(t.key) && matches(t)),
    };
  }, [all, open, leaving, q, day, by, session, today]);
  const due = open.filter((t) => t.due === today).length;
  const late = open.filter((t) => t.due && t.due < today).length;

  const leave = (key: string, on: boolean) =>
    setLeaving((s) => {
      const next = new Set(s);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const tick = async (t: DocTask, el: HTMLElement) => {
    if (leaving.has(t.key)) return;
    if (t.done) return void tickTask(t);
    leave(t.key, true);
    if (!(await tickTask(t, () => leave(t.key, false)))) return leave(t.key, false);
    const timer = setTimeout(() => {
      timers.current.delete(timer);
      // Keep the keyboard in the list when the focused row goes.
      if (document.activeElement === el && !stepFocus(el, 1)) stepFocus(el, -1);
      leave(t.key, false);
    }, LINGER);
    timers.current.add(timer);
  };
  const plan = (t: DocTask, to: string) => {
    if (to !== t.due) void setTaskDue(t, to, to ? `Moved to ${dueLabel(to)}` : 'Date removed');
  };

  const row = (t: DocTask) => {
    const ticked = t.done || leaving.has(t.key);
    return (
      <li
        key={t.key}
        data-glide={t.key}
        className={`task-row ${peek?.id === t.docId && peek.line === t.line ? 'is-on' : ''} ${ticked ? 'is-done' : ''}`}
        draggable={!ticked}
        onDragStart={(e) => {
          e.dataTransfer.setData(TASK_DRAG, t.key);
          e.dataTransfer.effectAllowed = 'move';
        }}
        onDragEnd={() => setOver('')}
      >
        <button
          type="button"
          role="checkbox"
          aria-checked={ticked}
          aria-label={t.title}
          data-nav
          className="task-check"
          onClick={(e) => void tick(t, e.currentTarget)}
        >
          <span aria-hidden>
            <Check size={14} />
          </span>
        </button>
        <span className="task-title">
          <span>{t.title}</span>
        </span>
        {(by === 'date' || t.done) && (
          <button
            type="button"
            className="task-source"
            aria-label={`Show ${t.docName}`}
            onClick={(e) => toggle({ id: t.docId, line: t.line }, e.currentTarget)}
          >
            {t.listed ? <FolderKanban size={14} aria-hidden /> : <FileText size={14} aria-hidden />}
            <span className="truncate">{t.docName}</span>
          </button>
        )}
        <button
          type="button"
          className="due-btn task-due"
          data-tone={ticked ? undefined : dueTone(t.due)}
          data-empty={!t.due || undefined}
          aria-label={`Due: ${t.due ? dueLabel(t.due) : 'no date'}${t.repeat ? `, repeats ${t.repeat}` : ''}. Change`}
          title={t.repeat ? `Repeats ${t.repeat}` : undefined}
          onClick={(e) =>
            openDueMenu(e.currentTarget, t.due, (to) => plan(t, to), {
              current: t.repeat,
              onPick: (r) => r !== t.repeat && void setTaskRepeat(t, r),
            })
          }
        >
          {t.repeat && <Repeat2 size={14} aria-hidden />}
          {t.due ? dueLabel(t.due) : 'Add date'}
        </button>
        <button
          type="button"
          className="icon-btn task-options shrink-0"
          aria-label={`Options for ${t.title}`}
          aria-haspopup="menu"
          onClick={(e) => openMenuAt(e.currentTarget, taskItems(projects, t), 'Task')}
        >
          <MoreHorizontal size={16} />
        </button>
      </li>
    );
  };
  const rows = (id: string, tasks: DocTask[], label: string) => {
    const limit = limits[id] ?? PAGE;
    return (
      <>
        <ul className="task-list" aria-label={label}>
          {tasks.slice(0, limit).map(row)}
        </ul>
        {tasks.length > limit && (
          <button
            type="button"
            className="btn btn-ghost mt-1"
            onClick={() => setLimits((l) => ({ ...l, [id]: limit + 200 }))}
          >
            Show more ({tasks.length - limit})
          </button>
        )}
      </>
    );
  };

  return (
    <div className="flex h-full min-h-0">
      <div className="min-w-0 flex-1">
        <Page
          title="Tasks"
          subtitle={
            all.length
              ? `${open.length} open, ${due} due today${late ? `, ${late} overdue` : ''}`
              : undefined
          }
        >
          <QuickAdd day={day} onAdded={(due) => due !== day && setDay('')} />
          <div className="week" role="group" aria-label="Next seven days">
            {[0, 1, 2, 3, 4, 5, 6].map((n) => {
              const d = dayFrom(n);
              const count = open.filter((t) => t.due === d).length;
              return (
                <button
                  key={d}
                  type="button"
                  className={`day ${over === d ? 'is-over' : ''}`}
                  aria-pressed={day === d}
                  aria-label={`${dueLabel(d)}, ${count} ${count === 1 ? 'task' : 'tasks'}`}
                  onClick={() => setDay(day === d ? '' : d)}
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes(TASK_DRAG)) return;
                    e.preventDefault();
                    setOver(d);
                  }}
                  onDragLeave={() => setOver('')}
                  onDrop={(e) => {
                    const t = all.find((x) => x.key === e.dataTransfer.getData(TASK_DRAG));
                    setOver('');
                    if (!t) return;
                    e.preventDefault();
                    plan(t, d);
                  }}
                >
                  <span>
                    {n ? atNoon(d).toLocaleDateString(undefined, { weekday: 'short' }) : 'Today'}
                  </span>
                  <b>{atNoon(d).getDate()}</b>
                  <i aria-hidden>
                    {Array.from({ length: Math.min(count, 5) }, (_, i) => (
                      <u key={i} />
                    ))}
                  </i>
                </button>
              );
            })}
          </div>
          <div className="mb-5 flex flex-wrap items-center gap-2">
            <Filter value={query} onChange={setQuery} label="Filter tasks" />
            {day && (
              <button type="button" className="note-pill" aria-pressed onClick={() => setDay('')}>
                {dueLabel(day)} only <X size={14} aria-hidden />
              </button>
            )}
            <div className="segmented ml-auto" role="group" aria-label="Group tasks by">
              {(['date', 'document'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  className="segment"
                  aria-pressed={by === g}
                  onClick={() => {
                    prefs.set(GROUP_KEY, g);
                    setBy(g);
                  }}
                >
                  {g === 'date' ? 'Date' : 'Document'}
                </button>
              ))}
            </div>
          </div>
          <div ref={list} onKeyDown={onListKey}>
            {groups.slice(0, limits.groups ?? PAGE).map((g) => (
              <section key={g.id} className="mb-6">
                <h2 className="task-group" data-late={g.id === 'late' || undefined}>
                  {g.title} <span>{g.note ?? g.tasks.length}</span>
                </h2>
                {rows(g.id, g.tasks, g.title)}
              </section>
            ))}
            {groups.length > (limits.groups ?? PAGE) && (
              <button
                type="button"
                className="btn btn-ghost mb-4"
                onClick={() => setLimits((l) => ({ ...l, groups: (l.groups ?? PAGE) + 100 }))}
              >
                Show more documents ({groups.length - (limits.groups ?? PAGE)})
              </button>
            )}
            {!groups.length && (
              <EmptyState
                icon={<ListChecks />}
                title={q || day ? 'Nothing here' : all.length ? 'All done' : 'No tasks yet'}
              >
                {day
                  ? "No tasks on this day. Use a task's date to move it here."
                  : q
                    ? 'No open task matches the filter.'
                    : all.length
                      ? 'Every task in every document is ticked.'
                      : 'Add one above, or write "- [ ] something" in any document.'}
              </EmptyState>
            )}
            {done.length > 0 && (
              <>
                <button
                  type="button"
                  className="btn btn-ghost mt-2 mb-2"
                  aria-expanded={showDone}
                  onClick={() => setShowDone(!showDone)}
                >
                  <ChevronRight size={16} className={showDone ? 'rotate-90' : ''} aria-hidden />
                  Done ({done.length})
                </button>
                {showDone && rows('done', done, 'Done')}
              </>
            )}
          </div>
        </Page>
      </div>
      {peek && <DocPeek peek={peek} onClose={close} />}
    </div>
  );
}

function byDate(tasks: DocTask[], today: string): Group[] {
  const week = dayFrom(7);
  const groups: Group[] = [
    { id: 'late', title: 'Overdue', tasks: [] },
    { id: 'today', title: 'Today', tasks: [] },
    { id: 'week', title: 'Next 7 days', tasks: [] },
    { id: 'later', title: 'Later', tasks: [] },
    { id: 'none', title: 'No date', tasks: [] },
  ];
  for (const t of tasks) {
    groups[
      !t.due ? 4 : t.due < today ? 0 : t.due === today ? 1 : t.due <= week ? 2 : 3
    ]!.tasks.push(t);
  }
  return groups.filter((g) => g.tasks.length);
}

function byDocument(tasks: DocTask[]): Group[] {
  const groups = new Map<string, Group>();
  for (const t of tasks) {
    const g = groups.get(t.docId);
    if (g) g.tasks.push(t);
    else
      groups.set(t.docId, {
        id: t.docId,
        title: t.docName,
        note: ws().tree.dirOf(t.docId),
        tasks: [t],
      });
  }
  return [...groups.values()];
}

/**
 * The box that adds a task. With `sprint` it is planned there (0: the backlog) and has no date
 * unless given one. `project` is the one being looked at, if any.
 */
export function QuickAdd({
  day = '',
  sprint,
  project,
  onAdded,
}: {
  day?: string;
  sprint?: number;
  project?: string;
  onAdded?(due: string): void;
}) {
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const projects = useProjects();
  const [last, setLast] = useState(() => prefs.get(PROJECT_KEY, ''));
  useEffect(() => {
    if (project !== undefined) setLast(project);
  }, [project]);
  // One that is gone since is not made again by adding to it.
  const into = projects.find((p) => sameProject(p, last)) ?? '';
  const input = useRef<HTMLInputElement>(null);
  // A task added while looking at one day belongs to that day.
  useEffect(() => {
    setPicked(null);
    setRepeats(null);
  }, [day]);
  const [repeats, setRepeats] = useState<string | null>(null);
  // Dates typed at the end ("Pay rent friday every month"), until one is picked by hand.
  const typed = readTask(text, isoDate());
  const byHand = picked !== null || repeats !== null;
  const value = byHand ? text.trim() : typed.text;
  const due = picked ?? ((!byHand && typed.due) || day || (sprint === undefined ? isoDate() : ''));
  const repeat = byHand ? (repeats ?? '') : typed.repeat;
  return (
    <form
      className="card quick-add"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!value) return;
        prefs.set(PROJECT_KEY, into);
        setText('');
        setPicked(null);
        setRepeats(null);
        if (await addTask(value, due, repeat, sprint, into)) onAdded?.(due);
        else setText((t) => t || text);
      }}
    >
      <Plus size={18} className="shrink-0 text-steel" aria-hidden />
      <input
        ref={input}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={
          sprint === undefined
            ? 'Add a task, like: Pay rent friday every month'
            : sprint
              ? 'Add a task to this sprint'
              : 'Add a task to the backlog'
        }
        aria-label="New task"
        autoComplete="off"
      />
      <button
        type="button"
        className="due-btn quick-project"
        data-empty={!into || undefined}
        aria-haspopup="menu"
        aria-label={`Project: ${into || 'none'}. Change`}
        onClick={(e) =>
          openMenuAt(
            e.currentTarget,
            projectItems(projects, into, (name) => {
              setLast(name);
            }),
            'Add to project',
          )
        }
      >
        <FolderKanban size={15} className="shrink-0" aria-hidden />
        <span className="truncate">{into || 'No project'}</span>
      </button>
      <button
        type="button"
        className="due-btn"
        data-tone={dueTone(due)}
        data-empty={!due || undefined}
        aria-label={`Due: ${due ? dueLabel(due) : 'no date'}${repeat ? `, repeats ${repeat}` : ''}. Change`}
        onClick={(e) =>
          openDueMenu(
            e.currentTarget,
            due,
            (d) => {
              setPicked(d);
              setRepeats(repeat);
            },
            {
              current: repeat,
              onPick: (r) => {
                setPicked(due);
                setRepeats(r);
              },
            },
          )
        }
      >
        <CalendarDays size={15} aria-hidden /> {due ? dueLabel(due) : 'No date'}
        {repeat && (
          <>
            <Repeat2 size={14} aria-hidden /> {repeat}
          </>
        )}
      </button>
    </form>
  );
}

function stepFocus(from: Element, dir: 1 | -1): boolean {
  const all = [...document.querySelectorAll<HTMLElement>('[data-nav]')];
  const next = all[all.indexOf(from as HTMLElement) + dir];
  next?.focus();
  return !!next;
}

/** Up and Down move between the rows of a list whose main buttons carry `data-nav`. */
export function onListKey(e: React.KeyboardEvent) {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  if (!(e.target instanceof HTMLElement) || !e.target.matches('[data-nav]')) return;
  if (stepFocus(e.target, e.key === 'ArrowDown' ? 1 : -1)) e.preventDefault();
}

/** Rows that changed place slide there; new ones fade in. */
function useGlide(root: React.RefObject<HTMLElement | null>) {
  const last = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const base = el.getBoundingClientRect().top;
    const tops = new Map<string, number>();
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const row of el.querySelectorAll<HTMLElement>('[data-glide]')) {
      const key = row.dataset.glide!;
      const top = row.getBoundingClientRect().top - base;
      tops.set(key, top);
      const was = last.current.get(key);
      if (still || !last.current.size || was === top) continue;
      row.animate(
        was === undefined
          ? [{ opacity: 0 }, { opacity: 1 }]
          : [{ transform: `translateY(${was - top}px)` }, { transform: 'none' }],
        { duration: was === undefined ? 200 : 300, easing: 'cubic-bezier(.2,.8,.2,1)' },
      );
    }
    last.current = tops;
  });
}
