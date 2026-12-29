import { proseLines, splitFrontMatter } from './markdown-scan';
import { extractHeadings } from './outline';

/**
 * Splits a document into slides: at its `---` dividers, as Obsidian does, or at its big
 * headings when it has none. Always gives at least one slide.
 */
export function splitSlides(src: string): string[] {
  const lines = src.split('\n');
  const { bodyOffset } = splitFrontMatter(src);
  const start = src.slice(0, bodyOffset).split('\n').length - 1;
  const rules = [...proseLines(src)]
    .filter(
      (l) =>
        /^ {0,3}(?:\*{3,}|_{3,}|-{3,})\s*$/.test(l.text) &&
        // `---` right under text makes that text a heading.
        (!l.text.includes('-') || l.index === start || !lines[l.index - 1]!.trim()),
    )
    .map((l) => l.index);
  const heads = extractHeadings(src)
    .filter((h) => h.level <= 2)
    .map((h) => h.line);
  const slides: string[] = [];
  let from = start;
  for (const at of rules.length ? rules : heads) {
    slides.push(lines.slice(from, at).join('\n').trim());
    from = rules.length ? at + 1 : at;
  }
  slides.push(lines.slice(from).join('\n').trim());
  const full = slides.filter(Boolean);
  return full.length ? full : [''];
}
