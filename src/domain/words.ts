/** Splits text into searchable words, the same way for documents and for what people type. */

/** Scripts written without spaces between words: indexed as overlapping pairs of characters. */
const UNSPACED = '\\p{sc=Han}\\p{sc=Hiragana}\\p{sc=Katakana}\\p{sc=Thai}ー';
const WORD = new RegExp(
  // 1,234.50 and 2.0.1 stay whole; so do don't and l'école.
  `v?\\d+(?:\\.\\d+)+(?![\\p{L}\\p{N}])|[${UNSPACED}\\p{M}]+|(?:(?![${UNSPACED}])[\\p{L}\\p{N}\\p{M}])+(?:'\\p{L}+)*`,
  'gu',
);
/** The same for plain English text, which is most of it, several times faster. */
const ASCII_WORD = /v?\d+(?:\.\d+)+(?![A-Za-z0-9])|[A-Za-z0-9]+(?:'[A-Za-z]+)*/g;
// eslint-disable-next-line no-control-regex
const NOT_ASCII = /[^\x00-\x7f]/;
const UNSPACED_WORD = new RegExp(`^[${UNSPACED}]`, 'u');
/** Digits grouped by thousands or lakhs: 1,234,567 or 12,34,567. */
const GROUPED = /(?<![\d,])\d{1,3}(?:,\d{2,3})*,\d{3}(?![\d,]\d)/g;

const LOOKALIKES: Record<string, string> = {
  '‘': "'",
  '’': "'",
  ʼ: "'",
  '“': '"',
  '”': '"',
  '‐': '-',
  '‑': '-',
  '–': '-',
  '—': '-',
  '\u00a0': ' ',
};
const folded = new Map<string, string>();

function foldChar(ch: string): string {
  let out = folded.get(ch);
  if (out === undefined) {
    out =
      LOOKALIKES[ch] ?? ch.normalize('NFD').replace(/(?<=.)[\u0300-\u036f\u0653-\u0655]+$/u, '');
    // Offsets in the folded text must match the original, so only one-for-one swaps count.
    if (out.length !== ch.length) out = ch;
    folded.set(ch, out);
  }
  return out;
}

/** Drops accents and typographic quotes and dashes. The result is exactly as long as `text`. */
export const fold = (text: string): string =>
  text.replace(/[\u00a0-\u1fff\u2010-\u201d]/g, foldChar);

/**
 * The words of `text`, lower case and folded. With `parts`, compound words also give their
 * parts (`rateLimit` → `ratelimit`, `rate`, `limit`), which is what the index stores.
 */
export function wordsOf(text: string, parts = false): string[] {
  const out: string[] = [];
  const src = fold(text).replace(GROUPED, (n) => n.replaceAll(',', ''));
  const ascii = !NOT_ASCII.test(src);
  for (const word of src.match(ascii ? ASCII_WORD : WORD) ?? []) {
    if (!ascii && UNSPACED_WORD.test(word)) {
      if (word.length === 1) out.push(word);
      for (let i = 0; i + 1 < word.length; i++) out.push(word.slice(i, i + 2));
      // Pairs start at every character but the last: store it too, for one-character searches.
      if (parts && word.length > 1) out.push(word.slice(-1));
      continue;
    }
    out.push(word.toLowerCase());
    if (!parts) continue;
    if (/'|\..*\./.test(word)) out.push(...word.toLowerCase().split(/['.]/));
    else if ((ascii ? /[a-z][A-Z]/ : /\p{Ll}\p{Lu}/u).test(word))
      out.push(...word.split(/(?<=\p{Ll})(?=\p{Lu})/u).map((p) => p.toLowerCase()));
  }
  return out;
}

const STOP_WORDS = new Set(
  'a about an and any are as at be by can did do does for from had has have how i in is it me my of on or our show that the their there this to was we were what when where which who why will with you your'.split(
    ' ',
  ),
);

/** Leaves out filler words, unless there is nothing else. */
export function keyWords(words: string[]): string[] {
  const key = words.filter((w) => !STOP_WORDS.has(w));
  return key.length ? key : words;
}

/** Endings and what the other forms of the word start with once they are gone. */
const ENDINGS: [RegExp, string, minStem: number][] = [
  [/'s$/, '', 2],
  [/(?<=[^aeiou])ie[sd]$/, 'y', 4], // policies → policy
  [/(?<=x|z|ch|sh|ss)es$/, '', 3], // boxes → box
  [/(?<=[^sui])s$/, '', 3], // invoices → invoice
  [/([bdgklmnprt])\1(?:ing|ed)$/, '$1', 3], // running → run
  [/(?:ing|ed)$/, '', 4], // decided → decid(e)
  [/(?<=[^aeiou])y$/, 'i', 4], // policy → polici(es)
  [/e$/, '', 5], // decide → decid(ing)
];

/** What other forms of an English word start with, or null when it has no known ending. */
export function wordStem(word: string): string | null {
  if (!/^[a-z']+$/.test(word)) return null;
  const rule = ENDINGS.find(([ending]) => ending.test(word));
  if (!rule) return null;
  const stem = word.replace(rule[0], rule[1]);
  return stem.length >= rule[2] ? stem : null;
}

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A pattern (for folded text) that finds a word the way `wordsOf` reads it. */
export const wordPattern = (word: string): string =>
  /^\d{4}/.test(word) ? escapeRe(word).replace(/\d(?=\d)/g, '$&,?') : escapeRe(word);

/**
 * Finds `text` as whole words in order, whatever punctuation, line breaks or Markdown marks
 * sit between them. Null when it has no words.
 */
export function phrasePattern(text: string, flags = 'iu', wholeEnd = false): RegExp | null {
  // Not `wordsOf`: pairs of unspaced characters overlap, so those runs are matched as written.
  const words = [
    ...fold(text)
      .replace(GROUPED, (n) => n.replaceAll(',', ''))
      .matchAll(WORD),
  ];
  if (!words.length) return null;
  const start = UNSPACED_WORD.test(words[0]![0]) ? '' : '(?<![\\p{L}\\p{N}])';
  return new RegExp(
    start +
      words.map(([w]) => wordPattern(w)).join('[^\\p{L}\\p{N}]{1,12}') +
      (wholeEnd ? '(?![\\p{L}\\p{N}])' : ''),
    flags,
  );
}
