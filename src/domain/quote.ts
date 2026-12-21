/**
 * The text a share card is made from: the selection, or when nothing is selected
 * the block under the caret (the run of lines around it that aren't blank).
 */
export function quoteSource(text: string, from: number, to: number): string {
  if (to > from) return text.slice(from, to).trim();
  const lines = text.split('\n');
  let start = 0;
  let index = 0;
  while (index < lines.length && start + lines[index]!.length < from)
    start += lines[index++]!.length + 1;
  // A line was only partly crossed: `from` sits in line `index`.
  let first = index;
  let last = index;
  while (first > 0 && lines[first - 1]!.trim()) first--;
  while (last < lines.length - 1 && lines[last + 1]!.trim()) last++;
  const block = lines
    .slice(first, last + 1)
    .join('\n')
    .trim();
  // Lists and quotes are kept whole; a heading alone is a poor card, so the lines
  // after it are taken too when the block is only a heading.
  if (/^#{1,6}\s/.test(block) && last < lines.length - 1) {
    const rest = lines.slice(last + 1).findIndex((l) => l.trim());
    if (rest !== -1) {
      let end = last + 1 + rest;
      while (end < lines.length - 1 && lines[end + 1]!.trim()) end++;
      return `${block}\n\n${lines
        .slice(last + 1 + rest, end + 1)
        .join('\n')
        .trim()}`;
    }
  }
  return block;
}
