import { blankInlineCode, proseLines, type Line } from './markdown-scan';

/**
 * Comments live in the document as `==text==%%note%%`: a highlight and a hidden note, which
 * Obsidian reads the same way. The preview and every export leave the note out.
 */
export interface Comment {
  /** Where the whole mark starts, and its source. */
  from: number;
  raw: string;
  line: number;
  /** The text commented on; for a note on its own, the words before it. */
  quote: string;
  note: string;
}

const COMMENT = /(?:==([^=\n]+?)== ?)?%%(.+?)%%/g;

const isRow = (line: string) => line.trimStart().startsWith('|');

export function extractComments(src: string): Comment[] {
  if (!src.includes('%%')) return [];
  const out: Comment[] = [];
  for (const { text, offset, index } of proseLines(src)) {
    for (const m of blankInlineCode(text).matchAll(COMMENT)) {
      const raw = text.slice(m.index, m.index + m[0].length);
      const quoted = m[1] === undefined ? '' : text.slice(m.index + 2, m.index + 2 + m[1].length);
      const note = raw.slice(-2 - m[2]!.length, -2).trim();
      if (!note) continue;
      const before = text.slice(0, m.index).replace(COMMENT, '').trim();
      out.push({
        from: offset + m.index,
        raw,
        line: index,
        quote: quoted || (before.length > 80 ? `…${before.slice(-79)}` : before),
        note: note.replace(/\\\|/g, '|'),
      });
    }
  }
  return out;
}

/** The note as it is written: on one line, without marks that would end it or split a table. */
function noteSource(note: string, line: string): string {
  let s = note
    .trim()
    .replace(/\s*\n\s*/g, ' ')
    .replace(/%(?=%)/g, '% ')
    // A backtick could pair with one outside and turn the note into code.
    .replace(/`/g, "'");
  if (isRow(line)) s = s.replace(/\|/g, '\\|');
  return `%%${s.startsWith('%') ? ' ' : ''}${s}${s.endsWith('%') ? ' ' : ''}%%`;
}

/** Adds a note to the text from `from` to `to`; null in code and front matter. */
export function addComment(src: string, from: number, to: number, note: string): string | null {
  if (!note.trim()) return null;
  while (from < to && /\s/.test(src[to - 1]!)) to--;
  while (from < to && /\s/.test(src[from]!)) from++;
  const lineAt = (pos: number): Line | undefined =>
    [...proseLines(src)].find((l) => pos >= l.offset && pos <= l.offset + l.text.length);
  const line = lineAt(to);
  if (!line) return null;
  const inside = (re: RegExp) =>
    [...line.text.matchAll(re)].find((m) => {
      const start = line.offset + m.index;
      return to > start && to < start + m[0].length;
    });
  if (inside(/(`+).*?\1/g)) return null;
  // Never inside a link's target or another note: after it instead.
  const link = inside(/%%.+?%%|\[\[.*?\]\]|\]\([^)]*\)|https?:\/\/\S+/g);
  if (link) from = to = line.offset + link.index + link[0].length;
  const written = noteSource(note, line.text);
  if (from >= line.offset) {
    // The marker of a heading, list item or quote stays outside the highlight.
    const marker = /^\s*(?:#{1,6}\s+|(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?|>\s?)*/.exec(line.text)!;
    from = Math.max(from, line.offset + marker[0].length);
    const word = /[\p{L}\p{N}_]/u;
    if (from < to) {
      while (from > line.offset && word.test(src[from - 1]!) && word.test(src[from]!)) from--;
      while (word.test(src[to] ?? '') && word.test(src[to - 1]!)) to++;
    }
    const text = src.slice(from, to);
    // Half a link or half a bold word can't be wrapped; the note then follows the text.
    if (text && !/[=*_~[\]<>|`%]/.test(text) && src[from - 1] !== '=' && src[to] !== '=')
      return `${src.slice(0, from)}==${text}==${written}${src.slice(to)}`;
  }
  return `${src.slice(0, to)}${written}${src.slice(to)}`;
}

/** Finds a comment again after the document may have changed around it. */
function locate(src: string, c: Comment): Comment | undefined {
  return extractComments(src)
    .filter((x) => x.raw === c.raw)
    .sort((a, b) => Math.abs(a.from - c.from) - Math.abs(b.from - c.from))[0];
}

/** Rewrites a comment's note; an empty note resolves it, which leaves just the text. */
export function setComment(src: string, comment: Comment, note: string): string | null {
  const c = locate(src, comment);
  if (!c) return null;
  const wrapped = /^==([^=\n]+?)== ?/.exec(c.raw);
  const line = src.split('\n', c.line + 1)[c.line]!;
  const next = note.trim() ? (wrapped?.[0] ?? '') + noteSource(note, line) : (wrapped?.[1] ?? '');
  return src.slice(0, c.from) + next + src.slice(c.from + c.raw.length);
}
