import { describe, expect, it } from 'vitest';
import { currentSprint, editSprint, readSprints, sprintEnd, SPRINTS_STARTER } from './sprints';
import { extractTasks, insertTask, tickTask, withSprint } from './tasks';

const one = { id: 1, name: 'Launch | site', start: '2026-12-28', end: '2027-01-03', done: false };

describe('sprints', () => {
  it('keeps the list as table rows, touching only the row it changes', () => {
    expect(readSprints('# Sprints\n| 1 | A | 2026-12-28 | 2027-01-03 | |')).toBeNull();
    const src = `${SPRINTS_STARTER}\nMy own words.\n`;
    const added = editSprint(src, 1, one);
    expect(readSprints(added)).toEqual([{ ...one, name: 'Launch site' }]);
    expect(added).toContain('My own words.');
    const two = editSprint(added, 2, { ...one, id: 2, name: '', start: '2026-12-01' });
    expect(readSprints(two)!.map((s) => s.name)).toEqual(['Sprint 2', 'Launch site']);
    const done = editSprint(two, 1, { ...one, done: true });
    expect(readSprints(done)!.find((s) => s.id === 1)!.done).toBe(true);
    expect(editSprint(editSprint(done, 1, null), 2, null)).toBe(src);
  });

  it('starts a table again when someone removed it, and skips rows it cannot read', () => {
    const bare = '---\r\nmydocs: sprints\r\n---\r\nGone';
    expect(readSprints(editSprint(bare, 1, one))).toHaveLength(1);
    const odd = `${SPRINTS_STARTER}| 1 | A | 2026-13-28 | 2027-01-03 | |\n| 2 | B | 2027-01-03 | 2026-12-28 | |\n`;
    expect(readSprints(odd)).toEqual([]);
  });

  it('knows how long a week, two weeks and a month are', () => {
    expect(sprintEnd('2026-12-29', 'week')).toBe('2027-01-04');
    expect(sprintEnd('2026-12-29', 'fortnight')).toBe('2027-01-11');
    expect(sprintEnd('2027-01-01', 'month')).toBe('2027-01-31');
  });

  it('shows the running sprint, then one waiting to be finished, then the next', () => {
    const s = (id: number, start: string, end: string) => ({ ...one, id, start, end });
    const old = s(1, '2026-12-01', '2026-12-07');
    const month = s(2, '2026-12-08', '2027-01-07');
    const week = s(3, '2026-12-28', '2027-01-03');
    const next = s(4, '2027-02-01', '2027-02-07');
    expect(currentSprint([old, month, week, next], '2026-12-29')?.id).toBe(3);
    expect(currentSprint([old, next], '2026-12-29')?.id).toBe(1);
    expect(currentSprint([next], '2026-12-29')?.id).toBe(4);
    expect(currentSprint([], '2026-12-29')).toBeUndefined();
  });
});

describe('a task in a sprint', () => {
  it('has the sprint as a tag before its dates, and not in its title', () => {
    const raw = '- [ ] Write copy 🔁 every week 📅 2026-12-30 ^a1\r';
    const planned = withSprint(raw, 3, 'doing');
    expect(planned).toBe('- [ ] Write copy #sprint/3/doing 🔁 every week 📅 2026-12-30 ^a1\r');
    const [t] = extractTasks(planned);
    expect([t!.title, t!.sprint, t!.state, t!.due]).toEqual([
      'Write copy',
      3,
      'doing',
      '2026-12-30',
    ]);
    expect(withSprint(planned, 4)).toBe(raw.replace('copy', 'copy #sprint/4'));
    expect(withSprint(planned, 0)).toBe(raw);
  });

  it('leaves other tags, code and links alone', () => {
    const raw = '- [ ] `#sprint/1` #sprint/one #sprint/2/x [[a #sprint/5 b]] #work';
    expect(extractTasks(raw)[0]!.sprint).toBe(0);
    expect(withSprint(raw, 0)).toBe(raw);
    expect(withSprint(withSprint(raw, 7), 0)).toBe(raw);
    const code = '- [ ] Type `🔁 every day` here';
    expect(withSprint(code, 1)).toBe(`${code} #sprint/1`);
  });

  it('comes back unplanned when it repeats, and can be added planned', () => {
    const src = '- [ ] Bins #sprint/3 🔁 every day 📅 2026-12-29\n';
    expect(tickTask(src, extractTasks(src)[0]!, '2026-12-29')).toBe(
      '- [x] Bins #sprint/3 🔁 every day 📅 2026-12-29\n- [ ] Bins 🔁 every day 📅 2026-12-30\n',
    );
    expect(insertTask('', 'Call', '2026-12-30', '', 2)).toBe(
      '- [ ] Call #sprint/2 📅 2026-12-30\n',
    );
  });
});
