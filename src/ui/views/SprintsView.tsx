import { useDeferredValue, useState, type CSSProperties, type ReactNode } from 'react';
import {
  ChevronDown,
  FileText,
  FolderKanban,
  Layers,
  MoreHorizontal,
  Plus,
  Repeat2,
  SquareKanban,
} from 'lucide-react';
import { setTaskDue, type DocTask } from '@/app/doc-edits';
import { dialogs } from '@/app/dialog-store';
import {
  deleteSprint,
  finishSprint,
  planTasks,
  renameSprint,
  reopenSprint,
  saveSprint,
  usePlanning,
  type Plan,
  type Planning,
} from '@/app/planning';
import { sameProject, useProjects } from '@/app/projects';
import { navigate } from '@/app/router';
import { currentSprint, LENGTHS, sprintEnd, type Sprint } from '@/domain/sprints';
import { addDays } from '@/domain/repeat';
import type { TaskState } from '@/domain/tasks';
import { isoDate } from '@/domain/templates';
import { openMenuAt, type MenuEntry } from '../components/Menu';
import { EmptyState, Page } from '../components/Page';
import { BoardColumns } from './BoardView';
import { DocPeek, usePeek } from './DocPeek';
import { projectItems, taskItems, type ProjectFilter } from './task-menu';
import { daysTo, dueLabel, dueTone, openDueMenu, sprintSpan } from './due';
import { Filter } from '../components/Filter';
import { QuickAdd, TASK_DRAG } from './TasksView';
import './table-tasks.css';

/** Rows drawn per list before "Show more". */
const PAGE = 50;

const COLUMNS: { key: string; title: string; kind?: string; state?: TaskState; done: boolean }[] = [
  { key: 'todo', title: 'To do', state: '', done: false },
  { key: 'doing', title: 'In progress', kind: 'progress', state: 'doing', done: false },
  { key: 'waiting', title: 'Waiting', kind: 'wait', state: 'waiting', done: false },
  { key: 'done', title: 'Done', kind: 'done', state: '', done: true },
];
const columnOf = (t: DocTask) => (t.done ? 'done' : t.state || 'todo');

const plural = (n: number, what: string) => `${n} ${what}${n === 1 ? '' : 's'}`;

/** "29 Dec to 4 Jan, 5 days left" */
function when(s: Sprint): string {
  if (!s.start) return 'No dates yet';
  const span = sprintSpan(s.start, s.end);
  // Named after its dates, as new ones are: no need to say them twice.
  const dates = s.name === span ? '' : `${span}, `;
  if (s.done) return `${dates}finished`;
  const toStart = daysTo(s.start);
  const toEnd = daysTo(s.end);
  if (toStart > 0) return `${dates}starts in ${plural(toStart, 'day')}`;
  if (toEnd < 0) return `${dates}ended ${plural(-toEnd, 'day')} ago`;
  return `${dates}${toEnd ? `${plural(toEnd + 1, 'day')} left` : 'last day'}`;
}

async function newSprint(p: Planning): Promise<number> {
  const today = isoDate();
  // It follows the last one, and is as long.
  const last = [...p.open, ...p.finished]
    .filter((s) => s.end)
    .sort((a, b) => (a.end < b.end ? 1 : -1))[0];
  const start = last && last.end >= today ? addDays(last.end, 1) : today;
  const length = LENGTHS.find((l) => last && sprintEnd(last.start, l.id) === last.end);
  const end = sprintEnd(start, length?.id ?? 'fortnight');
  const made = await dialogs.sprint(
    {
      id: p.nextId,
      name: sprintSpan(start, end),
      start,
      end,
      done: false,
    },
    true,
  );
  return made && (await saveSprint(made.id, made, p.docId)) ? made.id : 0;
}

async function editDates(p: Planning, s: Sprint) {
  const next = await dialogs.sprint(s, false);
  if (next) void renameSprint(p, s, next);
}

/** Sprints and the backlog, as places to move tasks to. */
function places(
  p: Planning,
  from: number,
  move: (sprint: number, name: string) => void,
): MenuEntry[] {
  return [
    ...p.open
      .filter((s) => s.id !== from)
      .map((s): MenuEntry => ({
        label: s.name,
        hint: s.start ? sprintSpan(s.start, s.end) : undefined,
        icon: <SquareKanban />,
        onSelect: () => move(s.id, s.name),
      })),
    ...(from
      ? [{ label: 'Backlog', icon: <Layers />, onSelect: () => move(0, 'the backlog') }]
      : []),
    {
      label: 'New sprint…',
      icon: <Plus />,
      onSelect: () => void newSprint(p).then((id) => id && move(id, 'the new sprint')),
    },
  ];
}

