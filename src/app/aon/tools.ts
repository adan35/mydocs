import type { EntryId } from '@/domain/types';
import { compareNames, extensionOf, formatBytes } from '@/domain/names';
import { emptyNote } from '@/domain/notes';
import { addDays } from '@/domain/repeat';
import { currentSprint } from '@/domain/sprints';
import { isoDate } from '@/domain/templates';
import { session, ws } from '../app-store';
import { allTasks, type DocTask } from '../doc-edits';
import { createNote, readNotes, toLabel, type Note } from '../notes';
import { sameProject } from '../projects';
import { resolveWikiTarget } from '../wiki';
import { JOB_KINDS, readJobs, seenSprints, type Job, type JobContext } from './jobs';
import { aonCanSee, aonSees, isPrivatePath } from './memory';
import type { ToolCall } from './protocol';

export { aonCanSee };

export interface ToolOutcome {
  /** What the model gets back. */
  result: string;
  /** Paths of documents the answer drew on. */
  read?: { id: EntryId; path: string }[];
  /** Notes this call created (the chat offers to undo them). */
  created?: EntryId[];
  /** What this call prepared for the user to confirm. */
  jobs?: Job[];
}

/** What one answer has seen so far. */
export interface Turn extends JobContext {
  tasks: Map<string, DocTask>;
}
export const newTurn = (sawText = false): Turn => ({ tasks: new Map(), sawText });

// Together with the chat history this keeps a request under the Worker's 60,000 character limit.
const MAX_READ = 6000;
const MAX_TASKS = 40;
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);

const localTime = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const visibleTasks = () => {
  const sees = aonSees();
  return allTasks().filter((t) => sees(t.docId));
};
const openSprints = () => seenSprints().filter((s) => !s.done);

/** Tasks as lines for the model, each with an id it can use to propose a change. */
function taskLines(list: DocTask[], turn: Turn, today: string): string[] {
  const names = new Map(seenSprints().map((s) => [s.id, s.name]));
  return list.map((t) => {
    let id = [...turn.tasks].find(([, x]) => x.key === t.key)?.[0];
    if (!id) turn.tasks.set((id = `T${turn.tasks.size + 1}`), t);
    const facts = [
      t.done && 'done',
      t.due &&
        `due ${t.due}${!t.done && t.due < today ? ' OVERDUE' : t.due === today ? ' TODAY' : ''}`,
      t.repeat && `repeats ${t.repeat}`,
      t.sprint && (names.get(t.sprint) ?? `Sprint ${t.sprint}`),
      t.state && (t.state === 'doing' ? 'in progress' : 'waiting'),
      t.project && `project ${t.project}`,
    ].filter(Boolean);
    return `- [${id}] ${clip(t.title, 120)}${facts.length ? ` | ${facts.join(' | ')}` : ''} (${ws().tree.pathOf(t.docId)})`;
  });
}

/** Overdue first, then by date, then the ones without a date. */
const byDue = (a: DocTask, b: DocTask) => (a.due || '9999').localeCompare(b.due || '9999');

