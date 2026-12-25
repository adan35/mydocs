import { parse, stringify } from 'yaml';
import { isMarkdownName } from './names';
import { splitFrontMatter } from './markdown-scan';

export type FrontMatter = Record<string, unknown>;

/** Indexing one document reads its front matter for tags, aliases and properties in turn. */
let last: { raw: string; data: FrontMatter | null } | null = null;

/** The front matter as data. Shared between callers: copy it before changing it. */
export function parseFrontMatter(src: string): FrontMatter | null {
  const { raw } = splitFrontMatter(src);
  if (raw === null) return null;
  if (last?.raw !== raw) last = { raw, data: read(raw) };
  return last.data;
}

function read(raw: string): FrontMatter | null {
  try {
    const data: unknown = parse(raw, { maxAliasCount: 10 });
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as FrontMatter) : null;
  } catch {
    return null;
  }
}

/** An alias is one line of text without the characters a wiki link is made of. */
const BAD_ALIAS = /[[\]#|\n\r]/;

const usableAlias = (s: unknown): s is string =>
  typeof s === 'string' && s.trim().length > 0 && !BAD_ALIAS.test(s) && s.trim().length <= 100;

/**
 * Other names a Markdown document answers to, from `aliases:` in its front matter
 * (a string or a list). A `[[Link]]` that matches no file name resolves to an alias.
 */
export function extractAliases(src: string, name = 'notes.md'): string[] {
  if (!isMarkdownName(name)) return [];
  const data = parseFrontMatter(src)?.aliases;
  const list = Array.isArray(data) ? data : [data];
  const out: string[] = [];
  for (const a of list) {
    const v = usableAlias(a) ? a.trim() : null;
    if (v && !out.some((x) => x.toLowerCase() === v.toLowerCase())) out.push(v);
  }
  return out;
}

/** Returns the document with its front matter replaced by `data` (removed if empty). */
export function withFrontMatter(src: string, data: FrontMatter): string {
  const { bodyOffset } = splitFrontMatter(src);
  const body = src.slice(bodyOffset);
  if (!Object.keys(data).length) return body;
  return `---\n${stringify(data).trimEnd()}\n---\n${body}`;
}

/** Strips front matter for rendering. */
export function stripFrontMatter(src: string): {
  body: string;
  data: FrontMatter | null;
  lineOffset: number;
} {
  const { bodyOffset } = splitFrontMatter(src);
  const head = src.slice(0, bodyOffset);
  return {
    body: src.slice(bodyOffset),
    data: parseFrontMatter(src),
    lineOffset: bodyOffset ? head.split('\n').length - 1 : 0,
  };
}
