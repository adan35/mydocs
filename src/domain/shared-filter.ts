import { extensionOf, fileTypeOf, isTextType, OFFICE_KINDS } from './names';

export type SharedKind = 'document' | 'sheet' | 'pdf' | 'image' | 'other';

export const SHARED_KINDS: [SharedKind, string][] = [
  ['document', 'Documents'],
  ['sheet', 'Sheets'],
  ['pdf', 'PDFs'],
  ['image', 'Images'],
  ['other', 'Other files'],
];

export function sharedKind(name: string): SharedKind {
  const ext = extensionOf(name);
  const type = fileTypeOf(name);
  if (['csv', 'tsv', ...OFFICE_KINDS.excel].includes(ext)) return 'sheet';
  if (isTextType(type) || OFFICE_KINDS.word.includes(ext)) return 'document';
  return type === 'pdf' || type === 'image' ? type : 'other';
}

interface Item {
  name: string;
  ownerName: string;
  role: string;
  folder?: string;
}

export interface SharedFilter {
  text: string;
  owner: string;
  kind: SharedKind | '';
  role: 'edit' | 'view' | '';
}

/** Every typed word has to be in the name, the folder or the person's name. */
export function filterShared<T extends Item>(items: T[], f: SharedFilter): T[] {
  const words = f.text.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((i) => {
    const text = `${i.name} ${i.folder ?? ''} ${i.ownerName}`.toLocaleLowerCase();
    return (
      words.every((w) => text.includes(w)) &&
      (!f.owner || i.ownerName === f.owner) &&
      (!f.kind || sharedKind(i.name) === f.kind) &&
      (!f.role || (i.role === 'edit') === (f.role === 'edit'))
    );
  });
}
