import { proseLines } from './markdown-scan';
import { asDate } from './properties';
import { addDays, nextDate, parseRepeat } from './repeat';

const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(\S.*?)\s*$/;
/**
 * A task's due date on its own line: `📅 2026-12-30` (the Obsidian Tasks format, which is what
 * the app writes) or `due 2026-12-30`, as AON's meeting notes have it.
 */
const DUE = /\s*(?:(?:📅|📆|🗓)\uFE0F?|[—–-]?\s*\bdue:?)\s*(\d{4}-\d{2}-\d{2})/iu;
/** `s` with code and links, whose text is not the task's own, blanked out. */
const ownText = (s: string) =>
  s.replace(/(`+).*?\1|\[\[.*?\]\]|\]\([^)]*\)/g, (m) => 'x'.repeat(m.length));

function findDue(s: string) {
  const m = DUE.exec(ownText(s));
  return m && { date: m[1]!, from: m.index, to: m.index + m[0].length };
}
/** Other dates and marks Obsidian Tasks keeps on the line; kept in the file, not shown. */
const MARKS = /\s*(?:(?:✅|➕|🛫|⏳|❌)\uFE0F?\s*\d{4}-\d{2}-\d{2}|[🔺⏫🔼🔽⏬]\uFE0F?)/gu;

/** How often a task comes back: `🔁 every week`. Ends at the next mark or block id. */
const REPEAT = /\s*🔁\uFE0F?\s*(every[a-z0-9, ]*[a-z])/iu;
/**
 * The sprint a task is planned in, and how far it is: `#sprint/3`, `#sprint/3/doing`. A plain
 * tag, so other Markdown apps show and find it too.
 */
const SPRINT = /(?:^|(?<=\s))#sprint\/(\d{1,6})(?:\/(doing|waiting))?(?![\p{L}\p{N}_\-/])/giu;
export const SPRINT_TAG = /^sprint\/\d{1,6}(?:\/(?:doing|waiting))?$/;
export type TaskState = '' | 'doing' | 'waiting';

/** Its other days (start, scheduled), which move along with the due date. */
const PLANNED = /((?:🛫|⏳)\uFE0F?\s*)(\d{4}-\d{2}-\d{2})/gu;

/** The repeat on a task line, or '' when it has none this app can follow. */
export function repeatOf(raw: string): string {
  const rule = REPEAT.exec(raw)?.[1] ?? '';
  return parseRepeat(rule) ? rule : '';
}

export interface Task {
  /** 0-based source line. */
  line: number;
  /** The whole line as written: what an edit checks before it touches the document. */
  raw: string;
  /** Everything after the checkbox, as written. */
  text: string;
  /** What to show: `text` without its dates and Markdown marks. */
  title: string;
  due: string;
  /** `every week`, when it repeats in a way this app can follow. */
  repeat: string;
  /** Number of the sprint it is planned in; 0 for none. */
  sprint: number;
  state: TaskState;
  done: boolean;
}

/** Every checkbox with text in a document, outside code blocks and front matter. */
export function extractTasks(src: string): Task[] {
  // Cheap way out: this runs on every save for every document.
  if (!/\[[ xX]\]/.test(src)) return [];
  const out: Task[] = [];
  for (const { text: raw, index: line } of proseLines(src)) {
    const m = TASK.exec(raw);
    if (!m) continue;
    const text = m[4]!;
    const found = findDue(text);
    const due = found && asDate(found.date);
    const repeat = repeatOf(text);
    let shown = due ? text.slice(0, found!.from) + text.slice(found!.to) : text;
    if (repeat) shown = shown.replace(REPEAT, '');
    const plan = [...ownText(text).matchAll(SPRINT)][0];
    if (plan) shown = withSprint(shown, 0);
    const title = plain(shown.replace(MARKS, ''));
    out.push({
      line,
      raw,
      text,
      title: title || text,
      due: due ?? '',
      repeat,
      sprint: plan ? Number(plan[1]) : 0,
      state: (plan?.[2]?.toLowerCase() ?? '') as TaskState,
      done: m[2] !== ' ',
    });
  }
  return out;
}

/** Inline Markdown as plain text, for a one-line title. */
function plain(s: string): string {
  return s
    .replace(/\s\^[\w-]+$/, '')
    .replace(/%%.+?%%/g, '')
    .replace(/!?\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~|==|`)(?=\S)(.*?\S)\1/g, '$2')
    .trim();
}

/** Where a task is now: its own line, else the nearest line that reads the same, else -1. */
export function locateTask(lines: readonly string[], task: Pick<Task, 'line' | 'raw'>): number {
  // An open document has LF line ends whatever its file has.
  const lf = (l?: string) => l?.replace(/\r$/, '');
  const raw = lf(task.raw);
  if (lf(lines[task.line]) === raw) return task.line;
  let best = -1;
  lines.forEach((l, i) => {
    if (lf(l) === raw && (best < 0 || Math.abs(i - task.line) < Math.abs(best - task.line)))
      best = i;
  });
  return best;
}

/** Rewrites one task's line; null when the document no longer has it. */
export function editTask(
  src: string,
  task: Pick<Task, 'line' | 'raw'>,
  change: (raw: string) => string,
): string | null {
  const lines = src.split('\n');
  const at = locateTask(lines, task);
  if (at < 0) return null;
  lines[at] = change(lines[at]!);
  return lines.join('\n');
}

/** A task's words with their Markdown, and apart from them its dates, tags for planning and marks. */
export function taskWords(raw: string): { words: string; marks: string[] } {
  let words = TASK.exec(raw)?.[4] ?? '';
  const bare = ownText(words);
  const marks = [MARKS, SPRINT, /\s\^[\w-]+$/g].flatMap((re) =>
    [...bare.matchAll(re)].map((m) => ({ at: m.index, text: m[0] })),
  );
  const due = findDue(words);
  if (due && asDate(due.date)) marks.push({ at: due.from, text: words.slice(due.from, due.to) });
  const repeat = repeatOf(words) && REPEAT.exec(bare);
  if (repeat) marks.push({ at: repeat.index, text: repeat[0] });
  marks.sort((a, b) => a.at - b.at);
  for (const m of marks.toReversed()) {
    // One of the spaces around it goes too.
    const from = words[m.at - 1] === ' ' ? m.at - 1 : m.at;
    words = words.slice(0, from) + words.slice(m.at + m.text.length);
  }
  return { words: words.trim(), marks: marks.map((m) => m.text.trim()) };
}

/** Changes what a task says; its dates, sprint and marks stay. */
export function withWords(raw: string, words: string): string {
  const m = TASK.exec(raw);
  if (!m) return raw;
  const end = /\s*$/.exec(raw)![0];
  return m[1]! + m[2]! + m[3]! + [words.trim(), ...taskWords(raw).marks].join(' ') + end;
}

/** Sets or (with '') removes the due date on a task's line. */
export function withDue(raw: string, due: string): string {
  const m = findDue(raw);
  if (m) return raw.slice(0, due ? m.to - 10 : m.from) + due + raw.slice(m.to);
  if (!due) return raw;
  // A block id (`^id`) has to stay last on its line.
  return raw.replace(/\s*?(\s\^[\w-]+)?(\r?)$/, (_m, id = '', cr) => ` 📅 ${due}${id}${cr}`);
}

/** Sets or (with '') removes how often a task comes back. */
export function withRepeat(raw: string, repeat: string): string {
  const bare = raw.replace(REPEAT, '');
  if (!repeat) return bare;
  const due = findDue(bare);
  // Obsidian Tasks writes the repeat before the date, and a block id has to stay last.
  const at = due ? due.from : bare.length - /(?:\s+\^[\w-]+)?\s*$/.exec(bare)![0].length;
  return `${bare.slice(0, at)} 🔁 ${repeat}${bare.slice(at)}`;
}

/** Plans a task in a sprint (0 takes it out), with how far it is. */
export function withSprint(raw: string, sprint: number, state: TaskState = ''): string {
  let bare = raw;
  for (const m of [...ownText(raw).matchAll(SPRINT)].reverse()) {
    // One of the spaces around it goes too.
    const from = /\s/.test(bare[m.index - 1] ?? '') ? m.index - 1 : m.index;
    bare = bare.slice(0, from) + bare.slice(m.index + m[0].length);
  }
  if (!sprint) return bare;
  // Before its dates and marks, which Obsidian Tasks reads from the end of the line.
  const ends = [
    findDue(bare)?.from,
    REPEAT.exec(ownText(bare))?.index,
    bare.length - /(?:\s+\^[\w-]+)?\s*$/.exec(bare)![0].length,
  ].filter((n) => n !== undefined);
  const at = Math.min(...ends);
  return `${bare.slice(0, at)} #sprint/${sprint}${state && `/${state}`}${bare.slice(at)}`;
}

/** A new task, added as `insertBlock` does. */
export function insertTask(
  src: string,
  text: string,
  due: string,
  repeat = '',
  sprint = 0,
): string {
  const line = withDue(withRepeat(`- [ ] ${text.trim()}`, repeat), due);
  return insertBlock(src, sprint ? withSprint(line, sprint) : line);
}

/** Puts a task under the "Tasks" heading (over its empty checkbox, if any), else at the end. */
export function insertBlock(src: string, block: string): string {
  const cr = /^[^\n]*\r\n/.test(src) ? '\r' : '';
  const task = block.replace(/$/gm, cr);
  const lines = src.split('\n');
  const prose = [...proseLines(src)];
  const head = prose.findIndex((l) => /^#{1,6}\s+tasks\s*$/i.test(l.text));
  if (head < 0) return `${src.trimEnd()}${src.trim() ? `${cr}\n${cr}\n` : ''}${task}\n`;
  const start = prose[head]!.index;
  let end = lines.length;
  for (const l of prose.slice(head + 1)) {
    if (/^#{1,6}\s/.test(l.text)) {
      end = l.index;
      break;
    }
    if (/^\s*[-*+]\s+\[ \]\s*$/.test(l.text)) {
      lines[l.index] = task;
      return lines.join('\n');
    }
  }
  // The last line with anything on it, code that belongs to the task above included.
  let last = end - 1;
  while (last > start && !lines[last]!.trim()) last--;
  // Right below another task, or what is indented below that one.
  const gap = last > start && /^\s+\S|^(?:[-*+]|\d+[.)])\s+\[/.test(lines[last]!) ? [] : [cr];
  lines.splice(last + 1, 0, ...gap, task);
  return lines.join('\n');
}

/** Takes a task out, with what is indented below it; null when the document no longer has it. */
export function cutTask(
  src: string,
  task: Pick<Task, 'line' | 'raw'>,
): { rest: string; block: string; at: number; above?: string; raw: string } | null {
  const lines = src.split('\n');
  const at = locateTask(lines, task);
  if (at < 0) return null;
  const own = indent(lines[at]!);
  let end = at + 1;
  // A blank line belongs to it only when more of it follows.
  for (let i = end; i < lines.length; i++) {
    if (!lines[i]!.trim()) continue;
    if (indent(lines[i]!) <= own) break;
    end = i + 1;
  }
  const lead = /^\s*/.exec(lines[at]!)![0];
  const taken = lines.splice(at, end - at);
  const block = taken
    .map((l) => (l.startsWith(lead) ? l.slice(lead.length) : l).replace(/\r$/, ''))
    .join('\n');
  return { rest: lines.join('\n'), block, at, above: lines[at - 1], raw: taken.join('\n') };
}

/** Puts a task that was cut back in its place, or with the other tasks when that place is gone. */
export function uncutTask(src: string, cut: NonNullable<ReturnType<typeof cutTask>>): string {
  const lf = (l?: string) => l?.replace(/\r$/, '');
  const lines = src.split('\n');
  if (lf(lines[cut.at - 1]) !== lf(cut.above)) return insertBlock(src, cut.block);
  const crlf = /^[^\n]*\r\n/.test(src);
  const last = cut.at >= lines.length;
  // An open document has LF line ends whatever its file has.
  const raw = cut.raw.replace(/\r/g, '').replace(crlf ? (last ? /$(?=\n)/gm : /$/gm) : /$^/, '\r');
  lines.splice(cut.at, 0, raw);
  return lines.join('\n');
}

/** How far a line is indented, in spaces. */
const indent = (l: string) => /^\s*/.exec(l)![0].replace(/\t/g, '    ').length;

/**
 * Ticks or unticks the task on a line. Ticking one that repeats adds its next turn below it
 * (and below its own sub-items), due on the next date.
 */
export function tickTaskAt(src: string, line: number, today: string): string {
  const next = toggleTaskAt(src, line);
  if (next === src) return src;
  const lines = next.split('\n');
  const old = src.split('\n')[line]!;
  const repeat = /\[ \]/.test(old) && parseRepeat(repeatOf(old));
  if (!repeat) return next;
  const due = asDate(findDue(old)?.date ?? '') ?? '';
  const day = nextDate(repeat, due, today);
  const moved = (Date.parse(day) - Date.parse(due || today)) / 86_400_000;
  // The next turn is not planned yet: it starts in the backlog.
  let turn = withSprint(withDue(old, day), 0)
    .replace(PLANNED, (m, mark: string, d: string) => (asDate(d) ? mark + addDays(d, moved) : m))
    // A block id names one line only.
    .replace(/\s+\^[\w-]+(\s*)$/, '$1');
  let at = line + 1;
  while (at < lines.length && lines[at]!.trim() && indent(lines[at]!) > indent(old)) at++;
  if (at === lines.length && lines[0]!.endsWith('\r')) {
    // The last line of the file has no line end; now the one above it needs one.
    lines[at - 1] = `${lines[at - 1]!.replace(/\r$/, '')}\r`;
    turn = turn.replace(/\r$/, '');
  }
  lines.splice(at, 0, turn);
  return lines.join('\n');
}

/** `tickTaskAt` for a task that may have moved; null when the document no longer has it. */
export function tickTask(
  src: string,
  task: Pick<Task, 'line' | 'raw'>,
  today: string,
): string | null {
  const at = locateTask(src.split('\n'), task);
  return at < 0 ? null : tickTaskAt(src, at, today);
}

/** Toggles a Markdown task checkbox (`- [ ]` ↔ `- [x]`) on a 0-based source line. */
export function toggleTaskAt(src: string, line: number): string {
  const lines = src.split('\n');
  const text = lines[line];
  if (text === undefined) return src;
  const next = text.replace(
    /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\])/,
    (_m, a: string, c: string, b: string) => `${a}${c === ' ' ? 'x' : ' '}${b}`,
  );
  if (next === text) return src;
  lines[line] = next;
  return lines.join('\n');
}

export function countWords(src: string): number {
  const m = src.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu);
  return m ? m.length : 0;
}
