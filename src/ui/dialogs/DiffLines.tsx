import { useMemo } from 'react';
import { hunks, pairRows, type DiffLine } from '@/domain/diff';

/** A small pill group for choosing one of a few values. */
export function Seg<T extends string | boolean>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange(v: T): void;
}) {
  return (
    <div role="group" aria-label={label} className="segmented">
      {options.map(([v, text]) => (
        <button
          key={String(v)}
          type="button"
          aria-pressed={value === v}
          className="segment px-2 text-xs"
          onClick={() => onChange(v)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** The lines two texts differ in, one above the other or side by side. */
export function DiffLines({
  diff,
  whole,
  split,
  className,
}: {
  diff: DiffLine[];
  /** Shows the lines that are the same too. */
  whole: boolean;
  split: boolean;
  className: string;
}) {
  const rows = useMemo(() => (whole ? diff : hunks(diff)), [diff, whole]);
  const pairs = useMemo(() => (split ? pairRows(rows) : null), [rows, split]);
  return (
    <pre
      className={`${className} min-h-0 overflow-auto rounded-md border border-hairline bg-surface-soft py-2 font-mono text-[12.5px] leading-relaxed`}
    >
      {(pairs ?? rows).map((d, i) =>
        'type' in d && d.type === 'gap' ? (
          <div key={i} className="history-gap">
            ⋯ {d.count} unchanged line{d.count === 1 ? '' : 's'}
          </div>
        ) : pairs ? (
          <div key={i} className="grid grid-cols-2 divide-x divide-hairline">
            {[(d as { left?: DiffLine }).left, (d as { right?: DiffLine }).right].map((side, k) => (
              <div
                key={k}
                className="min-w-0 px-3 break-words whitespace-pre-wrap"
                data-diff={side && side.type !== 'same' ? side.type : undefined}
              >
                {side?.text || ' '}
              </div>
            ))}
          </div>
        ) : (
          <div key={i} className="px-3" data-diff={(d as DiffLine).type}>
            <span className="mr-2 inline-block w-3 select-none text-stone" aria-hidden>
              {(d as DiffLine).type === 'add' ? '+' : (d as DiffLine).type === 'del' ? '−' : ' '}
            </span>
            {(d as DiffLine).text || ' '}
          </div>
        ),
      )}
    </pre>
  );
}
