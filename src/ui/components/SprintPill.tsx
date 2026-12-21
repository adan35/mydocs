import { useEffect, useState } from 'react';
import { Timer, X, Check } from 'lucide-react';
import { sprintWords, useSprint } from '@/app/sprint';
import { toast } from '@/app/toast-store';

function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** The small timer shown while a writing sprint runs, with the words written so far. */
export function SprintPill() {
  const active = useSprint((s) => s.active);
  const [now, setNow] = useState(Date.now);
  const words = active ? sprintWords(now) : 0;

  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [active]);

  const end = () => {
    const result = useSprint.getState().finish();
    if (!result) return;
    toast({
      message:
        result.words > 0
          ? `Sprint complete: ${result.words.toLocaleString()} word${result.words === 1 ? '' : 's'} in ${result.elapsedMin} min.`
          : 'Sprint over. Nothing written this time.',
      tone: result.words > 0 ? 'success' : 'info',
    });
  };

  // The sprint ends by itself when the time is up.
  useEffect(() => {
    if (!active) return;
    const left = active.endsAt - Date.now();
    if (left <= 0) return end();
    const id = setTimeout(end, left + 50);
    return () => clearTimeout(id);
  }, [active]);

  const done = active ? now >= active.endsAt : false;
  if (!active) return null;

  const minutes = Math.round((active.endsAt - active.startedAt) / 60_000);
  return (
    <div
      role="status"
      aria-label={`Writing sprint: ${clock(active.endsAt - now)} left, ${words} words`}
      className="fixed bottom-20 left-1/2 z-40 flex -translate-x-1/2 items-center gap-1 rounded-full border border-hairline bg-surface py-1.5 pr-1.5 pl-3 shadow-2 md:bottom-4"
    >
      <Timer size={14} className="text-primary" aria-hidden />
      <span
        className={`text-[14px] font-semibold tabular-nums ${done ? 'text-primary' : 'text-ink'}`}
      >
        {clock(active.endsAt - now)}
      </span>
      <span className="text-caption text-steel tabular-nums">+{words.toLocaleString()} words</span>
      <button
        type="button"
        className="icon-btn rounded-full hover:bg-hover"
        aria-label={`End the ${minutes}-minute sprint now`}
        onClick={end}
      >
        <Check size={14} />
      </button>
      <button
        type="button"
        className="icon-btn rounded-full hover:bg-hover"
        aria-label="Stop the sprint without saving a result"
        onClick={() => useSprint.setState({ active: null })}
      >
        <X size={14} />
      </button>
    </div>
  );
}
