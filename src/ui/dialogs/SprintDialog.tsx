import { useRef, useState } from 'react';
import { LENGTHS, sprintEnd, type Sprint } from '@/domain/sprints';
import { asDate } from '@/domain/properties';
import { Dialog } from '../components/Dialog';
import { sprintSpan } from '../views/due';

/** A sprint's name and dates. Picking a length sets the end; any other end date works too. */
export function SprintDialog({
  initial,
  isNew,
  onClose,
}: {
  initial: Sprint;
  isNew: boolean;
  onClose(sprint: Sprint | null): void;
}) {
  const [name, setName] = useState(initial.name);
  const [start, setStart] = useState(initial.start);
  const [end, setEnd] = useState(initial.end);
  const setDates = (from: string, to: string) => {
    // A name that is just the dates changes along with them.
    if (asDate(from) && asDate(to) && (!name.trim() || name === sprintSpan(start, end)))
      setName(sprintSpan(from, to));
    setStart(from);
    setEnd(to);
  };
  const input = useRef<HTMLInputElement>(null);
  const length = asDate(start) && LENGTHS.find((l) => sprintEnd(start, l.id) === end);
  const error =
    !asDate(start) || !asDate(end)
      ? 'Choose a first and a last day.'
      : end < start
        ? 'The last day is before the first.'
        : null;
  const date = (id: string, label: string, value: string, set: (v: string) => void) => (
    <div className="min-w-0 flex-1">
      <label className="mb-1.5 block text-caption font-medium text-slate" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="date"
        className="input"
        value={value}
        aria-invalid={!!error}
        aria-describedby={error ? 'sprint-error' : undefined}
        onChange={(e) => set(e.target.value)}
      />
    </div>
  );
  return (
    <Dialog
      title={isNew ? 'New sprint' : 'Edit sprint'}
      description="A sprint is a stretch of time with the tasks you plan to finish in it, from all your projects."
      onClose={() => onClose(null)}
      initialFocus={input}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={() => onClose(null)}>
            Cancel
          </button>
          <button type="submit" form="sprint-form" className="btn btn-primary" disabled={!!error}>
            {isNew ? 'Create sprint' : 'Save'}
          </button>
        </>
      }
    >
      <form
        id="sprint-form"
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!error)
            onClose({ ...initial, name: name.trim() || `Sprint ${initial.id}`, start, end });
        }}
      >
        <div>
          <label className="mb-1.5 block text-caption font-medium text-slate" htmlFor="sprint-name">
            Name
          </label>
          <input
            id="sprint-name"
            ref={input}
            className="input"
            maxLength={80}
            autoComplete="off"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div>
          <div className="mb-1.5 text-caption font-medium text-slate">How long</div>
          <div className="segmented w-fit" role="group" aria-label="How long">
            {LENGTHS.map((l) => (
              <button
                key={l.id}
                type="button"
                className="segment px-3"
                aria-pressed={length === l}
                disabled={!asDate(start)}
                onClick={() => setDates(start, sprintEnd(start, l.id))}
              >
                {l.label}
              </button>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap gap-3">
          {date('sprint-start', 'First day', start, (v) => {
            setDates(v, length && asDate(v) ? sprintEnd(v, length.id) : end);
          })}
          {date('sprint-end', 'Last day', end, (v) => setDates(start, v))}
        </div>
        {error && (
          <p id="sprint-error" className="text-caption text-danger" role="alert">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
