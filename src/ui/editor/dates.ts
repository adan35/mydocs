import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import type { EditorView } from '@codemirror/view';
import { weekdayOf } from '@/domain/repeat';
import { withDue } from '@/domain/tasks';
import { isoDate } from '@/domain/templates';
import { readDate } from '@/domain/when';
import { inCode } from './slash';

const TASK = /^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]\s/;

/** Writes the date in place of `@friday`; on a task it becomes the task's due date. */
function apply(day: string) {
  return (view: EditorView, _c: Completion, from: number, to: number) => {
    const line = view.state.doc.lineAt(from);
    const at = from - 1;
    if (!TASK.test(line.text)) {
      view.dispatch({
        changes: { from: at, to, insert: day },
        selection: { anchor: at + day.length },
        userEvent: 'input.complete',
      });
      return;
    }
    const before = line.text.slice(0, at - line.from).trimEnd();
    const after = line.text.slice(to - line.from);
    const next = withDue(before + after, day);
    view.dispatch({
      changes: { from: line.from, to: line.to, insert: next },
      selection: { anchor: line.from + (after.trim() ? before.length : next.length) },
      userEvent: 'input.complete',
    });
  };
}

/** "@" completes dates: @today, @friday, or anything typed like "@12 jan" and "@in 3 days". */
export function dateCompletion(ctx: CompletionContext): CompletionResult | null {
  const m = ctx.matchBefore(/(?:^|[\s(])@[\w ]{0,20}$/);
  if (!m) return null;
  const from = m.from + m.text.indexOf('@') + 1;
  const query = ctx.state.sliceDoc(from, ctx.pos).toLowerCase();
  // "@tom" and "@mo" are more often people, and Enter would put a date there.
  if (/^(?: |tom$|mo$)/.test(query) || inCode(ctx, from)) return null;
  const today = isoDate();
  const named = ['today', 'tomorrow'];
  const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  const now = (new Date().getDay() + 6) % 7;
  // The coming days in the order they come.
  for (let i = 2; i <= 7; i++) named.push(days[(now + i) % 7]!);
  named.push('next week', 'next month');
  const options = named.filter((d) => d.startsWith(query));
  const typed = query.trim();
  if (typed && !options.includes(typed) && weekdayOf(typed) < 0 && readDate(typed, today))
    options.unshift(typed);
  if (!options.length) return null;
  return {
    from,
    filter: false,
    options: options.map((label, i) => {
      const day = readDate(label, today)!;
      return {
        label,
        detail: new Date(`${day}T12:00`).toLocaleDateString(undefined, {
          weekday: 'short',
          day: 'numeric',
          month: 'short',
        }),
        type: 'slash',
        boost: 50 - i,
        apply: apply(day),
      };
    }),
  };
}
