import { beforeEach, describe, expect, it } from 'vitest';
import { prefs } from './prefs';
import { getWritingLog, recordWritten, writingStats } from './writing-stats';

// Noon local time on each date, so the tests don't depend on the time zone's edges.
const at = (iso: string) => new Date(`${iso}T12:00:00`).getTime();
const DAY = 86_400_000;

const NOON = at('2026-12-20');

function logOf(days: Record<string, number>) {
  prefs.set('mydoc:writing-log', days);
  return getWritingLog();
}

describe('writing log', () => {
  beforeEach(() => prefs.remove('mydoc:writing-log'));

  it('counts words a save adds, never words removed or unchanged text', () => {
    recordWritten('one two three', 'one two', NOON);
    recordWritten('one two three', 'one two three', NOON);
    recordWritten('one', 'one two three', NOON);
    recordWritten('many words pasted in here now', undefined, NOON);
    expect(getWritingLog()).toEqual({ '2026-12-20': 1 });
  });

  it('adds up over a day and caps one save, so a paste is not a day of writing', () => {
    recordWritten('a b c', '', NOON);
    recordWritten('a b c d e f', 'a b c', NOON);
    recordWritten(Array(5000).fill('w').join(' '), 'a b c d e f', NOON);
    expect(getWritingLog()['2026-12-20']).toBe(6 + 2000);
  });

  it('keys by local day and forgets days older than two years', () => {
    recordWritten('a b', '', NOON);
    recordWritten('c d', '', NOON + DAY);
    prefs.set('mydoc:writing-log', { '2020-01-01': 5, '2025-06-01': 5 });
    recordWritten('e f', '', NOON);
    expect(Object.keys(getWritingLog()).sort()).toEqual(['2025-06-01', '2026-12-20']);
  });
});

describe('writingStats', () => {
  beforeEach(() => prefs.remove('mydoc:writing-log'));

  it('is empty and streak-less with no log', () => {
    const s = writingStats({}, 500, NOON);
    expect(s).toMatchObject({ today: 0, goal: 500, streak: 0, best: 0, total: 0 });
    expect(s.days).toHaveLength(26 * 7);
    expect(s.days.at(-1)).toMatchObject({ date: '2026-12-20', words: 0, level: 0 });
  });

  it("keeps yesterday's streak alive until today has words, then counts today", () => {
    const log = logOf({ '2026-12-17': 100, '2026-12-18': 100, '2026-12-19': 100 });
    expect(writingStats(log, 500, NOON).streak).toBe(3);
    log['2026-12-20'] = 10;
    expect(writingStats(log, 500, NOON)).toMatchObject({
      today: 10,
      streak: 4,
      best: 4,
      total: 310,
    });
  });

  it('breaks the streak after a day off and remembers the best run', () => {
    const log = logOf({ '2026-12-10': 10, '2026-12-11': 10, '2026-12-12': 10, '2026-12-14': 10 });
    expect(writingStats(log, 500, NOON)).toMatchObject({ streak: 0, best: 3 });
  });

  it('levels follow the goal, or the busiest day without one', () => {
    const log = logOf({
      '2026-12-15': 100,
      '2026-12-16': 300,
      '2026-12-17': 600,
      '2026-12-18': 2000,
    });
    const level = (s: ReturnType<typeof writingStats>, date: string) =>
      s.days.find((d) => d.date === date)!.level;
    const withGoal = writingStats(log, 600, NOON);
    expect(level(withGoal, '2026-12-15')).toBe(1);
    expect(level(withGoal, '2026-12-16')).toBe(2);
    expect(level(withGoal, '2026-12-17')).toBe(4);
    expect(level(withGoal, '2026-12-18')).toBe(4);
    const noGoal = writingStats(log, 0, NOON);
    expect(level(noGoal, '2026-12-15')).toBe(1);
    expect(level(noGoal, '2026-12-16')).toBe(1);
    expect(level(noGoal, '2026-12-18')).toBe(4);
  });

  it('lists 26 weeks ending today', () => {
    const days = writingStats({}, 500, NOON).days;
    expect(days[0]!.date).toBe('2026-06-22');
    expect(days.at(-1)!.date).toBe('2026-12-20');
  });
});
