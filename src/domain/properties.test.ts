import { describe, expect, it } from 'vitest';
import { asDate, readProps, setProperty } from './properties';
import { addTag, removeTag } from './tags';

const VAULT = `---
# keep me
aliases: ["A b"]
Status: Waiting   # why
tags: [one, two]
due: 2026-12-30
nested:
    deep: 'x'
---
# Body
`;

describe('document properties', () => {
  it('reads status and due, whatever the case of the key', () => {
    expect(readProps(VAULT)).toEqual({
      status: 'Waiting',
      due: '2026-12-30',
      icon: '',
      project: false,
      archived: false,
      editable: true,
    });
    expect(readProps('# No front matter')).toEqual({
      status: '',
      due: '',
      icon: '',
      project: false,
      archived: false,
      editable: true,
    });
    expect(readProps('---\ndue: next week\n---\n').due).toBe('next week');
    expect(readProps('---\nstatus:\n  - a\n  - b\n---\n').status).toBe('a, b');
  });

  it('changes one field and leaves every other byte alone', () => {
    expect(setProperty(VAULT, 'status', 'Done')).toBe(
      VAULT.replace('Status: Waiting ', 'Status: Done '),
    );
    expect(setProperty(VAULT, 'due', '2027-01-02')).toBe(VAULT.replace('2026-12-30', '2027-01-02'));
    expect(setProperty(VAULT, 'due', null)).toBe(VAULT.replace('due: 2026-12-30\n', ''));
    expect(setProperty(VAULT, 'tags', ['one', 'three'])).toBe(
      VAULT.replace('[one, two]', '[one, three]'),
    );
  });

  it('adds a field, creates the block, and removes an emptied one', () => {
    expect(setProperty('---\na: 1\n---\nx', 'status', 'Idea')).toBe(
      '---\na: 1\nstatus: Idea\n---\nx',
    );
    expect(setProperty('# T\n', 'status', 'Idea')).toBe('---\nstatus: Idea\n---\n# T\n');
    expect(setProperty('---\nstatus: Idea\n---\n# T\n', 'status', null)).toBe('# T\n');
    expect(setProperty('---\nstatus:\na: 1\n---\n', 'status', 'Idea')).toBe(
      '---\nstatus: Idea\na: 1\n---\n',
    );
    expect(setProperty('---\na: 1\ndue: 2026-01-01\n---\nx', 'due', null)).toBe(
      '---\na: 1\n---\nx',
    );
    expect(setProperty('---\ntags:\n  - a\n  - b\nz: 1\n---\n', 'tags', ['a'])).toBe(
      '---\ntags:\n  - a\nz: 1\n---\n',
    );
  });

  it('quotes values that YAML would misread, and keeps Windows line ends', () => {
    const out = setProperty('---\r\na: 1\r\n---\r\nx', 'status', 'yes: no')!;
    expect(out).toBe('---\r\na: 1\r\nstatus: "yes: no"\r\n---\r\nx');
    expect(readProps(out).status).toBe('yes: no');
  });

  it('refuses front matter it cannot read, and tags do not wipe it either', () => {
    const broken = '---\na: [1\nb: "x\n---\nbody';
    expect(setProperty(broken, 'status', 'Done')).toBeNull();
    expect(readProps(broken).editable).toBe(false);
    expect(addTag(broken, 'new')).toBe(broken);
  });

  it('tag edits keep comments', () => {
    expect(addTag(VAULT, 'three')).toContain('# keep me');
    expect(removeTag(VAULT, 'two')).toBe(VAULT.replace('[one, two]', '[one]'));
  });

  it('knows real dates', () => {
    expect(asDate('2026-02-28')).toBe('2026-02-28');
    expect(asDate('2026-02-30')).toBeNull();
    expect(asDate('soon')).toBeNull();
  });

  it('takes an emoji as icon, not the icon names other apps write', () => {
    for (const e of ['🚀', '❤️', '🗂️', '👨‍👩‍👧', '👍🏽', '🇵🇰', '1️⃣'])
      expect(readProps(`---\nicon: ${e}\n---\n`).icon).toBe(e);
    for (const e of ['LiRocket', '12', '🚀🚀 go', ''])
      expect(readProps(`---\nicon: ${e}\n---\n`).icon).toBe('');
  });
});
