import { parseFrontMatter } from './frontmatter';
import { asDate } from './properties';
import { addDays, addMonths } from './repeat';

/**
 * Sprints are kept in a document of the workspace, one table row each, so they are backed up,
 * synced and exported like everything else. Which tasks a sprint has is written on the tasks.
 */
export interface Sprint {
  /** Its number, as in the tag `#sprint/3`. Never used again. */
  id: number;
  name: string;
  /** First and last day, `YYYY-MM-DD`; '' when the list has lost it. */
  start: string;
  end: string;
  done: boolean;
}

export const SPRINTS_FILE = 'Sprints.md';
export const SPRINTS_STARTER = `---
mydocs: sprints
---

# Sprints

The Board reads this list. A task belongs to a sprint when its line has the sprint's tag, such as \`#sprint/1\`.

| Sprint | Name | Start | End | Finished |
| --- | --- | --- | --- | --- |
`;

const ROW = /^\s*\|\s*(\d{1,6})\s*\|(.*)\|\s*([\d-]{10})\s*\|\s*([\d-]{10})\s*\|\s*(\w*)\s*\|?\s*$/;

function readRow(line: string): Sprint | null {
  const m = ROW.exec(line);
  const id = Number(m?.[1]);
  const start = m && asDate(m[3]!);
  const end = m && asDate(m[4]!);
  if (!id || !start || !end || end < start) return null;
  return { id, name: m[2]!.trim() || `Sprint ${id}`, start, end, done: /^yes$/i.test(m[5]!) };
}

const writeRow = (s: Sprint) =>
  `| ${s.id} | ${s.name.replace(/\s*[|\r\n]+\s*/g, ' ').trim()} | ${s.start} | ${s.end} | ${s.done ? 'yes' : ''} |`;

/** The sprints in a document, by start day; null when it is not the list of sprints. */
export function readSprints(src: string): Sprint[] | null {
  // Cheap way out: this runs on every save for every document.
  if (!/^---\r?\n[^]{0,400}?mydocs:\s*sprints/.test(src)) return null;
  if (parseFrontMatter(src)?.mydocs !== 'sprints') return null;
  const byId = new Map<number, Sprint>();
  for (const line of src.split('\n')) {
    const s = readRow(line);
    if (s && !byId.has(s.id)) byId.set(s.id, s);
  }
  return [...byId.values()].sort((a, b) =>
    a.start < b.start ? -1 : a.start > b.start ? 1 : a.id - b.id,
  );
}

/** Adds or changes one sprint's row (null removes it). Every other line stays as written. */
export function editSprint(src: string, id: number, next: Sprint | null): string {
  const lines = src.split('\n');
  const cr = lines[0]!.endsWith('\r') ? '\r' : '';
  const at = lines.findIndex((l) => readRow(l)?.id === id);
  if (at >= 0) lines.splice(at, 1, ...(next ? [writeRow(next) + cr] : []));
  else if (next) {
    let last = lines.findLastIndex((l) => /^\s*\|/.test(l));
    const add = [writeRow(next) + cr];
    if (last < 0) {
      while (lines.length && !lines.at(-1)!.trim()) lines.pop();
      last = lines.length - 1;
      add.unshift(
        cr,
        `| Sprint | Name | Start | End | Finished |${cr}`,
        `| --- | --- | --- | --- | --- |${cr}`,
      );
    }
    // The last line of a file may have no line end of its own.
    if (last === lines.length - 1) add.push('');
    lines.splice(last + 1, 0, ...add);
  }
  return lines.join('\n');
}

export const LENGTHS = [
  { id: 'week', label: '1 week' },
  { id: 'fortnight', label: '2 weeks' },
  { id: 'month', label: '1 month' },
] as const;
export type SprintLength = (typeof LENGTHS)[number]['id'];

/** The last day of a sprint of this length that starts on `start`. */
export function sprintEnd(start: string, length: SprintLength): string {
  if (length === 'month') return addDays(addMonths(start, 1), -1);
  return addDays(start, length === 'week' ? 6 : 13);
}

/** The sprint to work on: of those that started, the one ending first; else the next to start. */
export function currentSprint(open: readonly Sprint[], today: string): Sprint | undefined {
  const started = open.filter((s) => s.start && s.start <= today);
  // One that has ended waits to be finished, but does not hide one that is running.
  const running = started.filter((s) => s.end >= today);
  return (
    (running.length ? running : started).toSorted((a, b) => (a.end < b.end ? -1 : 1))[0] ?? open[0]
  );
}
