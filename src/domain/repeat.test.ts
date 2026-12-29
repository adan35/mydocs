import { describe, expect, it } from 'vitest';
import { nextDate, parseRepeat } from './repeat';
import { readDate, readTask } from './when';
import { extractTasks, insertTask, tickTaskAt, withDue, withRepeat } from './tasks';

const next = (rule: string, due: string, today: string) => nextDate(parseRepeat(rule)!, due, today);

describe('repeat rules', () => {
  // 2026-12-28 is a Monday.
  it('finds the next date', () => {
    expect(next('every day', '2026-12-28', '2026-12-28')).toBe('2026-12-29');
    expect(next('every 2 weeks', '2026-12-28', '2026-12-28')).toBe('2027-01-11');
    expect(next('every weekday', '2027-01-01', '2027-01-01')).toBe('2027-01-04');
    expect(next('every Monday, Friday', '2026-12-28', '2026-12-28')).toBe('2027-01-01');
    expect(next('every 2 weeks on Monday', '2026-12-28', '2026-12-28')).toBe('2027-01-11');
    expect(next('every month', '2027-01-31', '2027-01-31')).toBe('2027-02-28');
    expect(next('every month', '2027-01-31', '2027-03-01')).toBe('2027-03-31');
    expect(next('every year', '2028-02-29', '2028-02-29')).toBe('2029-02-28');
  });
  it('skips missed turns, and moves on when ticked early', () => {
    expect(next('every day', '2026-12-01', '2026-12-28')).toBe('2026-12-28');
    expect(next('every week', '2026-12-01', '2026-12-28')).toBe('2026-12-29');
    expect(next('every month', '1990-01-15', '2026-12-28')).toBe('2027-01-15');
    expect(next('every weekday', '1990-01-15', '2026-12-28')).toBe('2026-12-28');
    expect(next('every week', '2027-01-05', '2026-12-28')).toBe('2027-01-12');
    expect(next('every 3 days when done', '2026-12-01', '2026-12-28')).toBe('2026-12-31');
    expect(next('every week', '', '2026-12-28')).toBe('2027-01-04');
  });
  it('leaves rules it does not know', () => {
    for (const r of ['every month on the 2nd', 'every 0 days', 'every blue moon', 'weekly', ''])
      expect(parseRepeat(r)).toBeNull();
  });
});

describe('ticking a repeating task', () => {
  it('adds the next turn below its sub-items', () => {
    const src =
      '- [ ] Rent 🔁 every month 🛫 2026-12-27 📅 2026-12-28 ^r1\n  - note\n- [ ] Other\n';
    expect(tickTaskAt(src, 0, '2026-12-28')).toBe(
      '- [x] Rent 🔁 every month 🛫 2026-12-27 📅 2026-12-28 ^r1\n  - note\n' +
        '- [ ] Rent 🔁 every month 🛫 2027-01-27 📅 2027-01-28\n- [ ] Other\n',
    );
  });
  it('keeps line ends, and only toggles everything else', () => {
    expect(tickTaskAt('- [ ] a 🔁 every day\r\n- [ ] b\r\n', 0, '2026-12-28')).toBe(
      '- [x] a 🔁 every day\r\n- [ ] a 🔁 every day 📅 2026-12-29\r\n- [ ] b\r\n',
    );
    expect(tickTaskAt('- [x] a 🔁 every day', 0, '2026-12-28')).toBe('- [ ] a 🔁 every day');
    expect(tickTaskAt('- [ ] a 🔁 every blue moon', 0, '2026-12-28')).toBe(
      '- [x] a 🔁 every blue moon',
    );
  });
  it('keeps CRLF when the task ends the file', () => {
    expect(tickTaskAt('x\r\n- [ ] a 🔁 every day', 1, '2026-12-28')).toBe(
      'x\r\n- [x] a 🔁 every day\r\n- [ ] a 🔁 every day 📅 2026-12-29',
    );
  });
  it('replaces a rule it does not know, and hides comments', () => {
    expect(withRepeat('- [ ] a 🔁 every month on the 15th 📅 2026-12-15', 'every week')).toBe(
      '- [ ] a 🔁 every week 📅 2026-12-15',
    );
    expect(extractTasks('- [ ] ==Book it==%%why?%%')[0]!.title).toBe('Book it');
  });
  it('writes and reads the repeat', () => {
    expect(withRepeat('- [ ] a 📅 2026-12-28 ^x\r', 'every week')).toBe(
      '- [ ] a 🔁 every week 📅 2026-12-28 ^x\r',
    );
    expect(withRepeat('- [ ] a ^x\r', 'every week')).toBe('- [ ] a 🔁 every week ^x\r');
    expect(withRepeat('- [ ] a 🔁 every week 📅 2026-12-28', '')).toBe('- [ ] a 📅 2026-12-28');
    const line = withDue(withRepeat('- [ ] a', 'every 2 days'), '2026-12-28');
    expect(extractTasks(line)[0]).toMatchObject({
      title: 'a',
      repeat: 'every 2 days',
      due: '2026-12-28',
    });
    expect(insertTask('', 'a', '2026-12-28', 'every day')).toBe(
      '- [ ] a 🔁 every day 📅 2026-12-28\n',
    );
  });
});

describe('typed dates', () => {
  const T = '2026-12-28';
  it('reads common phrases', () => {
    const cases: Record<string, string | null> = {
      today: T,
      tomorrow: '2026-12-29',
      friday: '2027-01-01',
      Monday: '2027-01-04',
      'next friday': '2027-01-08',
      'next week': '2027-01-04',
      'in 3 days': '2026-12-31',
      '12 jan': '2027-01-12',
      'December 30th': '2026-12-30',
      '29 feb': '2028-02-29',
      '31 feb': null,
      '2026-13-01': null,
      someday: null,
    };
    for (const [k, v] of Object.entries(cases)) expect([k, readDate(k, T)]).toEqual([k, v]);
  });
  it('takes them only from the end of a task', () => {
    expect(readTask('Pay rent friday every month', T)).toEqual({
      text: 'Pay rent',
      due: '2027-01-01',
      repeat: 'every month',
    });
    expect(readTask('Gym every mon and thu', T)).toMatchObject({ text: 'Gym', due: '' });
    expect(readTask('Send report by tomorrow', T)).toMatchObject({
      text: 'Send report',
      due: '2026-12-29',
    });
    expect(readTask('Call Sara by wed', T)).toMatchObject({ text: 'Call Sara', due: '2026-12-30' });
    for (const s of [
      'Read the Friday report',
      'tomorrow',
      'Meet on 31 feb',
      'Walk in the sun',
      'Where the cat sat',
    ])
      expect(readTask(s, T)).toEqual({ text: s, due: '', repeat: '' });
  });
});
