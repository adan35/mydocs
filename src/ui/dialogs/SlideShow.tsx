import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import type { EntryId } from '@/domain/types';
import { splitSlides } from '@/domain/slides';
import { ws } from '@/app/app-store';
import { editorActions } from '@/app/editor-store';
import { useRouter } from '@/app/router';
import { Preview } from '../document/Preview';
import { restoreFocus } from '../focus';
import { lockBackground } from '../modal';

/** Shows a document as slides, over the whole screen where the browser allows it. */
export function SlideShow({ entryId, onClose }: { entryId: EntryId; onClose(): void }) {
  const slides = useMemo(
    () => splitSlides(editorActions.textOf(entryId) ?? ws().allTexts().get(entryId) ?? ''),
    [entryId],
  );
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const go = useCallback(
    (to: number) => setAt(Math.max(0, Math.min(slides.length - 1, to))),
    [slides],
  );

  useEffect(() => {
    const el = box.current!;
    const previous = document.activeElement as HTMLElement | null;
    const unlock = lockBackground();
    el.focus();
    let full = false;
    // Refused on iPhones and without a click just before: the window is then filled instead.
    el.requestFullscreen?.().then(
      () => {
        full = true;
        if (!el.isConnected) void document.exitFullscreen();
      },
      () => {},
    );
    // Esc leaves full screen without reaching the page as a key.
    const onFull = () => full && !document.fullscreenElement && close.current();
    document.addEventListener('fullscreenchange', onFull);
    // A link in a slide opens its document.
    const leave = useRouter.subscribe(() => close.current());
    return () => {
      leave();
      document.removeEventListener('fullscreenchange', onFull);
      if (document.fullscreenElement === el) void document.exitFullscreen();
      unlock();
      restoreFocus(previous);
    };
  }, []);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const onControl = e.target instanceof Element && !!e.target.closest('button, a, summary');
    const step = {
      ArrowRight: at + 1,
      ArrowDown: at + 1,
      PageDown: at + 1,
      ArrowLeft: at - 1,
      ArrowUp: at - 1,
      PageUp: at - 1,
      Home: 0,
      End: slides.length - 1,
      ...(onControl ? {} : { ' ': e.shiftKey ? at - 1 : at + 1, Enter: at + 1 }),
    }[e.key];
    if (e.key === 'Escape') onClose();
    else if (step !== undefined) go(step);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return createPortal(
    <div
      ref={box}
      role="dialog"
      aria-modal="true"
      aria-label="Slideshow"
      tabIndex={-1}
      className="slideshow fixed inset-0 z-[60] flex flex-col bg-canvas outline-none"
      onKeyDown={onKey}
    >
      <div key={at} className="scroll-area flex min-h-0 flex-1 px-6 py-8 sm:px-16">
        <div className="m-auto w-full max-w-[1100px]">
          <Preview docId={entryId} text={slides[at]!} />
        </div>
      </div>
      <div className="safe-bottom flex shrink-0 items-center justify-center gap-1 pb-3 text-steel">
        <button
          type="button"
          className="icon-btn"
          aria-label="Previous slide"
          disabled={at === 0}
          onClick={() => go(at - 1)}
        >
          <ChevronLeft size={20} />
        </button>
        <span className="min-w-16 text-center text-caption tabular-nums" role="status">
          {at + 1} / {slides.length}
        </span>
        <button
          type="button"
          className="icon-btn"
          aria-label="Next slide"
          disabled={at === slides.length - 1}
          onClick={() => go(at + 1)}
        >
          <ChevronRight size={20} />
        </button>
        <button type="button" className="icon-btn" aria-label="End slideshow" onClick={onClose}>
          <X size={18} />
        </button>
      </div>
    </div>,
    document.body,
  );
}
