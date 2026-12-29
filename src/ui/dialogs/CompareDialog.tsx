import { useMemo, useState } from 'react';
import type { EntryId } from '@/domain/types';
import { diffLines } from '@/domain/diff';
import { ws } from '@/app/app-store';
import { useEditor } from '@/app/editor-store';
import { Dialog } from '../components/Dialog';
import { useMediaQuery } from '../hooks';
import { DiffLines, Seg } from './DiffLines';

/** What two documents have in common and where they differ. */
export function CompareDialog({ a, b, onClose }: { a: EntryId; b: EntryId; onClose(): void }) {
  const wide = useMediaQuery('(min-width: 640px)');
  const [split, setSplit] = useState(true);
  const [whole, setWhole] = useState(false);
  const buffers = useEditor((s) => s.buffers);
  const textOf = (id: EntryId) =>
    (buffers[id]?.text ?? ws().allTexts().get(id) ?? '').replace(/\r\n/g, '\n');
  const [left, right] = [textOf(a), textOf(b)];
  const diff = useMemo(() => diffLines(left, right), [left, right]);
  const changes = diff.filter((d) => d.type !== 'same').length;
  const [nameA, nameB] = [a, b].map((id) => ws().tree.pathOf(id));
  return (
    <Dialog
      title="Compare documents"
      onClose={onClose}
      size="lg"
      fullscreen
      footer={
        <button type="button" className="btn btn-secondary" onClick={onClose}>
          Close
        </button>
      }
    >
      <div className="flex h-full flex-col">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          {wide && (
            <Seg<boolean>
              label="Layout"
              value={split}
              onChange={setSplit}
              options={[
                [true, 'Side by side'],
                [false, 'Inline'],
              ]}
            />
          )}
          <Seg<boolean>
            label="Lines"
            value={whole}
            onChange={setWhole}
            options={[
              [false, 'Differences only'],
              [true, 'Whole documents'],
            ]}
          />
          <p className="text-caption text-steel" role="status">
            {changes
              ? `${changes.toLocaleString()} different line${changes === 1 ? '' : 's'}`
              : 'These documents are identical.'}
          </p>
        </div>
        <div
          className={`grid gap-1 pb-1.5 text-[13px] font-medium ${split && wide ? 'grid-cols-2' : ''}`}
        >
          {[
            [nameA, 'del'],
            [nameB, 'add'],
          ].map(([name, side]) => (
            <p
              key={side}
              className="min-w-0 truncate rounded-md px-3 py-1"
              data-diff={side}
              style={{ textDecoration: 'none' }}
            >
              {side === 'del' ? '− ' : '+ '}
              {name}
            </p>
          ))}
        </div>
        {changes > 0 && (
          <DiffLines diff={diff} whole={whole} split={split && wide} className="flex-1" />
        )}
      </div>
    </Dialog>
  );
}
