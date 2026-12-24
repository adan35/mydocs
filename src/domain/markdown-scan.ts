/**
 * Lightweight Markdown scanning helpers shared by tag, link and outline extraction.
 * These intentionally avoid a full parse: they run on every save for every document.
 */

export interface Line {
  text: string;
  /** Offset of the first character of the line in the source. */
  offset: number;
  /** 0-based line number. */
  index: number;
}

/** Splits front matter (`---\n...\n---`) from the body. */
export function splitFrontMatter(src: string): { raw: string | null; bodyOffset: number } {
  const m = /^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)\s*(?:\r?\n|$)/.exec(src);
  if (!m) return { raw: null, bodyOffset: 0 };
  return { raw: m[1] ?? '', bodyOffset: m[0].length };
}

/** Yields lines that are prose: outside front matter and fenced code blocks. */
export function* proseLines(src: string): Generator<Line> {
  const { bodyOffset } = splitFrontMatter(src);
  let fence: string | null = null;
  let offset = 0;
  let index = 0;
  for (const text of src.split('\n')) {
    const lineOffset = offset;
    offset += text.length + 1;
    const lineIndex = index++;
    if (lineOffset < bodyOffset) continue;
    const fenceMatch = /^ {0,3}(`{3,}|~{3,})/.exec(text);
    if (fence) {
      if (fenceMatch && fenceMatch[1]![0] === fence[0] && fenceMatch[1]!.length >= fence.length) {
        fence = null;
      }
      continue;
    }
    if (fenceMatch) {
      fence = fenceMatch[1]!;
      continue;
    }
    yield { text, offset: lineOffset, index: lineIndex };
  }
}

/** Replaces inline code spans with spaces so their contents are ignored but offsets are kept. */
export function blankInlineCode(text: string): string {
  return text.replace(/(`+)([\s\S]*?)\1/g, (m) => ' '.repeat(m.length));
}

/** Removes `%%comments%%` (Obsidian syntax), as the preview does, for text that leaves the app. */
export function stripComments(src: string): string {
  if (!src.includes('%%')) return src;
  const prose = [...proseLines(src)].map((l) => ({ ...l, text: blankInlineCode(l.text) }));
  const cuts: [number, number][] = [];
  for (let i = 0; i < prose.length; i++) {
    const { text, offset } = prose[i]!;
    for (const m of text.matchAll(/%%.+?%%/g))
      cuts.push([offset + m.index, offset + m.index + m[0].length]);
    if (!/^\s*%%/.test(text) || text.split('%%').length !== 2) continue;
    const start = offset + text.indexOf('%%');
    const close = src.indexOf('%%', start + 2);
    const end = close + 2;
    if (close === -1 || src.slice(end).split('\n', 1)[0]!.trim()) continue;
    cuts.push([start, end]);
    while (i + 1 < prose.length && prose[i + 1]!.offset < end) i++;
  }
  let out = '';
  let last = 0;
  for (const [from, to] of cuts) {
    out += src.slice(last, from);
    last = to;
  }
  return out + src.slice(last);
}
