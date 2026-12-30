const SEPARATORS = /[^\p{L}\p{N}]+/u;

/** True when every word of the query is in the text. Words of one or two letters must start a word. */
export function settingMatches(query: string, text: string): boolean {
  const haystack = text.toLowerCase();
  const words = haystack.split(SEPARATORS);
  return query
    .toLowerCase()
    .split(SEPARATORS)
    .filter(Boolean)
    .every((q) => (q.length < 3 ? words.some((w) => w.startsWith(q)) : haystack.includes(q)));
}