function findTasks(args: Record<string, unknown>, today: string): DocTask[] {
  const due = str(args.due).toLowerCase();
  const query = str(args.query).toLowerCase();
  const project = str(args.project);
  const wanted = String(args.sprint ?? '')
    .trim()
    .toLowerCase();
  const done = args.done === true;
  const open = openSprints();
  const isOpen = new Set(open.map((s) => s.id));
  const current = currentSprint(open, today)?.id;
  const sprint = seenSprints().find(
    (s) => s.name.toLowerCase() === wanted || String(s.id) === wanted.replace(/^sprint\s+/, ''),
  )?.id;
  const inSprint = (t: DocTask) =>
    !wanted
      ? true
      : wanted === 'backlog' || wanted === 'none'
        ? !isOpen.has(t.sprint)
        : wanted === 'current'
          ? !!current && t.sprint === current
          : !!sprint && t.sprint === sprint;
  const inTime = (t: DocTask) =>
    due === 'overdue'
      ? !!t.due && t.due < today
      : due === 'today'
        ? !!t.due && t.due <= today
        : due === 'week'
          ? !!t.due && t.due <= addDays(today, 7)
          : due === 'none'
            ? !t.due
            : true;
  const words = query.split(/\s+/).filter(Boolean);
  return visibleTasks()
    .filter((t) => t.done === done && inTime(t) && inSprint(t))
    .filter((t) => !project || sameProject(t.project, project))
    .filter((t) => words.every((w) => `${t.title} ${t.docName}`.toLowerCase().includes(w)))
    .sort(
      (a, b) =>
        byDue(a, b) ||
        (ws().get(b.docId)?.updatedAt ?? 0) - (ws().get(a.docId)?.updatedAt ?? 0) ||
        a.line - b.line,
    );
}

const dueReminders = () => {
  const sees = aonSees();
  return readNotes()
    .live.filter((n) => n.reminder !== null && !n.archived && sees(n.id))
    .sort((a, b) => a.reminder! - b.reminder!);
};
const reminderLine = (n: Note) =>
  `- ${n.title || clip(n.text, 60) || n.items?.[0]?.text || 'Untitled'} — ${localTime(n.reminder!)}${n.repeat ? ` (repeats ${n.repeat})` : ''}`;