const moveTask = (t: DocTask) => (sprint: number, name: string) =>
  void planTasks([t], { sprint, state: t.state }, `Moved to ${name}`);

function openFinishMenu(el: HTMLElement, p: Planning, s: Sprint) {
  const left = (p.tasks.get(s.id) ?? []).filter((t) => !t.done).length;
  if (!left) return void finishSprint(p, s, 0);
  openMenuAt(
    el,
    [
      // Whatever project is shown: a sprint ends for all of them.
      {
        label: `${plural(left, 'unfinished task')} in this sprint go to:`,
        disabled: true,
        onSelect: () => {},
      },
      ...places(p, s.id, (to) => void finishSprint(p, s, to)),
    ],
    'Finish sprint',
  );
}

function openSprintMenu(el: HTMLElement, p: Planning, s: Sprint) {
  openMenuAt(
    el,
    [
      { label: 'Edit name and dates…', onSelect: () => void editDates(p, s) },
      {
        label: 'Delete sprint…',
        danger: true,
        onSelect: () =>
          void dialogs
            .confirm({
              title: `Delete ${s.name}?`,
              message: 'Its open tasks go back to the backlog. No task is deleted.',
              confirmLabel: 'Delete sprint',
              danger: true,
            })
            .then((yes) => yes && deleteSprint(p, s)),
      },
    ],
    s.name,
  );
}

function Progress({ tasks }: { tasks: DocTask[] }) {
  const done = tasks.filter((t) => t.done).length;
  if (!tasks.length) return null;
  return (
    <span className="doc-progress" role="img" aria-label={`${done} of ${tasks.length} tasks done`}>
      <i style={{ '--done': `${(done / tasks.length) * 100}%` } as CSSProperties} />
      {done}/{tasks.length}
    </span>
  );
}

/** The date of a task, which opens the menu to change it. */
function Due({ t, empty }: { t: DocTask; empty?: boolean }) {
  if (!t.due && !empty) return null;
  return (
    <button
      type="button"
      className="due-btn"
      data-tone={t.done ? undefined : dueTone(t.due)}
      data-empty={!t.due || undefined}
      aria-label={`Due: ${t.due ? dueLabel(t.due) : 'no date'}. Change for ${t.title}`}
      onClick={(e) =>
        openDueMenu(e.currentTarget, t.due, (to) => {
          if (to !== t.due) void setTaskDue(t, to, to ? `Due ${dueLabel(to)}` : 'Date removed');
        })
      }
    >
      {t.repeat && <Repeat2 size={14} aria-hidden />}
      {t.due ? dueLabel(t.due) : 'Add date'}
    </button>
  );
}

const dragProps = (t: DocTask) => ({
  draggable: true,
  onDragStart: (e: React.DragEvent) => {
    e.dataTransfer.setData(TASK_DRAG, t.key);
    e.dataTransfer.effectAllowed = 'move';
  },
});

/** Where a task is written, and its project when that is not the same thing. */
const source = (t: DocTask) => (t.project && !t.listed ? `${t.project} › ${t.docName}` : t.docName);

type Peeking = ReturnType<typeof usePeek>;

/** The project filter that the Board and the Backlog share. */
interface Only {
  projects: string[];
  /** The one project shown ('' for tasks without one), if not all. */
  name?: string;
  has(t: DocTask): boolean;
  button: ReactNode;
}

