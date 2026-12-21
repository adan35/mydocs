import { countWords } from '@/domain/tasks';
import { prefs } from './prefs';

/**
 * Words written per day, for the goal ring, the streak and the activity chart.
 * Only words added while editing count, so importing a folder or pasting a long
 * quote doesn't look like a day of writing. Kept on this device, not in the
 * workspace: it's about the habit, not the files.
 */

const KEY = 'mydoc:writing-log';
/** Days kept: two years. */
const KEEP_DAYS = 730;
/** A single save can add at most this many words before the rest is treated as pasted text. */
const MAX_PER_SAVE = 2000;

export type WritingLog = Record<string, number>;

export interface WritingDay {
  /** `YYYY-MM-DD` (local time). */
  date: string;
  words: number;
  /** 0 (nothing) to 4. */
  level: number;
}

export interface WritingStats {
  today: number;
  goal: number;
  /** Days in a row with words written. Yesterday's run still counts until today is over. */
  streak: number;
  best: number;
  total: number;
  /** Last 26 weeks, oldest first, ending today. */
  days: WritingDay[];
}

/** A local day as `YYYY-MM-DD`. */
export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`;
}

function shiftDay(key: string, days: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return dayKey(new Date(y!, m! - 1, d! + days, 12).getTime());
}

export function getWritingLog(): WritingLog {
  const log = prefs.get<WritingLog>(KEY, {});
  return log && typeof log === 'object' ? log : {};
}

/** Adds the words a save introduced. `previous` is the text before the edit. */
export function recordWritten(text: string, previous: string | undefined, now = Date.now()): void {
  if (previous === undefined) return;
  const added = countWords(text) - countWords(previous);
  if (added <= 0) return;
  const log = getWritingLog();
  const key = dayKey(now);
  log[key] = (log[key] ?? 0) + Math.min(added, MAX_PER_SAVE);
  const cutoff = shiftDay(key, -KEEP_DAYS);
  for (const k of Object.keys(log)) if (k < cutoff) delete log[k];
  prefs.set(KEY, log);
}

/** Days in a row with words written, ending at `from`. */
function runEndingAt(log: WritingLog, from: string): number {
  let key = from;
  let n = 0;
  while ((log[key] ?? 0) > 0) {
    n++;
    key = shiftDay(key, -1);
  }
  return n;
}

/** Four levels by the share of the daily goal, or of the busiest day when there's no goal. */
function levelFor(words: number, goal: number, busiest: number): number {
  if (!words) return 0;
  if (goal > 0) return Math.min(4, 1 + Math.floor((words / goal) * 3));
  return Math.max(1, Math.ceil((words / busiest) * 4));
}

export function writingStats(log: WritingLog, goal: number, now = Date.now()): WritingStats {
  const today = dayKey(now);
  // Before the first word of today, the streak is still yesterday's.
  const streak = runEndingAt(log, log[today] ? today : shiftDay(today, -1));

  let total = 0;
  let best = 0;
  let run = 0;
  let previous: string | null = null;
  // Oldest first, so each run is counted once.
  for (const key of Object.keys(log).sort()) {
    total += log[key] ?? 0;
    run = previous && shiftDay(previous, 1) !== key ? 0 : run;
    run = (log[key] ?? 0) > 0 ? run + 1 : 0;
    best = Math.max(best, run);
    previous = key;
  }

  const days: WritingDay[] = [];
  const start = shiftDay(today, -(26 * 7 - 1));
  let busiest = 1;
  for (let i = 0; i < 26 * 7; i++) {
    busiest = Math.max(busiest, log[shiftDay(start, i)] ?? 0);
  }
  for (let i = 0; i < 26 * 7; i++) {
    const date = shiftDay(start, i);
    const words = log[date] ?? 0;
    days.push({ date, words, level: levelFor(words, goal, busiest) });
  }
  return { today: log[today] ?? 0, goal, streak, best, total, days };
}
