import { useEffect, useState } from 'react';
import { Phone, Square } from 'lucide-react';
import { useAonDialog, openMeeting } from '@/app/aon/dialog';
import {
  clock,
  finishMeeting,
  resumeMeeting,
  soundAtRisk,
  suspendMeeting,
  useMeeting,
} from '@/app/meeting/meeting';

/** Always visible while a call is followed, so nobody forgets that My Doc is listening. */
export function MeetingPill() {
  const { record, phase, status, error: problem, warning } = useMeeting();
  const error = problem || warning;
  const open = useAonDialog((s) => s.kind === 'meeting');
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    resumeMeeting();
    const onLeave = (e: BeforeUnloadEvent) => {
      if (soundAtRisk()) e.preventDefault();
    };
    addEventListener('beforeunload', onLeave);
    return () => {
      removeEventListener('beforeunload', onLeave);
      suspendMeeting();
    };
  }, []);

  const running = phase === 'live';
  useEffect(() => {
    if (!running) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [running]);

  if (!record || open) return null;
  const text = phase === 'stuck' ? 'Your call needs a look' : error || status || record.title;
  return (
    <div
      role="group"
      aria-label="Call notes"
      className="fixed bottom-32 left-1/2 z-40 flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-1 rounded-full border border-hairline bg-surface py-1.5 pr-1.5 pl-1.5 shadow-2 md:bottom-16"
    >
      <button
        type="button"
        className="tap flex min-w-0 items-center gap-2 rounded-full px-2 py-0.5 hover:bg-hover"
        onClick={openMeeting}
      >
        <Phone
          size={14}
          className={`shrink-0 ${phase === 'stuck' || error ? 'text-danger' : 'text-primary'}`}
          aria-hidden
        />
        {running && (
          <span className="text-[14px] font-semibold text-ink tabular-nums">
            {clock((now - record.startedAt) / 1000)}
          </span>
        )}
        <span className="truncate text-caption text-steel">{text}</span>
      </button>
      {/* Outside the button: a status inside it would leave the button without a name. */}
      <span role="status" className="sr-only">
        {text}
      </span>
      {running && (
        <button
          type="button"
          className="icon-btn shrink-0 rounded-full hover:bg-hover"
          aria-label="End and write notes"
          title="End and write notes"
          onClick={() => void finishMeeting()}
        >
          <Square size={14} />
        </button>
      )}
    </div>
  );
}