/** Tasks planned in sprints: one sprint as a board, or all of them with the backlog. */
export function SprintsView({ backlog }: { backlog: boolean }) {
  const p = usePlanning();
  const peeking = usePeek();
  const [picked, setPicked] = useState(0);
  const projects = useProjects();
  const [wanted, setFilter] = useState<ProjectFilter>({ all: true });
  // A project that is gone since hides nothing.
  const filter: ProjectFilter =
    wanted.all || !wanted.name || projects.some((x) => sameProject(x, wanted.name))
      ? wanted
      : { all: true };
  const only: Only = {
    projects,
    name: filter.all ? undefined : filter.name,
    has: (t) => filter.all || sameProject(t.project, filter.name),
    button: (
      <button
        type="button"
        className="due-btn project-pick"
        aria-haspopup="menu"
        aria-label={`Showing: ${filter.all ? 'all projects' : filter.name || 'no project'}. Change`}
        onClick={(e) =>
          openMenuAt(
            e.currentTarget,
            [
              {
                label: 'All projects',
                checked: filter.all,
                onSelect: () => setFilter({ all: true }),
              },
              ...projectItems(projects, filter.all ? null : filter.name, (name) =>
                setFilter({ all: false, name }),
              ),
            ],
            'Show project',
          )
        }
      >
        <FolderKanban size={15} className="shrink-0" aria-hidden />
        <span className="truncate">
          {filter.all ? 'All projects' : filter.name || 'No project'}
        </span>
        <ChevronDown size={14} className="shrink-0" aria-hidden />
      </button>
    ),
  };
  const all = [...p.open, ...p.finished];
  const sprint =
    all.find((s) => s.id === picked) ?? currentSprint(p.open, isoDate()) ?? p.finished[0];
  const create = () => void newSprint(p).then((id) => id && setPicked(id));
  return (
    <div className="flex h-full min-h-0">
      <div className="min-w-0 flex-1">
        <Page
          wide={!backlog}
          title={backlog ? 'Backlog' : 'Board'}
          subtitle={
            backlog
              ? 'Every open task that has no sprint yet. Move the next ones into a sprint.'
              : 'The tasks of one sprint'
          }
          actions={
            <>
              <button type="button" className="btn btn-secondary" onClick={create}>
                <Plus size={16} aria-hidden /> New sprint
              </button>
              <div role="group" aria-label="View" className="segmented">
                {[false, true].map((b) => (
                  <button
                    key={String(b)}
                    type="button"
                    className="tap segment px-2.5"
                    aria-pressed={backlog === b}
                    onClick={() =>
                      navigate(b ? { name: 'board', view: 'backlog' } : { name: 'board' }, {
                        replace: true,
                      })
                    }
                  >
                    {b ? <Layers size={14} aria-hidden /> : <SquareKanban size={14} aria-hidden />}
                    {b ? 'Backlog' : 'Board'}
                  </button>
                ))}
              </div>
            </>
          }
        >
          {backlog ? (
            <Backlog p={p} only={only} peeking={peeking} />
          ) : sprint ? (
            <Board p={p} sprint={sprint} only={only} onPick={setPicked} peeking={peeking} />
          ) : (
            <EmptyState
              icon={<SquareKanban />}
              title="No sprint yet"
              actions={
                <>
                  <button type="button" className="btn btn-primary" onClick={create}>
                    New sprint
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => navigate({ name: 'board', view: 'backlog' }, { replace: true })}
                  >
                    See the backlog ({p.backlog.length})
                  </button>
                </>
              }
            >
              Pick a week, two weeks or a month, then move the tasks you want to finish in that time
              from the backlog. The board shows only those.
            </EmptyState>
          )}
        </Page>
      </div>
      {peeking.peek && <DocPeek peek={peeking.peek} onClose={peeking.close} />}
    </div>
  );
}