export async function runTool(call: ToolCall, turn = newTurn()): Promise<ToolOutcome> {
  const tree = ws().tree;
  const texts = ws().allTexts();
  const { args } = call;
  const today = isoDate();
  const sees = aonSees();
  if (!['propose', 'create_note', ...JOB_KINDS].includes(call.tool)) turn.sawText = true;
  // Small models sometimes name the job itself as the tool.
  if (JOB_KINDS.includes(call.tool))
    return runTool({ tool: 'propose', args: { ...args, kind: call.tool } }, turn);
  switch (call.tool) {
    case 'search': {
      const query = str(args.query);
      if (!query) return { result: 'Give a query.' };
      const hits = session()
        .search.search(query, tree, {}, 30)
        .filter((h) => sees(h.id))
        .slice(0, 8);
      if (!hits.length) return { result: 'No matching documents.' };
      return {
        result: hits
          .map((h) => {
            const tags = session().knowledge.tagsOf(h.id);
            return `- ${tree.pathOf(h.id)}${tags.length ? ` [${tags.map((t) => '#' + t).join(' ')}]` : ''}${h.snippet ? ` — ${clip(h.snippet.text.replace(/\s+/g, ' '), 220)}` : ''}`;
          })
          .join('\n'),
      };
    }
    case 'read': {
      const path = str(args.path);
      const entry = tree.findByPath(path) ?? resolveWikiTarget(tree, path.replace(/\.md$/i, ''));
      const text =
        entry && sees(entry.id)
          ? (texts.get(entry.id) ?? session().files.get(entry.id)?.text)
          : undefined;
      if (!entry || text === undefined) return { result: `No readable document at "${path}".` };
      const from = Math.max(0, Math.floor(Number(args.from)) || 0);
      const end = from + MAX_READ;
      return {
        result:
          (from ? `(from character ${from})\n` : '') +
          text.slice(from, end) +
          (text.length > end
            ? `\n(cut: ${text.length} characters in all; read again with "from": ${end})`
            : ''),
        read: [{ id: entry.id, path: tree.pathOf(entry.id) }],
      };
    }
    case 'recent': {
      const n = Math.min(20, Math.max(1, Number(args.limit) || 10));
      const files = tree
        .liveFiles()
        .filter((e) => sees(e.id))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, n);
      return {
        result:
          files.map((e) => `- ${tree.pathOf(e.id)} (${localTime(e.updatedAt)})`).join('\n') ||
          'Nothing yet.',
      };
    }
    case 'tags': {
      const counts = new Map<string, number>();
      for (const e of tree.liveFiles())
        if (sees(e.id))
          for (const t of session().knowledge.tagsOf(e.id)) counts.set(t, (counts.get(t) ?? 0) + 1);
      const top = [...counts].sort((a, b) => b[1] - a[1]).slice(0, 40);
      return { result: top.map(([t, c]) => `#${t} (${c})`).join(', ') || 'No tags yet.' };
    }
    case 'reminders':
      return { result: dueReminders().map(reminderLine).join('\n') || 'No reminders are set.' };
    case 'tasks': {
      const found = findTasks(args, today);
      if (!found.length)
        return { result: args.done === true ? 'No done tasks.' : 'No open tasks.' };
      const lines = taskLines(found.slice(0, MAX_TASKS), turn, today);
      return {
        result: `${found.length} task${found.length === 1 ? '' : 's'}${found.length > MAX_TASKS ? `, the first ${MAX_TASKS}` : ''}:\n${lines.join('\n')}`,
      };
    }
    case 'today': {
      const open = visibleTasks()
        .filter((t) => !t.done)
        .sort(byDue);
      const midnight = new Date().setHours(24, 0, 0, 0);
      const sprint = currentSprint(openSprints(), today);
      const planned = sprint ? open.filter((t) => t.sprint === sprint.id) : [];
      const part = (title: string, list: DocTask[], max: number) =>
        `${title} (${list.length}):\n${taskLines(list.slice(0, max), turn, today).join('\n') || '(none)'}`;
      return {
        result: [
          part(
            'Overdue',
            open.filter((t) => t.due && t.due < today),
            15,
          ),
          part(
            'Due today',
            open.filter((t) => t.due === today),
            15,
          ),
          `Reminders overdue or for today:\n${
            dueReminders()
              .filter((n) => n.reminder! < midnight)
              .slice(0, 15)
              .map(reminderLine)
              .join('\n') || '(none)'
          }`,
          part(
            'In progress',
            open.filter((t) => t.state === 'doing' && !(t.due && t.due <= today)),
            10,
          ),
          part(
            'Coming up in 7 days',
            open.filter((t) => t.due > today && t.due <= addDays(today, 7)),
            10,
          ),
          sprint
            ? `Current sprint: ${sprint.name}, ${sprint.start} to ${sprint.end}, ${planned.length} open`
            : 'No sprint is running.',
        ].join('\n\n'),
      };
    }
    case 'sprints': {
      const tasks = visibleTasks();
      const progress = (list: DocTask[]) =>
        `${list.filter((t) => t.done).length} of ${list.length} done`;
      const sprints = seenSprints();
      const current = currentSprint(openSprints(), today)?.id;
      const isOpen = new Set(openSprints().map((s) => s.id));
      const projects = [...new Set(tasks.flatMap((t) => (t.project ? [t.project] : [])))];
      return {
        result: [
          `Sprints:\n${
            sprints
              .slice(-12)
              .map(
                (s) =>
                  `- ${s.name} (number ${s.id}), ${s.start} to ${s.end}${s.done ? ', finished' : s.id === current ? ', CURRENT' : ''}: ${progress(tasks.filter((t) => t.sprint === s.id))}`,
              )
              .join('\n') || '(none)'
          }`,
          `Backlog: ${tasks.filter((t) => !t.done && !isOpen.has(t.sprint)).length} open tasks`,
          `Projects:\n${projects.map((p) => `- ${p}: ${progress(tasks.filter((t) => sameProject(t.project, p)))}`).join('\n') || '(none)'}`,
        ].join('\n\n'),
      };
    }
    case 'files': {
      const folder = str(args.folder).replace(/^\/+|\/+$/g, '');
      const type = str(args.type).replace(/^\./, '').toLowerCase();
      const at = folder ? tree.findByPath(folder) : undefined;
      if (folder && (at?.kind !== 'folder' || isPrivatePath(tree, texts, folder)))
        return { result: `No folder at "${folder}".` };
      const inPlace = tree
        .liveFiles()
        .filter((e) => sees(e.id) && (!at || tree.isWithin(e.id, at.id)));
      const files = inPlace.filter((e) => !type || extensionOf(e.name) === type);
      const types = new Map<string, number>();
      for (const e of inPlace)
        types.set(
          extensionOf(e.name) || 'none',
          (types.get(extensionOf(e.name) || 'none') ?? 0) + 1,
        );
      const sort = str(args.sort).toLowerCase();
      files.sort((a, b) =>
        sort === 'size'
          ? b.size - a.size
          : sort === 'oldest'
            ? a.updatedAt - b.updatedAt
            : sort === 'name'
              ? compareNames(a.name, b.name)
              : b.updatedAt - a.updatedAt,
      );
      const n = Math.min(30, Math.max(1, Number(args.limit) || 10));
      return {
        result: `${files.length} files, ${formatBytes(files.reduce((sum, e) => sum + e.size, 0))} in all${folder ? `, in ${folder}` : ''}${type ? `, of type ${type}` : ''}
Types here: ${
          [...types]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 15)
            .map(([t, c]) => `${t} ${c}`)
            .join(', ') || 'none'
        }
${files
  .slice(0, n)
  .map((e) => `- ${tree.pathOf(e.id)} | ${formatBytes(e.size)} | changed ${localTime(e.updatedAt)}`)
  .join('\n')}`,
      };
    }
    case 'propose': {
      const { jobs, errors } = readJobs(args, turn);
      return {
        jobs,
        result: [
          jobs.length &&
            `${jobs.length} on a card under your answer, waiting for the user to press Confirm. Nothing is changed yet: do not say it is done, and do not repeat what the card shows.`,
          ...errors,
        ]
          .filter(Boolean)
          .join('\n'),
      };
    }
    case 'orphans': {
      const { knowledge } = session();
      const lone = tree
        .liveFiles()
        .filter((e) => /\.(md|markdown)$/i.test(e.name) && sees(e.id))
        .filter(
          (e) =>
            !knowledge.backlinks(tree, e.id).length &&
            !knowledge.outgoing(tree, e.id).some((o) => o.targetId),
        )
        .slice(0, 30);
      return {
        result: lone.map((e) => `- ${tree.pathOf(e.id)}`).join('\n') || 'Every document is linked.',
      };
    }
    case 'create_note': {
      const title = str(args.title);
      const items = Array.isArray(args.items)
        ? args.items.map(str).filter(Boolean).slice(0, 100)
        : [];
      const text = str(args.text);
      if (!title && !text && !items.length)
        return { result: 'The note is empty. Give a title, text or items.' };
      let reminder: number | null = null;
      if (args.reminder !== undefined) {
        reminder = new Date(str(args.reminder)).getTime();
        if (Number.isNaN(reminder))
          return {
            result: 'The reminder is not a valid time. Use YYYY-MM-DDTHH:MM in local time.',
          };
        if (reminder < Date.now() - 60_000) return { result: 'That reminder time is in the past.' };
      }
      const labels = (Array.isArray(args.labels) ? args.labels : [])
        .map((l) => toLabel(str(l)))
        .filter((l): l is string => !!l);
      const id = await createNote({
        ...emptyNote(),
        title,
        text: items.length ? '' : text,
        items: items.length ? items.map((t) => ({ text: t, done: false })) : null,
        labels,
        reminder,
      });
      if (!id) return { result: 'The note could not be saved.' };
      return {
        result: `Created the note "${title || text.slice(0, 40)}" at ${ws().tree.pathOf(id)}${reminder ? ` with a reminder for ${localTime(reminder)}` : ''}.`,
        created: [id],
      };
    }
    default:
      return {
        result: `Unknown tool "${call.tool}". Use search, read, recent, files, tags, today, tasks, sprints, reminders, orphans, create_note or propose.`,
      };
  }
}
