import { useEffect, useState } from 'react';
import { Check, ExternalLink, Loader2, X } from 'lucide-react';
import type { EntryId } from '@/domain/types';
import { appActions, useApp } from '@/app/app-store';
import { navigate } from '@/app/router';
import { cleanClip, saveClip, sendClip, type Clip } from '@/app/clipper';

type Status =
  | { state: 'saving' }
  | { state: 'saved'; id: EntryId }
  /** Saved by the tab that already had My Doc open. */
  | { state: 'relayed' }
  | { state: 'failed'; reason: 'no-answer' | 'save-failed' };

/**
 * The page a clipper bookmarklet opens: saves the clip and says so. Small window
 * friendly, with no workspace around it.
 */
export function ClipView({ clip }: { clip: Clip }) {
  const phase = useApp((s) => s.phase);
  const [status, setStatus] = useState<Status>({ state: 'saving' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (phase === 'loading' || phase === 'error') return;
    // Runs again for each retry. A clip asked for twice while saving is saved once (saveClip).
    let alive = true;
    setStatus({ state: 'saving' });
    (async () => {
      if (phase === 'elsewhere') {
        // Another tab has the workspace: it saves the clip and this window only confirms.
        const handedOver = await sendClip(clip);
        if (alive)
          setStatus(
            handedOver === 'saved'
              ? { state: 'relayed' }
              : { state: 'failed', reason: handedOver === 'failed' ? 'save-failed' : 'no-answer' },
          );
        return;
      }
      try {
        const id = await saveClip(clip);
        if (alive) setStatus({ state: 'saved', id });
      } catch {
        if (alive) setStatus({ state: 'failed', reason: 'save-failed' });
      }
    })();
    return () => {
      alive = false;
    };
  }, [phase, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const clean = cleanClip(clip);
  const close = () => window.close();

  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas p-6">
      <div className="card w-full max-w-sm p-6 text-center">
        <div className="mx-auto mb-4 flex size-12 items-center justify-center rounded-xl bg-primary-soft text-primary-soft-ink">
          {status.state === 'saving' ? (
            <Loader2 size={24} className="animate-spin" aria-hidden />
          ) : status.state === 'failed' ? (
            <X size={24} aria-hidden />
          ) : (
            <Check size={24} aria-hidden />
          )}
        </div>

        {status.state === 'saving' && (
          <>
            <h1 className="text-[18px] font-semibold text-ink">Saving to My Doc…</h1>
            <p className="mt-2 text-[14px] text-slate">Your clip is going into the Inbox folder.</p>
          </>
        )}

        {status.state === 'relayed' && (
          <>
            <h1 className="text-[18px] font-semibold text-ink">Saved to your Inbox</h1>
            <p className="mt-2 text-[14px] text-slate">
              My Doc is open in another window, so it saved the clip. This window can close.
            </p>
          </>
        )}

        {status.state === 'saved' && (
          <>
            <h1 className="text-[18px] font-semibold text-ink">Saved to your Inbox</h1>
            <p className="mt-2 text-[14px] text-slate">
              {clean.text
                ? 'The page link and your selected text are in a new note.'
                : 'The page link is in a new note.'}
            </p>
          </>
        )}

        {status.state === 'failed' && (
          <>
            <h1 className="text-[18px] font-semibold text-ink">Not saved yet</h1>
            <p className="mt-2 text-[14px] text-slate">
              {status.reason === 'no-answer'
                ? 'My Doc is open in another window, but it did not answer. Open it here to save the clip.'
                : 'The note could not be saved. Try again.'}
            </p>
          </>
        )}

        <p className="mt-4 truncate text-caption text-steel" title={clean.title || clean.url}>
          {clean.title || clean.url}
        </p>

        <div className="mt-6 flex flex-wrap justify-center gap-2">
          {status.state === 'saved' && (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                navigate({ name: 'doc', id: status.id });
              }}
            >
              Open the note
            </button>
          )}
          {status.state === 'saved' && (
            <button type="button" className="btn btn-secondary" onClick={close}>
              Close
            </button>
          )}
          {status.state === 'relayed' && (
            <button type="button" className="btn btn-primary" onClick={close}>
              Close this window
            </button>
          )}
          {status.state === 'failed' && (
            <>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() =>
                  status.reason === 'no-answer'
                    ? void appActions.takeOver()
                    : setAttempt((n) => n + 1)
                }
              >
                {status.reason === 'no-answer' ? 'Open My Doc here' : 'Try again'}
              </button>
              <button type="button" className="btn btn-secondary" onClick={close}>
                Close
              </button>
            </>
          )}
        </div>

        {clean.url && (
          <a
            href={clean.url}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-flex items-center gap-1 text-caption text-steel hover:text-ink"
          >
            <ExternalLink size={12} aria-hidden /> Source page
          </a>
        )}
      </div>
    </main>
  );
}
