import { describe, expect, it } from 'vitest';
import { editTask, extractTasks, insertTask, toggleTaskAt, withDue } from './tasks';

const DOC = `---
status: x
---
# Plan
- [ ] Call **the bank** 📅 2026-12-30 ^b1
- [x] Done one ✅ 2026-12-01
  1. [ ] nested [[Notes/Plan|the plan]]
- [ ] 
\`\`\`
- [ ] in code
\`\`\`
* [ ] Send it — Sara — due 2026-12-31
- [ ] Odd 📅 2026-02-31
`;

describe('tasks', () => {
  it('finds tasks with their dates and clean titles', () => {
    expect(extractTasks(DOC).map((t) => [t.line, t.title, t.due, t.done])).toEqual([
      [4, 'Call the bank', '2026-12-30', false],
      [5, 'Done one', '', true],
      [6, 'nested the plan', '', false],
      [11, 'Send it — Sara', '2026-12-31', false],
      [12, 'Odd 📅 2026-02-31', '', false],
    ]);
  });

  it('edits the line it was given, even after the document moved', () => {
    const task = extractTasks(DOC)[0]!;
    const moved = DOC.replace('# Plan\n', '# Plan\nNew line\n');
    expect(editTask(moved, task, (l) => toggleTaskAt(l, 0))).toBe(
      moved.replace('- [ ] Call', '- [x] Call'),
    );
    expect(editTask(DOC.replace('Call', 'Ring'), task, (l) => l + '!')).toBeNull();
  });

  it('sets, moves and removes due dates in the format already there', () => {
    expect(withDue('- [ ] a', '2026-12-30')).toBe('- [ ] a 📅 2026-12-30');
    expect(withDue('- [ ] a ^id\r', '2026-12-30')).toBe('- [ ] a 📅 2026-12-30 ^id\r');
    expect(withDue('- [ ] a 📅 2026-12-30 ^id', '2027-01-01')).toBe('- [ ] a 📅 2027-01-01 ^id');
    expect(withDue('- [ ] a — due 2026-12-30', '2027-01-01')).toBe('- [ ] a — due 2027-01-01');
    expect(withDue('- [ ] a 📅 2026-12-30 ^id', '')).toBe('- [ ] a ^id');
  });

  it('adds a task under Tasks, over the empty checkbox first', () => {
    const daily = '# D\n\n## Tasks\n\n- [ ] \n\n## Notes\n';
    const one = insertTask(daily, 'One', '');
    expect(one).toBe('# D\n\n## Tasks\n\n- [ ] One\n\n## Notes\n');
    expect(insertTask(one, 'Two', '2026-12-30')).toBe(
      '# D\n\n## Tasks\n\n- [ ] One\n- [ ] Two 📅 2026-12-30\n\n## Notes\n',
    );
    expect(insertTask('# D\ntext', 'One', '')).toBe('# D\ntext\n\n- [ ] One\n');
  });

  it('finds its line whatever the line ends, and keeps those of the file', () => {
    const [, two] = extractTasks('- [ ] one\r\n- [ ] two\r\n');
    const tick = (l: string) => toggleTaskAt(l, 0);
    expect(editTask('- [ ] one\n- [ ] two\n', two!, tick)).toBe('- [ ] one\n- [x] two\n');
    expect(insertTask('a\r\n', 'One', '')).toBe('a\r\n\r\n- [ ] One\r\n');
  });

  it('leaves dates inside links and code alone', () => {
    const raw = '- [ ] see [[due 2026-01-01 report]] `📅 2026-01-01`';
    expect(extractTasks(raw)[0]!.due).toBe('');
    expect(withDue(raw, '2027-02-02')).toBe(`${raw} 📅 2027-02-02`);
    expect(withDue(`${raw} 📅 2027-02-02`, '')).toBe(raw);
  });
});
