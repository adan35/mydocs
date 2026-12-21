import { create } from 'zustand';
import { dayKey, getWritingLog } from './writing-stats';
import { prefs } from './prefs';

/**
 * A writing sprint: a timer that counts the words written while it runs. It uses
 * the same word log as the daily goal, so a sprint never changes what is saved.
 */

export interface SprintResult {
  words: number;
  /** Planned length in minutes. */
  minutes: number;
  /** Time actually spent, in whole minutes (at least 1). Absent in results saved before it was recorded. */
  elapsedMin?: number;
  at: number;
}

interface SprintState {
  /** The running sprint: when it ends and the day's word count when it began. */
  active: { startedAt: number; endsAt: number; wordsBefore: number } | null;
  /** How the last sprint went, for the Writing card. */
  last: SprintResult | null;
  start(minutes: number, now?: number): void;
  /** Ends the sprint and remembers its result. Resolves the result, or null if none ran. */
  finish(now?: number): SprintResult | null;
}

const LAST_KEY = 'mydoc:last-sprint';
const MINUTES = [15, 25, 45] as const;

/** Words added since the sprint began (0 if the day changed under it). */
function wordsSince(active: { startedAt: number; wordsBefore: number }, now: number): number {
  const today = getWritingLog()[dayKey(now)] ?? 0;
  return dayKey(active.startedAt) === dayKey(now) ? Math.max(0, today - active.wordsBefore) : 0;
}

export const useSprint = create<SprintState>((set, get) => ({
  active: null,
  last: prefs.get<SprintResult | null>(LAST_KEY, null),
  start(minutes, now = Date.now()) {
    if (get().active) return;
    set({
      active: {
        startedAt: now,
        endsAt: now + minutes * 60_000,
        wordsBefore: getWritingLog()[dayKey(now)] ?? 0,
      },
    });
  },
  finish(now = Date.now()) {
    const active = get().active;
    if (!active) return null;
    const result: SprintResult = {
      words: wordsSince(active, now),
      minutes: Math.round((active.endsAt - active.startedAt) / 60_000),
      elapsedMin: Math.max(1, Math.round((now - active.startedAt) / 60_000)),
      at: now,
    };
    prefs.set(LAST_KEY, result);
    set({ active: null, last: result });
    return result;
  },
}));

export function sprintWords(now = Date.now()): number {
  const active = useSprint.getState().active;
  return active ? wordsSince(active, now) : 0;
}

export const SPRINT_MINUTES: readonly number[] = MINUTES;
