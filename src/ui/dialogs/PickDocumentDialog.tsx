import { useMemo, useRef, useState } from 'react';
import type { EntryId } from '@/domain/types';
import { useApp, ws } from '@/app/app-store';
import { Dialog } from '../components/Dialog';
import { FileIcon } from '../components/FileIcon';
import { fuzzyScore } from '../components/fuzzy';
import { useTree } from '../hooks';

const SHOWN = 50;

/** Chooses one text document: the recent ones first, then by name. */
export function PickDocumentDialog({
  title,
  not,
  onPick,
}: {
  title: string;
  not: EntryId;
  onPick(id: EntryId | null): void;
}) {
  const tree = useTree()!;
  const recents = useApp((s) => s.recents);
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const found = useMemo(() => {
    const q = query.trim();
    const recent = new Map(recents.map((r, i) => [r.id, i]));
    return tree
      .liveFiles()
      .filter((e) => e.id !== not && ws().isEditable(e))
      .flatMap((e) => {
        const m = fuzzyScore(q, e.name);
        return m ? [{ e, score: m.score, recent: recent.get(e.id) ?? Infinity }] : [];
      })
      .sort((a, b) => b.score - a.score || a.recent - b.recent || b.e.updatedAt - a.e.updatedAt)
      .slice(0, SHOWN)
      .map((x) => x.e);
  }, [tree, recents, query, not]);
  return (
    <Dialog title={title} onClose={() => onPick(null)} size="md" initialFocus={input}>
      <input
        ref={input}
        type="search"
        className="input mb-2"
        placeholder="Find a document"
        aria-label="Find a document"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && found[0]) {
            e.preventDefault();
            onPick(found[0].id);
          }
        }}
      />
      <ul className="mb-4 h-[45vh] overflow-y-auto rounded-md border border-hairline p-1">
        {found.map((e) => (
          <li key={e.id}>
            <button type="button" className="menu-item w-full" onClick={() => onPick(e.id)}>
              <FileIcon entry={e} className="shrink-0 text-steel" />
              <span className="truncate">{e.name}</span>
              <span className="ml-auto max-w-[45%] truncate text-caption text-steel">
                {tree.dirOf(e.id)}
              </span>
            </button>
          </li>
        ))}
        {!found.length && <li className="p-3 text-caption text-steel">No document matches.</li>}
      </ul>
    </Dialog>
  );
}