function Board({
  p,
  sprint: s,
  only,
  onPick,
  peeking,
}: {
  p: Planning;
  sprint: Sprint;
  only: Only;
  onPick(id: number): void;
  peeking: Peeking;
}) {
  const all = p.tasks.get(s.id) ?? [];
  const tasks = all.filter(only.has);
  const put = (t: DocTask, key: string) => {
    const c = COLUMNS.find((x) => x.key === key)!;
    if (columnOf(t) === key) return;
    const to: Plan = { sprint: s.id, state: c.state, done: c.done };
    void planTasks([t], to, `Moved to ${c.title}`);
  };
  const option = (x: Sprint): MenuEntry => ({
    label: x.name,
    hint: x.start ? sprintSpan(x.start, x.end) : undefined,
    checked: x.id === s.id,
    onSelect: () => onPick(x.id),
  });

  const card = (t: DocTask) => (
    <li
      key={t.key}
      className={`board-card ${peeking.peek?.id === t.docId && peeking.peek.line === t.line ? 'is-on' : ''}`}
      {...dragProps(t)}
    >
      <div className="flex items-start gap-1">
        <button
          type="button"
          className="board-name"
          title={`Show in ${t.docName}`}
          onClick={(e) => peeking.toggle({ id: t.docId, line: t.line }, e.currentTarget)}
        >
          <span className="min-w-0 break-words">{t.title}</span>
        </button>
        <button
          type="button"
          className="icon-btn -mt-1 -mr-1 shrink-0"
          aria-label={`Options for ${t.title}`}
          aria-haspopup="menu"
          onClick={(e) =>
            openMenuAt(
              e.currentTarget,
              [
                ...COLUMNS.map((c): MenuEntry => ({
                  label: c.title,
                  checked: columnOf(t) === c.key,
                  onSelect: () => put(t, c.key),
                })),
                'separator',
                { label: 'Move to', icon: <SquareKanban />, submenu: places(p, s.id, moveTask(t)) },
                ...taskItems(only.projects, t),
              ],
              'Task',
            )
          }
        >
          <MoreHorizontal size={16} />
        </button>
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-x-1 text-[12.5px] text-steel">
        <span className="flex min-w-0 items-center gap-1">
          {t.listed ? (
            <FolderKanban size={13} className="shrink-0" aria-hidden />
          ) : (
            <FileText size={13} className="shrink-0" aria-hidden />
          )}
          <span className="truncate">{source(t)}</span>
        </span>
        <span className="ml-auto">
          <Due t={t} empty={!t.done} />
        </span>
      </div>
    </li>
  );

  return (
    <>
      <div className="sprint-bar">
        <button
          type="button"
          className="sprint-pick"
          aria-haspopup="menu"
          aria-label={`Sprint: ${s.name}. Change`}
          onClick={(e) =>
            openMenuAt(
              e.currentTarget,
              [
                ...p.open.map(option),
                ...(p.finished.length
                  ? [
                      'separator' as const,
                      { label: 'Finished', submenu: p.finished.slice(0, 20).map(option) },
                    ]
                  : []),
              ],
              'Sprint',
            )
          }
        >
          <span className="truncate">{s.name}</span>
          <ChevronDown size={16} className="shrink-0" aria-hidden />
        </button>
        <span className="text-[14px] text-steel">{when(s)}</span>
        <Progress tasks={tasks} />
        {only.button}
        <SprintActions p={p} s={s} />
      </div>
      {!s.done && <QuickAdd key={s.id} sprint={s.id} project={only.name} />}
      {!!all.length && !tasks.length && (
        <p className="mb-4 text-[14px] text-steel">Other projects have tasks in this sprint.</p>
      )}
      {!s.done && !all.length && (
        <p className="mb-4 text-[14px] text-steel">
          Nothing is planned in this sprint yet.{' '}
          <button
            type="button"
            className="font-medium text-primary underline"
            onClick={() => navigate({ name: 'board', view: 'backlog' }, { replace: true })}
          >
            Move tasks in from the backlog
          </button>
        </p>
      )}
      <BoardColumns
        drag={TASK_DRAG}
        columns={COLUMNS.map((c) => ({ ...c, items: tasks.filter((t) => columnOf(t) === c.key) }))}
        card={card}
        onDrop={(key, c) => {
          const t = tasks.find((x) => x.key === key);
          if (t) put(t, c.key);
        }}
      />
    </>
  );
}

function SprintActions({ p, s }: { p: Planning; s: Sprint }) {
  return (
    <span className="ml-auto flex items-center gap-1">
      {s.done ? (
        <button type="button" className="btn btn-secondary" onClick={() => void reopenSprint(p, s)}>
          Reopen
        </button>
      ) : (
        // Not one that has yet to start, or that is missing from the list.
        s.start &&
        s.start <= isoDate() && (
          <button
            type="button"
            className="btn btn-secondary"
            aria-haspopup="menu"
            aria-label={`Finish ${s.name}`}
            onClick={(e) => openFinishMenu(e.currentTarget, p, s)}
          >
            Finish sprint
          </button>
        )
      )}
      <button
        type="button"
        className="icon-btn"
        aria-label={`Options for ${s.name}`}
        aria-haspopup="menu"
        onClick={(e) => openSprintMenu(e.currentTarget, p, s)}
      >
        <MoreHorizontal size={16} />
      </button>
    </span>
  );
}

