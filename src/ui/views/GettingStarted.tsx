import { useMemo, useState } from 'react';
import { Check, ChevronRight, X } from 'lucide-react';
import { isNativeApp } from '@/platform';
import { navigate } from '@/app/router';
import { useUi } from '@/app/ui-store';
import { getMilestones, isInstalled } from '@/app/milestones';
import { getWritingLog, writingStats } from '@/app/writing-stats';
import { prefs } from '@/app/prefs';
import * as A from '@/app/actions';
import { useTree } from '../hooks';

const HIDDEN_KEY = 'mydoc:getting-started-hidden';

interface Step {
  id: string;
  label: string;
  hint: string;
  done: boolean;
  run(): void;
}

/**
 * What to try next, ticked off by what the user has actually done. Hidden once
 * every step is done, or when the user closes it.
 */
export function GettingStarted() {
  const tree = useTree()!;
  const [hidden, setHidden] = useState(() => prefs.get(HIDDEN_KEY, false));
  const steps = useMemo<Step[]>(() => {
    const flags = getMilestones();
    const quickOpen = () => useUi.getState().setOverlay('quickopen');
    const list: Step[] = [
      {
        id: 'write',
        label: 'Write a few words',
        hint: "A new document, or today's note",
        done: writingStats(getWritingLog(), 0).total > 0,
        run: () => void A.chooseNewDocument(null, false),
      },
      {
        id: 'link',
        label: 'Link two documents',
        hint: 'Type [[ in a document to pick another',
        done: !!flags.linked,
        run: quickOpen,
      },
      {
        id: 'search',
        label: 'Find a document by name',
        hint: 'Alt + S opens any document in two keystrokes',
        done: !!flags.searched,
        run: quickOpen,
      },
      {
        id: 'star',
        label: 'Star a document',
        hint: 'Keep what you use most one click away',
        done: tree.liveEntries().some((e) => e.favorite),
        run: () => navigate({ name: 'favorites' }),
      },
      {
        id: 'install',
        label: 'Install My Doc',
        hint: 'Opens like an app and works offline',
        done: isInstalled(),
        run: () => navigate({ name: 'download' }),
      },
    ];
    // Inside the installed apps there is nothing left to install.
    return isNativeApp ? list.filter((s) => s.id !== 'install') : list;
  }, [tree]);

  const done = steps.filter((s) => s.done).length;
  if (hidden || done === steps.length) return null;

  return (
    <section
      aria-label="Getting started"
      className="mb-8 rounded-lg border border-hairline bg-surface p-4"
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="section-label flex items-center gap-2">
          Getting started
          <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[12px] font-medium text-primary-soft-ink tabular-nums">
            {done} of {steps.length}
          </span>
        </h2>
        <button
          type="button"
          className="icon-btn"
          aria-label="Hide getting started"
          onClick={() => {
            prefs.set(HIDDEN_KEY, true);
            setHidden(true);
          }}
        >
          <X size={16} />
        </button>
      </div>
      <ol className="grid gap-x-6 gap-y-1 sm:grid-cols-2 lg:grid-cols-3">
        {steps.map((s) => {
          const body = (
            <>
              <span
                className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border ${
                  s.done
                    ? 'border-primary bg-primary text-white'
                    : 'border-hairline-strong text-transparent'
                }`}
                aria-hidden
              >
                <Check size={12} strokeWidth={3} />
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className={`block truncate text-[14px] ${
                    s.done ? 'text-steel line-through decoration-hairline-strong' : 'text-ink'
                  }`}
                >
                  {s.label}
                </span>
                <span className="block text-caption text-steel">{s.hint}</span>
              </span>
            </>
          );
          return (
            <li key={s.id} className="min-w-0">
              {s.done ? (
                <div
                  role="img"
                  aria-label={`${s.label}: done`}
                  className="flex w-full items-start gap-2 py-1 px-1"
                >
                  {body}
                </div>
              ) : (
                <button
                  type="button"
                  className="flex w-full items-start gap-2 rounded-md px-1 py-1 text-left hover:bg-hover"
                  onClick={s.run}
                >
                  {body}
                  <ChevronRight size={16} className="mt-1 shrink-0 text-stone" aria-hidden />
                </button>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
