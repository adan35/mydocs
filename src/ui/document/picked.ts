import type { Picked } from '@/app/doc-tools';

const blockOf = (n: Node) =>
  (n instanceof Element ? n : n.parentElement)?.closest<HTMLElement>('[data-line]');

/**
 * Where text selected in the formatted document is in its source: the same words when the
 * selection is plain text inside one block, else every line of the blocks it touches.
 */
export function pickedFrom(range: Range, text: string): Picked | null {
  const first = blockOf(range.startContainer);
  const last = blockOf(range.endContainer);
  if (!first || !last) return null;
  const lines = text.split('\n');
  const offset = (line: number) => lines.slice(0, line).reduce((n, l) => n + l.length + 1, 0);
  const start = offset(Number(first.dataset.line));
  const end = Math.min(text.length, offset(Number(last.dataset.lineEnd)) - 1);
  const words = range.toString().trim();
  if (words && !words.includes('\n')) {
    // Notes and link targets are not on screen, so words in them don't count.
    const seen = text.replace(/%%.+?%%|\]\([^)\n]*\)/g, (m) => '\0'.repeat(m.length));
    // The same words can come up earlier in the block.
    const before = document.createRange();
    before.setStart(first, 0);
    before.setEnd(range.startContainer, range.startOffset);
    let from = seen.indexOf(words, start);
    for (let n = before.toString().split(words).length - 1; n > 0 && from >= 0; n--)
      from = seen.indexOf(words, from + words.length);
    if (from >= 0 && from + words.length <= end) return { from, to: from + words.length, text };
  }
  let to = end;
  while (to > start && !text[to - 1]!.trim()) to--;
  return { from: range.collapsed ? to : start, to, text };
}
