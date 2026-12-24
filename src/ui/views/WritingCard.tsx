import { useEffect, useMemo, useRef } from 'react';
import { PenLine } from 'lucide-react';
import { useSettings } from '@/app/settings-store';
import { dayKey, getWritingLog, writingStats } from '@/app/writing-stats';
import { navigate } from '@/app/router';
import { SPRINT_MINUTES, useSprint } from '@/app/sprint';
import { openMenuAt, type MenuEntry } from '../components/Menu';

const WEEKS = 26;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS: [number, string][] = [
  [1, 'Mon'],
  [3, 'Wed'],
  [5, 'Fri'],
];
const LEVEL_COLOR = [
  'var(--hairline)',
  'color-mix(in oklab, var(--primary) 28%, var(--canvas))',
  'color-mix(in oklab, var(--primary) 52%, var(--canvas))',
  'color-mix(in oklab, var(--primary) 76%, var(--canvas))',
  'var(--primary)',
];

function dateOf(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y!, m! - 1, d!, 12);
}

/** Words written: today against the goal, the streak, and the last six months. */
export function WritingCard() {
  const goal = useSettings((s) => s.dailyWordsGoal);
  const stats = useMemo(() => writingStats(getWritingLog(), goal), [goal]);
  // On a narrow screen the chart scrolls sideways; start it at today, on the right.
  const chart = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = chart.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, []);
  const last = useSprint((s) => s.last);
  const sprinting = !!useSprint((s) => s.active);
  // An empty chart says nothing: the card appears with the first words.
  if (!stats.total && !last) return null;

  const today = dateOf(dayKey(Date.now()));
  const gridStart = new Date(today);
  gridStart.setDate(gridStart.getDate() - (WEEKS * 7 - 1) - today.getDay());
  const levels = new Map(stats.days.map((d) => [d.date, d]));
  const cells: { key: string; level: number; words: number; future: boolean }[] = [];
  const months: { at: number; label: string }[] = [];
  let labelled: number | null = null;
  const columnStart = (w: number) => {
    const date = new Date(gridStart);
    date.setDate(date.getDate() + w * 7);
    return date;
  };
  for (let w = 0; w < WEEKS; w++) {
    const month = columnStart(w).getMonth();
    // Label a month at the column where it begins. The first column is left unlabelled
    // when the next one starts a new month, so two labels never sit on top of each other, and
    // so is the last one, where a label would stick out of the chart.
    if (month !== labelled && w < WEEKS - 1 && !(w === 0 && columnStart(1).getMonth() !== month)) {
      months.push({ at: w, label: MONTHS[month]! });
      labelled = month;
    }
    for (let d = 0; d < 7; d++) {
      const date = new Date(gridStart);
      date.setDate(date.getDate() + w * 7 + d);
      const key = dayKey(date.getTime());
      const day = levels.get(key);
      cells.push({
        key,
        level: day?.level ?? 0,
        words: day?.words ?? 0,
        future: key > dayKey(Date.now()),
      });
    }
  }

  const share = goal ? Math.min(1, stats.today / goal) : 0;
  const sprintMenu = (): MenuEntry[] =>
    SPRINT_MINUTES.map((m) => ({
      label: `${m} minutes`,
      onSelect: () => useSprint.getState().start(m),
    }));
  const R = 26;
  const C = 2 * Math.PI * R;
  const todayKey = dayKey(Date.now());

  return (
    // Measured on the card, not the window: the sidebar and AON panel take their share.
    <div className="@container mb-8">
      <section
        aria-label="Writing"
        className="flex flex-col gap-6 rounded-lg border border-hairline bg-surface p-4 @min-[820px]:flex-row @min-[820px]:items-center @min-[820px]:justify-between"
      >
        <div className="flex items-center gap-5">
          {goal > 0 && (
            <div
              className="relative size-16 shrink-0"
              role="img"
              aria-label={`${stats.today} of ${goal} words today`}
            >
              <svg viewBox="0 0 64 64" className="size-16 -rotate-90">
                <circle
                  cx="32"
                  cy="32"
                  r={R}
                  fill="none"
                  stroke="var(--hairline)"
                  strokeWidth="6"
                />
                <circle
                  cx="32"
                  cy="32"
                  r={R}
                  fill="none"
                  stroke="var(--primary)"
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeDasharray={`${C * share} ${C}`}
                  className="transition-[stroke-dasharray] duration-500"
                />
              </svg>
              <PenLine size={18} className="absolute inset-0 m-auto text-primary" aria-hidden />
            </div>
          )}
          <div>
            <h2 className="section-label mb-1 flex items-center gap-1.5">
              <PenLine size={12} aria-hidden /> Writing
            </h2>
            <p className="whitespace-nowrap text-[14px] text-ink">
              <span className="text-[24px] font-semibold tabular-nums">
                {stats.today.toLocaleString()}
              </span>
              {goal > 0 && (
                <span className="text-steel"> of {goal.toLocaleString()} words today</span>
              )}
              {!goal && <span className="text-steel"> words today</span>}
            </p>
            <p className="text-caption text-steel">
              <strong className="font-semibold text-charcoal tabular-nums">{stats.streak}</strong>{' '}
              day
              {stats.streak === 1 ? '' : 's'} in a row
              {stats.best > 1 && stats.best !== stats.streak && (
                <>
                  {' '}
                  · best <span className="tabular-nums">{stats.best}</span>
                </>
              )}
              {last && !sprinting && (
                <span className="block">
                  Last sprint: <span className="tabular-nums">{last.words.toLocaleString()}</span>{' '}
                  words in <span className="tabular-nums">{last.elapsedMin ?? last.minutes}</span>{' '}
                  min
                </span>
              )}
              {stats.total > 0 && (
                <span className="block">
                  <span className="tabular-nums">{stats.total.toLocaleString()}</span> words in all
                </span>
              )}
            </p>
          </div>
        </div>

        <div ref={chart} className="max-w-full min-w-0 overflow-x-auto pb-1">
          <div role="img" aria-label="Words written each day, last 26 weeks" className="w-max">
            <div className="relative mb-1 ml-[31px] h-4 text-[11px] text-steel">
              {months.map((m) => (
                <span key={m.at} className="absolute" style={{ left: `${m.at * 14}px` }}>
                  {m.label}
                </span>
              ))}
            </div>
            <div className="flex gap-[3px]">
              <div className="relative w-7 shrink-0 text-[11px] leading-[11px] text-steel">
                {WEEKDAYS.map(([row, label]) => (
                  <span key={row} className="absolute right-1" style={{ top: `${row * 14}px` }}>
                    {label}
                  </span>
                ))}
              </div>
              {Array.from({ length: WEEKS }, (_, w) => (
                <div key={w} className="flex flex-col gap-[3px]">
                  {cells.slice(w * 7, w * 7 + 7).map((c) => (
                    <span
                      key={c.key}
                      title={
                        c.future
                          ? undefined
                          : `${c.words.toLocaleString()} words · ${dateOf(c.key).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
                      }
                      className={`size-[11px] rounded-[2px] ${c.future ? '' : 'ring-primary transition-[filter] hover:brightness-110'} ${
                        c.key === todayKey && !c.future
                          ? 'ring-1 ring-primary ring-offset-1 ring-offset-surface'
                          : ''
                      }`}
                      style={{ background: c.future ? 'transparent' : LEVEL_COLOR[c.level] }}
                      data-date={c.key}
                    />
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-col gap-2 self-start @min-[820px]:items-end @min-[820px]:self-center">
          {!sprinting && (
            <button
              type="button"
              className="tap whitespace-nowrap text-caption font-medium text-primary hover:underline"
              onClick={(e) => openMenuAt(e.currentTarget, sprintMenu(), 'Start a sprint')}
            >
              Start a sprint
            </button>
          )}
          <button
            type="button"
            className="tap whitespace-nowrap text-caption font-medium text-primary hover:underline"
            onClick={() => navigate({ name: 'settings' })}
          >
            Change goal
          </button>
        </div>
      </section>
    </div>
  );
}
