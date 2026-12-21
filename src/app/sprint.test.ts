import { beforeEach, describe, expect, it } from 'vitest';
import { prefs } from './prefs';
import { recordWritten } from './writing-stats';
import { SPRINT_MINUTES, sprintWords, useSprint } from './sprint';

const NOON = new Date(2026, 11, 21, 12).getTime();
const MIN = 60_000;

describe('writing sprint', () => {
  beforeEach(() => {
    prefs.remove('mydoc:writing-log');
    prefs.remove('mydoc:last-sprint');
    useSprint.setState({ active: null, last: null });
  });

  it('counts the words written since it began, and only those', () => {
    recordWritten('already here', '', NOON - 5 * MIN);
    useSprint.getState().start(25, NOON);
    expect(sprintWords(NOON + MIN)).toBe(0);
    recordWritten('already here and more words now', 'already here', NOON + 2 * MIN);
    expect(sprintWords(NOON + 2 * MIN)).toBe(4);
    const result = useSprint.getState().finish(NOON + 3 * MIN);
    expect(result).toMatchObject({ words: 4, minutes: 25, elapsedMin: 3 });
    expect(useSprint.getState().active).toBeNull();
    expect(useSprint.getState().last?.words).toBe(4);
    // Remembered for the next launch.
    expect(prefs.get('mydoc:last-sprint', null)).toMatchObject({ words: 4, minutes: 25 });
  });

  it('ignores a second start while one runs, and ending with none does nothing', () => {
    expect(useSprint.getState().finish()).toBeNull();
    useSprint.getState().start(15, NOON);
    useSprint.getState().start(45, NOON + MIN);
    expect(useSprint.getState().active?.endsAt).toBe(NOON + 15 * MIN);
  });

  it('counts nothing when the day changes under it', () => {
    useSprint.getState().start(45, NOON);
    recordWritten('late night words', '', NOON + 26 * 60 * MIN);
    expect(sprintWords(NOON + 26 * 60 * MIN)).toBe(0);
    expect(SPRINT_MINUTES).toEqual([15, 25, 45]);
  });
});
