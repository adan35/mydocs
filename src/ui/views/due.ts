import { asDate } from '@/domain/properties';
import { isoDate } from '@/domain/templates';
import { dialogs } from '@/app/dialog-store';
import { openMenuAt } from '../components/Menu';

export function dayFrom(n: number): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + n);
  return isoDate(d);
}

export const atNoon = (day: string) => new Date(`${day}T12:00`);

/** "Dec 31 to Jan 6": what a sprint is called unless it is given a name. */
export function sprintSpan(start: string, end: string): string {
  const day = (d: string) =>
    atNoon(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  return `${day(start)} to ${day(end)}`;
}

/** Whole days from today; negative when past. */
export const daysTo = (day: string) =>
  Math.round((atNoon(day).getTime() - atNoon(isoDate()).getTime()) / 86_400_000);

export function dueLabel(due: string): string {
  if (!asDate(due)) return due;
  const n = daysTo(due);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  const d = atNoon(due);
  if (n > 1 && n < 7) return d.toLocaleDateString(undefined, { weekday: 'long' });
  return d.toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
    year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
}

export const dueTone = (due: string) =>
  !asDate(due) ? undefined : due < isoDate() ? 'late' : due === isoDate() ? 'today' : undefined;

const REPEATS = [
  'every day',
  'every weekday',
  'every week',
  'every 2 weeks',
  'every month',
  'every year',
];

/** Quick picks for a due date, and (for tasks) a repeat. `onPick('')` removes it. */
export function openDueMenu(
  el: HTMLElement,
  current: string,
  onPick: (due: string) => void,
  repeat?: { current: string; onPick(repeat: string): void },
) {
  const monday = [2, 3, 4, 5, 6, 7, 8].map(dayFrom).find((d) => atNoon(d).getDay() === 1)!;
  const pick = (label: string, day: string) => ({
    label,
    hint: atNoon(day).toLocaleDateString(undefined, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }),
    onSelect: () => onPick(day),
  });
  openMenuAt(
    el,
    [
      pick('Today', dayFrom(0)),
      pick('Tomorrow', dayFrom(1)),
      pick('Next week', monday),
      'separator',
      {
        label: 'Pick a date…',
        onSelect: () =>
          void dialogs
            .prompt({
              title: 'Due date',
              label: 'Date',
              type: 'date',
              initial: asDate(current) ?? isoDate(),
              confirmLabel: 'Set date',
              validate: (v) => (asDate(v) ? null : 'Choose a date.'),
            })
            .then((v) => v && onPick(v)),
      },
      ...(current ? [{ label: 'No date', onSelect: () => onPick('') }] : []),
      ...(repeat
        ? [
            'separator' as const,
            {
              label: 'Repeat',
              submenu: [
                ...new Set([...REPEATS, ...(repeat.current ? [repeat.current] : [])]),
                '',
              ].map((r) => ({
                label: r ? r[0]!.toUpperCase() + r.slice(1) : 'Never',
                checked: r === repeat.current,
                onSelect: () => repeat.onPick(r),
              })),
            },
          ]
        : []),
    ],
    'Due date',
  );
}