function Backlog({ p, only, peeking }: { p: Planning; only: Only; peeking: Peeking }) {
  const [query, setQuery] = useState('');
  const q = useDeferredValue(query).trim().toLowerCase();
  const [over, setOver] = useState<number | null>(null);
  const [limits, setLimits] = useState<Record<number, number>>({});
  const matches = (t: DocTask) =>
    only.has(t) && (!q || `${t.title} ${source(t)}`.toLowerCase().includes(q));

  const row = (t: DocTask, sprint: number) => (
    <li
      key={t.key}
      className={`task-row !pl-3 ${t.done ? 'is-done' : ''} ${peeking.peek?.id === t.docId && peeking.peek.line === t.line ? 'is-on' : ''}`}
      {...dragProps(t)}
    >
      <span className="task-title">
        <span>{t.title}</span>
      </span>
      {columnOf(t) !== 'todo' && sprint > 0 && (
        <span className="status-tag" data-kind={COLUMNS.find((c) => c.key === columnOf(t))!.kind}>
          {COLUMNS.find((c) => c.key === columnOf(t))!.title}
        </span>
      )}
      <button
        type="button"
        className="task-source"
        aria-label={`Show ${source(t)}`}
        onClick={(e) => peeking.toggle({ id: t.docId, line: t.line }, e.currentTarget)}
      >
        {t.listed ? <FolderKanban size={14} aria-hidden /> : <FileText size={14} aria-hidden />}
        <span className="truncate">{source(t)}</span>
      </button>
      <Due t={t} empty />
      <button
        type="button"
        className="icon-btn shrink-0"
        aria-haspopup="menu"
        aria-label={`Options for ${t.title}`}
        onClick={(e) =>
          openMenuAt(
            e.currentTarget,
            [
              { label: 'Move to', icon: <SquareKanban />, submenu: places(p, sprint, moveTask(t)) },
              ...taskItems(only.projects, t),
            ],
            'Task',
          )
        }
      >
        <MoreHorizontal size={16} />
      </button>
    </li>
  );

  /** A list tasks can be dropped on. */
  const section = (id: number, name: string, tasks: DocTask[], head: ReactNode, empty: string) => {
    const shown = tasks.filter(matches);
    const limit = limits[id] ?? PAGE;
    return (
      <section
        key={id}
        aria-label={name}
        className={`sprint-section ${over === id ? 'is-over' : ''}`}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(TASK_DRAG)) return;
          e.preventDefault();
          setOver(id);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
        }}
        onDrop={(e) => {
          setOver(null);
          const key = e.dataTransfer.getData(TASK_DRAG);
          const t = [p.backlog, ...p.tasks.values()].flat().find((x) => x.key === key);
          if (!t || tasks.includes(t)) return;
          e.preventDefault();
          moveTask(t)(id, id ? name : 'the backlog');
        }}
      >
        {head}
        {shown.length ? (
          <ul className="task-list" aria-label={`Tasks in ${name}`}>
            {shown
              .sort((a, b) => Number(a.done) - Number(b.done))
              .slice(0, limit)
              .map((t) => row(t, id))}
          </ul>
        ) : (
          <p className="sprint-empty">
            {(q || only.name !== undefined) && tasks.length ? 'No task matches the filter.' : empty}
          </p>
        )}
        {shown.length > limit && (
          <button
            type="button"
            className="btn btn-ghost mt-1"
            onClick={() => setLimits((l) => ({ ...l, [id]: limit + 200 }))}
          >
            Show more ({(shown.length - limit).toLocaleString()})
          </button>
        )}
      </section>
    );
  };

  return (
    <>
      <div className="mb-4 flex items-center gap-2">
        <Filter value={query} onChange={setQuery} label="Filter tasks" />
        {only.button}
      </div>
      {p.open.map((s) =>
        section(
          s.id,
          s.name,
          p.tasks.get(s.id) ?? [],
          <div className="sprint-bar">
            <h2 className="min-w-0 truncate text-[15px] font-semibold text-ink">{s.name}</h2>
            <span className="text-[14px] text-steel">{when(s)}</span>
            <Progress tasks={(p.tasks.get(s.id) ?? []).filter(only.has)} />
            <SprintActions p={p} s={s} />
          </div>,
          'Drag tasks here, or use Move to in a task’s menu.',
        ),
      )}
      {section(
        0,
        'Backlog',
        p.backlog,
        <>
          <div className="sprint-bar">
            <h2 className="text-[15px] font-semibold text-ink">Backlog</h2>
            <span className="text-[14px] text-steel">
              {plural(p.backlog.filter(only.has).length, 'task')}
            </span>
          </div>
          <QuickAdd sprint={0} project={only.name} />
        </>,
        'Nothing is waiting. Every open task has a sprint.',
      )}
    </>
  );
}
