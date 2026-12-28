import {
  File,
  FileCode2,
  FileImage,
  FileJson,
  FileText,
  Folder,
  FolderOpen,
  FileType2,
  Sheet,
  type LucideProps,
} from 'lucide-react';
import type { Entry, EntryId } from '@/domain/types';
import { useApp } from '@/app/app-store';
import { OFFICE_KINDS, extensionOf, fileTypeOf } from '@/domain/names';

export function FileIcon({
  entry,
  open,
  ...props
}: { entry: Pick<Entry, 'kind' | 'name'> & { id?: EntryId }; open?: boolean } & LucideProps) {
  const emoji = useApp((s) => (entry.id && s.session?.knowledge.propsOf(entry.id)?.icon) || '');
  const p = { size: 16, strokeWidth: 1.75, 'aria-hidden': true, ...props };
  if (entry.kind === 'folder') return open ? <FolderOpen {...p} /> : <Folder {...p} />;
  if (emoji)
    return (
      <span
        aria-hidden
        className={`inline-flex items-center justify-center leading-none ${props.className ?? ''}`}
        style={{ width: p.size, height: p.size, fontSize: Number(p.size) * 0.95 }}
      >
        {emoji}
      </span>
    );
  const type = fileTypeOf(entry.name);
  const ext = extensionOf(entry.name);
  if (type === 'markdown') return <FileText {...p} />;
  if (type === 'image') return <FileImage {...p} />;
  if (type === 'pdf') return <FileType2 {...p} />;
  if (ext === 'json') return <FileJson {...p} />;
  if (['csv', 'tsv', 'unl', ...OFFICE_KINDS.excel].includes(ext)) return <Sheet {...p} />;
  if (type === 'code' || type === 'data') return <FileCode2 {...p} />;
  if (type === 'text' || OFFICE_KINDS.word.includes(ext)) return <FileText {...p} />;
  return <File {...p} />;
}
