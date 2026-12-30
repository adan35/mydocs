import { describe, expect, it } from 'vitest';
import { Tree } from '@/domain/tree';
import type { Entry } from '@/domain/types';
import { filesToShare } from './teams';

const e = (
  id: string,
  parentId: string | null,
  name: string,
  extra: Partial<Entry> = {},
): Entry => ({
  id,
  parentId,
  name,
  kind: name.includes('.') ? 'file' : 'folder',
  createdAt: 0,
  updatedAt: 0,
  size: 1,
  ...extra,
});

describe('files to share', () => {
  const tree = new Tree([
    e('work', null, 'Work'),
    e('plans', 'work', 'Plans'),
    e('a', 'plans', 'a.md'),
    e('sub', 'plans', 'Sub'),
    e('b', 'sub', 'b.xlsx'),
    e('assets', 'plans', 'assets'),
    e('pic', 'assets', 'pic.png'),
    e('old', 'plans', 'old.md', { trashedAt: 1 }),
    e('loose', null, 'loose.md'),
  ]);
  const paths = (ids: string[]) =>
    filesToShare(tree, ids)
      .map((i) => `${i.folder ?? ''}|${i.entry.name}`)
      .sort();
  it('takes a folder whole, without trash, attachments or the path above it', () => {
    expect(paths(['plans', 'loose'])).toEqual(['Plans/Sub|b.xlsx', 'Plans|a.md', '|loose.md']);
  });
  it('still shares an attachments folder picked by itself', () => {
    expect(paths(['assets'])).toEqual(['assets|pic.png']);
  });
});
