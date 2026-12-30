import { expect, it } from 'vitest';
import { filterShared, sharedKind } from './shared-filter';

const none = { text: '', owner: '', kind: '', role: '' } as const;
const items = [
  { name: 'Plan.md', ownerName: 'Sara', role: 'edit', folder: 'Launch' },
  { name: 'Budget.xlsx', ownerName: 'Sara', role: 'view', folder: 'Launch/Money' },
  { name: 'photo.png', ownerName: 'Bob', role: 'view' },
];
const names = (f: Partial<Parameters<typeof filterShared>[1]>) =>
  filterShared(items, { ...none, ...f }).map((i) => i.name);

it('finds shared documents by name, folder and person', () => {
  expect(names({})).toHaveLength(3);
  expect(names({ text: ' MONEY sara' })).toEqual(['Budget.xlsx']);
  expect(names({ text: 'launch bob' })).toEqual([]);
});

it('combines the filters', () => {
  expect(names({ owner: 'Sara', role: 'view' })).toEqual(['Budget.xlsx']);
  expect(names({ kind: 'image' })).toEqual(['photo.png']);
  expect(names({ kind: 'sheet', role: 'edit' })).toEqual([]);
});

it('knows what kind of file each is', () => {
  expect(['a.docx', 'a.csv', 'a.pdf', 'a.zip', 'a.md'].map(sharedKind)).toEqual([
    'document',
    'sheet',
    'pdf',
    'other',
    'document',
  ]);
});
