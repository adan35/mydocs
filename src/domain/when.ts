import { addDays, addMonths, parseRepeat, weekdayOf } from './repeat';
import { asDate } from './properties';

/** Dates and repeats typed as words: "Pay rent friday every month". English only. */

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAY = '(?:mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?|sun)(?:day)?';
const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
/** `day`: how a weekday may be written. */
const when = (day: string) =>
  [
    'today',
    'tonight',
    'tomorrow',
    'yesterday',
    'next (?:week|month)',
    `next ${DAY}`,
    day,
    'in \\d{1,3} (?:day|week|month)s?',
    '\\d{4}-\\d{2}-\\d{2}',
    `\\d{1,2}(?:st|nd|rd|th)? ${MONTH}(?: \\d{4})?`,
    `${MONTH} \\d{1,2}(?:st|nd|rd|th)?(?: \\d{4})?`,
  ].join('|');
/** "sun", "wed" and "sat" are words too, so short names need a "by" or "on" before them. */
const FULL = '(?:mon|tues|wednes|thurs|fri|satur|sun)day';
const REPEAT = `every (?:\\d{1,3} )?(?:days?|weekday|weeks?|months?|years?|${DAY}s?(?:(?:, ?| and )${DAY}s?)*)`;
/** Only words that end the text count, so "Read the Friday report" stays as typed. */
const TAIL = new RegExp(
  `(?:^|\\s+)(?:(?:due |by |on )(${when(DAY)})|(${when(FULL)})|(${REPEAT}))[.,]?$`,
  'i',
);

/** The day a phrase like "tomorrow", "friday", "in 3 days" or "12 jan" means; else null. */
export function readDate(phrase: string, today: string): string | null {
  const s = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
  if (s === 'today' || s === 'tonight') return today;
  if (s === 'tomorrow') return addDays(today, 1);
  if (s === 'yesterday') return addDays(today, -1);
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7;
  if (s === 'next week') return addDays(today, 7 - weekday);
  if (s === 'next month') return addMonths(today, 1);
  const count = /^in (\d+) (day|week|month)s?$/.exec(s);
  if (count) {
    const n = Number(count[1]);
    return count[2] === 'month'
      ? addMonths(today, n)
      : addDays(today, n * (count[2] === 'week' ? 7 : 1));
  }
  if (/^\d{4}-/.test(s)) return asDate(s);
  const day = weekdayOf(s.replace(/^next /, '').slice(0, 3));
  if (day >= 0 && new RegExp(`^(?:next )?${DAY}$`).test(s)) {
    const wanted = (day + 6) % 7;
    // "next friday" is the one in the week after this one; "friday" the first to come.
    if (s.startsWith('next ')) return addDays(today, 7 - weekday + wanted);
    return addDays(today, (wanted - weekday + 7) % 7 || 7);
  }
  const date =
    /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)(?: (\d{4}))?$/.exec(s) ??
    /^([a-z]+) (\d{1,2})(?:st|nd|rd|th)?(?: (\d{4}))?$/.exec(s);
  if (!date) return null;
  const [d, m] = /^\d/.test(date[1]!) ? [date[1]!, date[2]!] : [date[2]!, date[1]!];
  const month = MONTHS.indexOf(m.slice(0, 3)) + 1;
  if (!month) return null;
  const on = (year: number) =>
    asDate(`${year}-${String(month).padStart(2, '0')}-${d.padStart(2, '0')}`);
  if (date[3]) return on(Number(date[3]));
  // Without a year it is the next one to come (29 Feb can be some years off).
  for (let y = Number(today.slice(0, 4)), last = y + 8; y <= last; y++) {
    const day = on(y);
    if (day && day >= today) return day;
  }
  return null;
}

/** Splits the date and repeat typed at the end of a new task from its text. */
export function readTask(
  input: string,
  today: string,
): { text: string; due: string; repeat: string } {
  let text = input.trim();
  let due = '';
  let repeat = '';
  for (;;) {
    const m = TAIL.exec(text);
    // A date is not a task by itself.
    if (!m || !text.slice(0, m.index).trim()) break;
    const date = m[1] ?? m[2];
    if (date) {
      const day = due ? null : readDate(date, today);
      if (!day) break;
      due = day;
    } else {
      if (repeat || !parseRepeat(m[3]!)) break;
      repeat = m[3]!.toLowerCase();
    }
    text = text.slice(0, m.index).trim();
  }
  return { text, due, repeat };
}
