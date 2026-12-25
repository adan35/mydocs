import { proseLines } from './markdown-scan';
import { asDate } from './properties';

const TASK = /^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(\S.*?)\s*$/;
/**
 * A task's due date on its own line: `📅 2026-12-30` (the Obsidian Tasks format, which is what
 * the app writes) or `due 2026-12-30`, as AON's meeting notes have it.
 */
const DUE = /\s*(?:(?:📅|📆|🗓)\uFE0F?|[—–-]?\s*\bdue:?)\s*(\d{4}-\d{2}-\d{2})/iu;
/** The due date in `s`, looking past code and links, whose text is not the task's own. */
function findDue(s: string) {
  const own = s.replace(/(`+).*?\1|\[\[.*?\]\]|\]\([^)]*\)/g, (m) => 'x'.repeat(m.length));
  const m = DUE.exec(own);
  return m && { date: m[1]!, from: m.index, to: m.index + m[0].length };
}
/** Other dates and marks Obsidian Tasks keeps on the line; kept in the file, not shown. */
const MARKS = /\s*(?:(?:✅|➕|🛫|⏳|❌)\uFE0F?\s*\d{4}-\d{2}-\d{2}|[🔺⏫🔼🔽⏬]\uFE0F?)/gu;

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
    const title = plain(
      (due ? text.slice(0, found!.from) + text.slice(found!.to) : text).replace(MARKS, ''),
    );
    out.push({ line, raw, text, title: title || text, due: due ?? '', done: m[2] !== ' ' });
  }
  return out;
}

/** Inline Markdown as plain text, for a one-line title. */
function plain(s: string): string {
  return s
    .replace(/\s\^[\w-]+$/, '')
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

/** Sets or (with '') removes the due date on a task's line. */
export function withDue(raw: string, due: string): string {
  const m = findDue(raw);
  if (m) return raw.slice(0, due ? m.to - 10 : m.from) + due + raw.slice(m.to);
  if (!due) return raw;
  // A block id (`^id`) has to stay last on its line.
  return raw.replace(/\s*?(\s\^[\w-]+)?(\r?)$/, (_m, id = '', cr) => ` 📅 ${due}${id}${cr}`);
}

/** Adds a task under the "Tasks" heading (over its empty checkbox, if any), else at the end. */
export function insertTask(src: string, text: string, due: string): string {
  const cr = /^[^\n]*\r\n/.test(src) ? '\r' : '';
  const task = withDue(`- [ ] ${text.trim()}`, due) + cr;
  const lines = src.split('\n');
  const prose = [...proseLines(src)];
  const head = prose.findIndex((l) => /^#{1,6}\s+tasks\s*$/i.test(l.text));
  if (head < 0) return `${src.trimEnd()}${src.trim() ? `${cr}\n${cr}\n` : ''}${task}\n`;
  let last = prose[head]!.index;
  let any = false;
  for (const l of prose.slice(head + 1)) {
    if (/^#{1,6}\s/.test(l.text)) break;
    if (/^\s*[-*+]\s+\[ \]\s*$/.test(l.text)) {
      lines[l.index] = task;
      return lines.join('\n');
    }
    if (l.text.trim()) {
      last = l.index;
      any = true;
    }
  }
  const gap = any && TASK.test(lines[last]!) ? [] : [cr];
  lines.splice(last + 1, 0, ...gap, task);
  return lines.join('\n');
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
