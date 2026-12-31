import { useEffect, useMemo, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { aiSource } from '@/app/ai';
import { makeBrief, savedBrief, type Brief } from '@/app/aon/brief';
import { openCapture, openMeeting, openTidy } from '@/app/aon/dialog';
import { toggleAon } from '@/app/aon/chat';
import { meetingsAvailable } from '@/app/meeting/settings';
import { navigate } from '@/app/router';
import { useSettings } from '@/app/settings-store';
import { renderMarkdown } from '@/lib/markdown/render';

/** Home's AON section: today's brief plus the ways to hand AON some work. */
export default function AonHome() {
  const [brief, setBrief] = useState<Brief | null>(() => savedBrief());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const abort = useRef<AbortController | null>(null);
  const noKey = ['none', 'sign-in'].includes(aiSource());
  useEffect(() => () => abort.current?.abort(), []);
  const html = useMemo(() => (brief ? renderMarkdown(brief.text).html : ''), [brief]);

  const run = async () => {
    setBusy(true);
    setError('');
    const { signal } = (abort.current = new AbortController());
    try {
      setBrief(await makeBrief(signal));
    } catch (e) {
      if (!signal.aborted)
        setError(e instanceof Error ? e.message : 'AON could not write the brief.');
    } finally {
      if (abort.current?.signal === signal) setBusy(false);
    }
  };

  const auto = useSettings((s) => s.autoBrief);
  useEffect(() => {
    if (auto && !noKey && !brief) void run();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when Home opens
  }, []);

  // Not set up yet: one quiet line instead of a card of buttons that can't work.
  if (noKey && !brief)
    return (
      <section aria-label="AON" className="workspace-safety-quiet mb-8">
        <Sparkles size={16} className="shrink-0" aria-hidden />
        <p className="min-w-0 flex-1">
          AON can write your daily brief, file captures and tidy your workspace.
        </p>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => navigate({ name: 'settings' })}
        >
          Set up AON
        </button>
      </section>
    );
  return (
    <section aria-label="AON" className="mb-8">
      <h2 className="section-label mb-2 flex items-center gap-1.5">
        <Sparkles size={12} aria-hidden /> AON
      </h2>
      <div className="card flex flex-col gap-3 p-4">
        {brief ? (
          <div className="prose" dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <p className="text-steel">
            {noKey
              ? 'Add an API key or a local model in Settings to let AON write your daily brief, file captures and tidy your workspace.'
              : 'Get a short brief of what is due, what is open and what changed lately.'}
          </p>
        )}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {noKey && !brief ? (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => navigate({ name: 'settings' })}
            >
              Set up AON
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy || noKey}
              onClick={() => void run()}
            >
              {busy ? 'Writing…' : brief ? 'Refresh brief' : 'Get my brief'}
            </button>
          )}
          {meetingsAvailable && (
            <button type="button" className="btn btn-secondary" onClick={openMeeting}>
              Notes on a call
            </button>
          )}
          <button type="button" className="btn btn-secondary" onClick={() => openCapture()}>
            Capture
          </button>
          <button type="button" className="btn btn-secondary" onClick={openTidy}>
            Tidy up
          </button>
          <button type="button" className="btn btn-secondary" onClick={toggleAon}>
            Ask AON
          </button>
        </div>
      </div>
    </section>
  );
}
