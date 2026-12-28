import { Pause, Play, Volume2, X } from 'lucide-react';
import { nextRate, pauseReading, stopReading, useReadAloud } from '@/app/read-aloud';

/** Shown while a document is read aloud: pause, speed and stop. */
export function ReadAloudPill() {
  const { title, chunks, at, paused, rate } = useReadAloud();
  if (at < 0) return null;
  return (
    <div
      role="group"
      aria-label={`Reading ${title} aloud`}
      className="fixed bottom-32 left-1/2 z-40 flex max-w-[calc(100vw-24px)] -translate-x-1/2 items-center gap-1 rounded-full border border-hairline bg-surface py-1.5 pr-1.5 pl-3 shadow-2 md:bottom-16"
    >
      <Volume2 size={14} className="shrink-0 text-primary" aria-hidden />
      <span className="max-w-[200px] truncate text-[14px] font-medium text-ink">{title}</span>
      <span className="px-1 text-caption text-steel tabular-nums">
        {Math.round((at / chunks.length) * 100)}%
      </span>
      <button
        type="button"
        className="icon-btn rounded-full text-caption tabular-nums"
        aria-label={`Speed: ${rate}×. Change`}
        onClick={nextRate}
      >
        {rate}×
      </button>
      <button
        type="button"
        className="icon-btn rounded-full"
        aria-label={paused ? 'Continue reading' : 'Pause reading'}
        onClick={pauseReading}
      >
        {paused ? <Play size={14} /> : <Pause size={14} />}
      </button>
      <button
        type="button"
        className="icon-btn rounded-full"
        aria-label="Stop reading"
        onClick={stopReading}
      >
        <X size={14} />
      </button>
    </div>
  );
}
