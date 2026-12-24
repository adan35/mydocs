import { blankInlineCode, proseLines } from './markdown-scan';
import { parseFrontMatter } from './frontmatter';
import { setProperty } from './properties';

/** Tag syntax: `#word`, letters/digits/`_`/`-`/`/`, must contain a letter. */
const TAG_RE = /(^|[\s([,;])#([\p{L}\p{N}_\-/]*\p{L}[\p{L}\p{N}_\-/]*)/gu;

export function normalizeTag(tag: string): string {
  return tag.replace(/^#/, '').trim().toLocaleLowerCase();
}

export function isValidTag(tag: string): boolean {
  return /^[\p{L}\p{N}_\-/]*\p{L}[\p{L}\p{N}_\-/]*$/u.test(tag);
}

/** A front matter value, whatever the case of its key: `setProperty` finds it the same way. */
function field(src: string, key: string): unknown {
  const fm = parseFrontMatter(src) ?? {};
  return fm[Object.keys(fm).find((k) => k.toLowerCase() === key) ?? key];
}

function frontMatterTags(src: string): string[] {
  const raw = field(src, 'tags') ?? field(src, 'tag');
  if (typeof raw === 'string') return raw.split(/[,\s]+/).filter(Boolean);
  // `2024` is no tag, but it is the author's: it has to survive a rewrite of the list.
  return (Array.isArray(raw) ? raw : [raw])
    .filter((t) => typeof t === 'string' || typeof t === 'number')
    .map(String);
}

/** The field that holds the tags: `tags`, or `tag` where the author wrote that instead. */
function tagKey(src: string): 'tags' | 'tag' {
  return (field(src, 'tags') ?? null) === null && field(src, 'tag') ? 'tag' : 'tags';
}

/** All tags in a document (front matter `tags:` plus inline `#tags`), normalized and unique. */
export function extractTags(src: string): string[] {
  const tags = new Set<string>();
  for (const t of frontMatterTags(src)) {
    const n = normalizeTag(t);
    if (isValidTag(n)) tags.add(n);
  }
  for (const line of proseLines(src)) {
    // Skip headings' leading hashes (they need a following space, so the regex already does).
    const text = blankInlineCode(line.text).replace(/\]\([^)]*\)/g, ' ');
    for (const m of text.matchAll(TAG_RE)) tags.add(normalizeTag(m[2]!));
  }
  return [...tags].sort();
}

/** Adds a tag to the document's front matter (creating it when absent). */
export function addTag(src: string, tag: string): string {
  const n = normalizeTag(tag);
  if (!isValidTag(n) || extractTags(src).includes(n)) return src;
  return setProperty(src, tagKey(src), [...frontMatterTags(src), n]) ?? src;
}

/** Removes a tag from front matter and inline occurrences. */
export function removeTag(src: string, tag: string): string {
  return replaceTag(src, tag, null);
}

/** Renames (or with `to === null`, removes) a tag everywhere in the document. */
export function replaceTag(src: string, from: string, to: string | null): string {
  const target = normalizeTag(from);
  let out = src;
  const fm = parseFrontMatter(src);
  const fmTags = frontMatterTags(src);
  if (fm && fmTags.some((t) => normalizeTag(t) === target)) {
    const next = [
      ...new Set(
        fmTags
          .map((t) => (normalizeTag(t) === target ? to : t))
          .filter((t): t is string => t !== null),
      ),
    ];
    out = setProperty(src, tagKey(src), next.length ? next : null) ?? src;
  }
  // Rewrite inline tags line by line, outside code.
  const lines = out.split('\n');
  for (const line of [...proseLines(out)]) {
    const masked = blankInlineCode(line.text);
    let result = '';
    let last = 0;
    for (const m of masked.matchAll(TAG_RE)) {
      if (normalizeTag(m[2]!) !== target) continue;
      const start = m.index! + m[1]!.length;
      let end = m.index! + m[0].length;
      let keep = start;
      // A removed tag takes one space with it; indents, table cells and line breaks stay.
      if (to === null) {
        if (/[ \t]/.test(masked[end] ?? '')) end++;
        else if (start > last && /[ \t]/.test(masked[start - 1] ?? '')) keep--;
      }
      result += line.text.slice(last, keep) + (to === null ? '' : `#${to}`);
      last = end;
    }
    if (last > 0) lines[line.index] = result + line.text.slice(last);
  }
  return lines.join('\n');
}
