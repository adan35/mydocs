import { useState } from 'react';
import {
  Brain,
  Check,
  FilePlus,
  FolderInput,
  ListChecks,
  ListPlus,
  Palette,
  PencilLine,
  Tag,
  TextCursorInput,
  X,
} from 'lucide-react';
import { canUndoJobs, confirmJobs, undoJobs } from '@/app/aon/chat';
import type { Job } from '@/app/aon/jobs';

const ICONS = {
  add_task: ListPlus,
  change_task: ListChecks,
  move: FolderInput,
  rename: PencilLine,
  tag: Tag,
  append: TextCursorInput,
  create: FilePlus,
  remember: Brain,
  look: Palette,
};

const STATE = {
  running: 'Working…',
  stopped: 'MyDocs closed in the middle of this. Look if it was done before you ask again',
  done: 'Done',
  failed: 'Not done. It may have changed since, ask again',
  skipped: 'Skipped',
  undone: 'Undone',
};

/** What AON prepared, word for word. Nothing happens until Confirm. */
export function JobsCard({ messageId, jobs }: { messageId: string; jobs: Job[] }) {
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const open = jobs.filter((j) => !j.state);
  const chosen = open.filter((j) => !off.has(j.id));
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    await work();
    setBusy(false);
  };
  return (
    <section
      aria-label="Changes to confirm"
      data-testid="aon-jobs"
      className="card flex flex-col gap-2 p-3"
    >
      <ul className="flex flex-col divide-y divide-hairline">
        {jobs.map((j) => (
          <JobRow
            key={j.id}
            job={j}
            pick={open.length > 1 && !busy}
            on={!off.has(j.id)}
            onPick={(on) =>
              setOff((s) => {
                const next = new Set(s);
                if (on) next.delete(j.id);
                else next.add(j.id);
                return next;
              })
            }
          />
        ))}
      </ul>
      {open.length > 0 ? (
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy}
            onClick={() => void run(() => confirmJobs(messageId, new Set()))}
          >
            Not now
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !chosen.length}
            onClick={() => void run(() => confirmJobs(messageId, new Set(chosen.map((j) => j.id))))}
          >
            {busy ? 'Working…' : jobs.length > 1 ? `Confirm ${chosen.length}` : 'Confirm'}
          </button>
        </div>
      ) : (
        canUndoJobs(messageId) && (
          <button
            type="button"
            className="btn btn-secondary h-8 self-end"
            disabled={busy}
            onClick={() => void run(() => undoJobs(messageId))}
          >
            Undo
          </button>
        )
      )}
    </section>
  );
}

function JobRow({
  job,
  pick,
  on,
  onPick,
}: {
  job: Job;
  pick: boolean;
  on: boolean;
  onPick: (on: boolean) => void;
}) {
  const Icon = job.state === 'done' ? Check : job.state === 'failed' ? X : ICONS[job.work.kind];
  const Tag = pick && !job.state ? 'label' : 'div';
  return (
    <li className="py-2 first:pt-0 last:pb-0">
      <Tag className="flex items-start gap-2.5">
        {pick && !job.state ? (
          <input
            type="checkbox"
            className="mt-1 size-4 shrink-0 accent-[var(--primary)]"
            checked={on}
            onChange={(e) => onPick(e.target.checked)}
          />
        ) : (
          <Icon
            size={16}
            className={`mt-1 shrink-0 ${job.state === 'failed' ? 'text-danger' : 'text-primary'}`}
            aria-hidden
          />
        )}
        <span className="min-w-0 flex-1">
          <span
            className={`block font-medium break-words ${job.state === 'skipped' || job.state === 'undone' ? 'text-steel line-through' : 'text-ink'}`}
          >
            {job.title}
          </span>
          {job.details.length > 0 && (
            <span className="block text-caption break-words text-steel">
              {job.details.join(' · ')}
            </span>
          )}
        </span>
      </Tag>
      {job.body && (
        <pre
          tabIndex={0}
          aria-label="Text to write"
          className="mt-1.5 max-h-48 overflow-auto rounded-md bg-surface-soft p-2 font-sans text-caption break-words whitespace-pre-wrap text-ink"
        >
          {job.body}
        </pre>
      )}
      {job.state && (
        <p
          role="status"
          className={`mt-0.5 pl-6.5 text-caption ${job.state === 'failed' ? 'text-danger' : 'text-steel'}`}
        >
          {STATE[job.state]}
        </p>
      )}
    </li>
  );
}
