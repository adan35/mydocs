/** Repeating tasks, in the Obsidian Tasks form: `🔁 every 2 weeks`. Dates are `YYYY-MM-DD`. */

export interface Repeat {
  every: number;
  unit: 'day' | 'weekday' | 'week' | 'month' | 'year';
  /** `every Monday`, `every week on Monday, Friday`: 0 is Sunday. */
  days?: number[];
  /** Counted from the day it is ticked, not from its due date. */
  whenDone?: boolean;
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** 0 (Sunday) to 6 for a weekday's English name, its three-letter form or its plural; else -1. */
export function weekdayOf(word: string): number {
  const w = word.toLowerCase().replace(/s$/, '');
  return DAYS.findIndex((d) => d === w || d.slice(0, 3) === w || (w === 'thur' && d === DAYS[4]));
}

/** Reads a rule; null for one this app can't follow, which is then left alone. */
export function parseRepeat(rule: string): Repeat | null {
  const m = /^every\s+(.+?)(\s+when done)?$/i.exec(rule.trim());
  if (!m) return null;
  const whenDone = m[2] ? true : undefined;
  const what = m[1]!.toLowerCase();
  if (what === 'weekday') return { every: 1, unit: 'weekday', whenDone };
  const unit = /^(?:(\d{1,3})\s+)?(day|week|month|year)s?(?:\s+on\s+(.+))?$/.exec(what);
  if (unit && (!unit[3] || unit[2] === 'week')) {
    const every = Number(unit[1] ?? 1);
    if (!every) return null;
    const days = unit[3] ? readDays(unit[3]) : undefined;
    return days === null ? null : { every, unit: unit[2] as Repeat['unit'], days, whenDone };
  }
  const days = readDays(what);
  return days && { every: 1, unit: 'week', days, whenDone };
}

function readDays(list: string): number[] | null {
  const days = list.split(/\s*,\s*(?:and\s+)?|\s+and\s+/).map(weekdayOf);
  return days.includes(-1) ? null : days;
}

const at = (day: string) => new Date(`${day}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);

export function addDays(day: string, n: number): string {
  const d = at(day);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}

/** The same day `n` months on, or that month's last day when it is shorter. */
export function addMonths(day: string, n: number): string {
  const d = at(day);
  const date = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n + 1, 0);
  if (d.getUTCDate() > date) d.setUTCDate(date);
  return iso(d);
}

/**
 * When a task ticked on `today` is next due. A task that fell behind skips the turns it
 * missed: the answer is after `due` and never before `today`.
 */
export function nextDate(r: Repeat, due: string, today: string): string {
  const from = r.whenDone || !due ? today : due;
  // Straight to the turns around today, however long ago the task was due.
  const behind = Math.max(0, (at(today).getTime() - at(from).getTime()) / 86_400_000);
  if (r.unit === 'month' || r.unit === 'year') {
    const months = r.every * (r.unit === 'year' ? 12 : 1);
    for (let i = Math.max(1, Math.floor(behind / 31 / months)); ; i++) {
      // Always counted from the first date, so the 31st comes back after a short month.
      const next = addMonths(from, i * months);
      if (next >= today) return next;
    }
  }
  if (r.unit === 'weekday' || r.days) {
    const wanted = r.days ?? [1, 2, 3, 4, 5];
    const monday = (day: string) => addDays(day, -((at(day).getUTCDay() + 6) % 7));
    const first = at(monday(from)).getTime();
    for (let i = Math.max(1, behind); ; i++) {
      const next = addDays(from, i);
      const weeks = Math.round((at(monday(next)).getTime() - first) / 604_800_000);
      if (wanted.includes(at(next).getUTCDay()) && weeks % r.every === 0) return next;
    }
  }
  const step = r.every * (r.unit === 'week' ? 7 : 1);
  return addDays(from, step * Math.max(1, Math.ceil(behind / step)));
}
