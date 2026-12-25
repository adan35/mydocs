import MiniSearch, { type SearchResult as MiniResult } from 'minisearch';
import type { EntryId } from '@/domain/types';
import type { Tree } from '@/domain/tree';
import { baseName, extensionOf, fileTypeOf, type FileType } from '@/domain/names';
import { inRange, parseQuery } from '@/domain/query';
import {
  escapeRe,
  fold,
  keyWords,
  phrasePattern,
  wordPattern,
  wordsOf,
  wordStem,
} from '@/domain/words';
import { MAX_FILE_TEXT } from '@/lib/office-text';

/** Content beyond this many characters isn't indexed (the file still opens fine). */
const MAX_INDEXED_CHARS = MAX_FILE_TEXT;
/** Fewer exact matches than this, and likely typos are offered below them. */
const FEW_HITS = 5;
/** How many of the best matches are looked at closely, for the words standing together. */
const RERANKED = 50;

interface IndexedDoc {
  id: EntryId;
  name: string;
  path: string;
  content: string;
  tags: string;
  /** `aliases:` from front matter, so a search by another name finds the document. */
  aliases: string;
  headings: string;
}

/** Folded content (see `fold`) for phrases and snippets. Plain ASCII text folds to itself. */
const foldedCache = new WeakMap<IndexedDoc, string>();
function foldedContent(doc: IndexedDoc): string {
  let text = foldedCache.get(doc);
  if (text === undefined) foldedCache.set(doc, (text = fold(doc.content)));
  return text;
}

/** Plain-text versions of Markdown content for snippets, built on first use. */
const plainCache = new WeakMap<IndexedDoc, string>();

export interface SearchFilters {
  types?: FileType[];
  /** File extensions, as an alternative to `types`. */
  exts?: string[];
  folderId?: EntryId | null;
  tag?: string;
  /** Only documents modified at or after this time (epoch ms). */
  modifiedAfter?: number;
}

export interface SearchHit {
  id: EntryId;
  score: number;
  /** Which fields matched: used to label results. */
  fields: string[];
  terms: string[];
  snippet?: Snippet;
  /** Not an exact match: a likely typo, or only some of the words. */
  close?: boolean;
  /** Where in a PDF, workbook or presentation the snippet is. */
  place?: Place;
}

/** Counted from 1. `row` is only known for sheets. */
export interface Place {
  kind: 'page' | 'slide' | 'sheet';
  n: number;
  name?: string;
  row?: number;
}

export interface Snippet {
  text: string;
  /** Where the snippet's first match starts in the content it was made from. */
  at: number;
  /** The text of that match, as written. */
  match: string;
  /** [start, end) ranges within `text` to highlight. */
  highlights: [number, number][];
}

/**
 * Full-text search over names, paths, tags and content. Pluggable by design: a
 * semantic ranker can be added later behind the same `search()` signature.
 */
export class SearchIndex {
  private mini = this.createMini();
  private docs = new Map<EntryId, IndexedDoc>();

  private createMini() {
    return new MiniSearch<IndexedDoc>({
      fields: ['name', 'aliases', 'path', 'tags', 'headings', 'content'],
      storeFields: [],
      searchOptions: {
        boost: { name: 4, aliases: 3.5, tags: 3, headings: 2, path: 1.5, content: 1 },
        // Queries arrive as single words, already split and folded.
        tokenize: (word) => [word],
      },
      tokenize: (text) => wordsOf(text, true),
      processTerm: (term) => term,
    });
  }

  clear() {
    this.mini = this.createMini();
    this.docs.clear();
  }

  get size() {
    return this.docs.size;
  }

  upsert(
    id: EntryId,
    name: string,
    path: string,
    content: string,
    tags: string[],
    aliases: string[] = [],
    headings = MARKDOWN_NAME.test(name) ? markdownHeadings(content) : '',
  ) {
    const doc: IndexedDoc = {
      id,
      name,
      path,
      aliases: aliases.join(' '),
      headings,
      // One spelling for accented letters, however the file was written (macOS splits them).
      content: content.slice(0, MAX_INDEXED_CHARS).normalize('NFC'),
      tags: tags.join(' '),
    };
    if (this.docs.has(id)) this.mini.discard(id);
    this.docs.set(id, doc);
    this.mini.add(doc);
  }

  remove(id: EntryId) {
    if (!this.docs.has(id)) return;
    this.mini.discard(id);
    this.docs.delete(id);
  }

  /** The ranked matches of some words, before filters. */
  private match(words: string[], how: 'exact' | 'typos' | 'any'): MiniResult[] {
    return this.mini.search({
      combineWith: how === 'any' ? 'OR' : 'AND',
      queries: words.map((word, i) => {
        // One letter starts far too many words: it only finds names, while it is being typed.
        const letter = word.length === 1 && i === words.length - 1;
        const prefix = word.length > 1;
        const stem = wordStem(word);
        return {
          combineWith: 'OR',
          queries: [
            { queries: [word], prefix, fuzzy: how === 'typos' && typos(word) },
            ...(letter ? [{ queries: [word], prefix: true, fields: ['name', 'aliases'] }] : []),
            ...(stem ? [{ queries: [stem], prefix: true, boostTerm: () => 0.5 }] : []),
          ],
        };
      }),
    });
  }

  /**
   * Ranked full-text search. The query may use operators (see `parseQuery`):
   * `tag:`, `folder:`, `type:`, `created:`, `modified:`, `"exact phrase"`, `-exclude`.
   *
   * Exact words, their beginnings and other endings come first. Only when those find little
   * are likely typos added, below them and marked `close`.
   */
  search(query: string, tree: Tree, filters: SearchFilters = {}, limit = 50): SearchHit[] {
    const q = parseQuery(query.trim());
    const free = keyWords(wordsOf(q.text));
    const words = [...new Set([...free, ...q.phrases.flatMap((p) => wordsOf(p))])];
    if (!words.length && !q.hasOperators) return [];
    const types = [...(filters.types ?? []), ...q.types];
    const exts = [...(filters.exts ?? []), ...q.exts];
    const tags = [...(filters.tag ? [filters.tag] : []), ...q.tags];
    const phrases = q.phrases.map((p) => phrasePattern(p)).filter((p) => p !== null);
    const exclude = q.exclude.map((p) => phrasePattern(p, 'iu', true)).filter((p) => p !== null);

    const passes = (id: EntryId): boolean => {
      const entry = tree.get(id);
      const doc = this.docs.get(id);
      if (!entry || !doc || tree.isTrashed(id)) return false;
      if (
        (types.length || exts.length) &&
        !types.includes(fileTypeOf(entry.name)) &&
        !exts.includes(extensionOf(entry.name))
      )
        return false;
      if (filters.folderId && !tree.isWithin(id, filters.folderId)) return false;
      if (!inRange(entry.createdAt, q.created) || !inRange(entry.updatedAt, q.modified))
        return false;
      if (filters.modifiedAfter && entry.updatedAt < filters.modifiedAfter) return false;
      if (q.folders.length) {
        const dir = `/${tree.dirOf(id).toLocaleLowerCase()}/`;
        if (!q.folders.every((f) => dir.includes(`/${f}`))) return false;
      }
      if (tags.length) {
        const docTags = doc.tags ? doc.tags.split(' ') : [];
        const has = (t: string) => docTags.some((d) => d === t || d.startsWith(`${t}/`));
        if (!tags.every(has)) return false;
      }
      const holds = (re: RegExp) => re.test(fold(doc.name)) || re.test(foldedContent(doc));
      return phrases.every(holds) && !exclude.some(holds);
    };

    const found = new Map<EntryId, Match>();
    const collect = (results: Match[], close = false) => {
      for (const r of results) {
        const id = r.id as EntryId;
        if (found.size >= limit) break;
        if (!found.has(id) && passes(id)) found.set(id, close ? { ...r, close } : r);
      }
    };
    if (words.length) {
      // C++, a@b.com, 50%: words alone would lose what was asked for.
      const exact = this.withLiteral(this.match(words, 'exact'), q.text);
      if (/[^\p{L}\p{N}\p{M}\s.,;:!?'"()-]/u.test(q.text)) {
        const literal = this.inside(q.text);
        const ids = new Set(literal.map((r) => r.id));
        collect(exact.filter((r) => ids.has(r.id)));
        collect(literal);
      }
      collect(exact);
      if (found.size < FEW_HITS && !phrases.length) {
        // Words joined to others, in names above all: "report" in finalreport.pdf.
        collect(this.inside(q.text));
        collect(this.match(words, 'typos'), true);
        if (!found.size) collect(this.match(words, 'any'), true);
      }
    } else {
      // Operators only (e.g. "tag:idea modified:week"): newest first.
      collect(
        [...this.docs.keys()]
          .map((id) => ({ id, score: tree.get(id)?.updatedAt ?? 0, terms: [], match: {} }))
          .sort((a, b) => b.score - a.score),
      );
    }

    return [...found.values()].map((r) => {
      const fields = [...new Set(Object.values(r.match).flat())];
      const terms = [...new Set([...q.phrases, ...r.terms])];
      const hit: SearchHit = { id: r.id as EntryId, score: r.score, fields, terms };
      if (r.close) hit.close = true;
      if (fields.includes('content')) {
        const doc = this.docs.get(hit.id)!;
        hit.snippet = snippetFor(doc, terms, q.phrases[0] ?? q.text);
        if (hit.snippet) hit.place = placeOf(doc, hit.snippet.at);
      }
      return hit;
    });
  }

  /** Moves documents up that have the words side by side, or as their whole name. */
  private withLiteral(results: MiniResult[], text: string): Match[] {
    const together = phrasePattern(text);
    if (!together) return results;
    const several = wordsOf(text).length > 1;
    const wanted = wordsOf(text).join(' ');
    const top = results.slice(0, RERANKED).map((r) => {
      const doc = this.docs.get(r.id as EntryId);
      if (!doc) return r;
      let score = r.score;
      if (wordsOf(baseName(doc.name)).join(' ') === wanted) score *= 3;
      else if (several && together.test(fold(doc.name))) score *= 2;
      if (several && together.test(foldedContent(doc))) score *= 2;
      return { ...r, score };
    });
    return [...top.sort((a, b) => b.score - a.score), ...results.slice(RERANKED)];
  }

  /** Documents with the text anywhere, also in the middle of a word. */
  private inside(text: string): Match[] {
    const needle = fold(text.trim());
    if (needle.length < 2) return [];
    const re = new RegExp(escapeRe(needle).replace(/\s+/g, '\\s+'), 'i');
    const out: Match[] = [];
    for (const doc of this.docs.values()) {
      const name = re.test(fold(doc.name));
      const content = re.test(foldedContent(doc));
      const fields = [...(name ? ['name'] : []), ...(content ? ['content'] : [])];
      if (fields.length)
        out.push({ id: doc.id, score: name ? 2 : 1, terms: [needle], match: { [needle]: fields } });
    }
    return out.sort((a, b) => b.score - a.score);
  }

  /** Searches only names/paths: used by quick open. */
  suggestNames(query: string): EntryId[] {
    return this.mini
      .search(
        { combineWith: 'AND', queries: wordsOf(query) },
        { fields: ['name', 'aliases', 'path'], prefix: true, fuzzy: 0.2 },
      )
      .map((r) => r.id as EntryId);
  }
}

/** How many letters may be wrong: swapping two counts as two. */
const typos = (word: string) => (word.length > 5 ? 2 : word.length > 3 ? 1 : false);

type Match = Pick<MiniResult, 'id' | 'score' | 'terms' | 'match'> & { close?: boolean };

const MARKDOWN_NAME = /\.(md|markdown|mdx)$/i;

const markdownHeadings = (src: string) =>
  [...src.matchAll(/^(?:#{1,6}|title:)\s+(.+)$/gm)].map((m) => m[1]).join('\n');

function snippetFor(doc: IndexedDoc, terms: string[], whole: string): Snippet | undefined {
  if (!MARKDOWN_NAME.test(doc.name)) {
    const sheet = PLACE_KINDS[extensionOf(doc.name)] === 'sheet';
    return makeSnippet(doc.content, terms, whole, sheet ? '\n' : '\f');
  }
  let plain = plainCache.get(doc);
  if (plain === undefined) {
    plain = markdownToPlainText(doc.content);
    // Front matter is dropped above; keep its aliases so a hit on one reads as a line, not as YAML.
    if (doc.aliases) plain = `Aliases: ${doc.aliases}\n${plain}`;
    plainCache.set(doc, plain);
  }
  return makeSnippet(plain, terms, whole) ?? makeSnippet(doc.content, terms, whole);
}

const PLACE_KINDS: Record<string, Place['kind']> = {
  pdf: 'page',
  pptx: 'slide',
  xlsx: 'sheet',
  xls: 'sheet',
};

/** Which page, slide or sheet an offset is in (see `FileText`). */
function placeOf(doc: IndexedDoc, at: number): Place | undefined {
  const kind = PLACE_KINDS[extensionOf(doc.name)];
  if (!kind) return undefined;
  const before = doc.content.slice(0, at);
  const start = before.lastIndexOf('\f') + 1;
  const n = before.split('\f').length;
  if (kind !== 'sheet') return { kind, n };
  const row = before.slice(start).split('\n').length - 1;
  return { kind, n, name: doc.content.slice(start).split('\n', 1)[0], ...(row ? { row } : {}) };
}

/** Drops Markdown syntax (front matter, markers, link targets, HTML) so snippets read as prose. */
export function markdownToPlainText(src: string): string {
  const out: string[] = [];
  let lines = src.split(/\r?\n/);
  if (lines[0]?.trim() === '---') {
    const close = lines.findIndex((l, i) => i > 0 && /^(---|\.\.\.)\s*$/.test(l));
    if (close > 0) lines = lines.slice(close + 1);
  }
  for (const raw of lines) {
    let line = raw;
    if (/^\s*(```|~~~)/.test(line)) continue;
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) continue;
    if (/^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)) continue;
    line = line
      .replace(/^\s*(>\s?)+/, '')
      .replace(/^\s*#{1,6}\s+/, '')
      .replace(/^\s*([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, '')
      .replace(
        /!?\[\[([^\]|#\n]*)(#[^\]|\n]*)?(?:\|([^\]\n]*))?\]\]/g,
        (_m, t: string, f?: string, a?: string) => (a || t || (f?.slice(1) ?? '')).trim(),
      )
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\[\^[^\]]+\]/g, '')
      .replace(/<[^>\n]+>/g, ' ')
      .replace(/\*\*|__|~~|`+|\$\$?/g, '')
      .replace(/==/g, '')
      .replace(/(^|[^\w*])[*_](?=\S)/g, '$1')
      .replace(/(\S)[*_](?=[^\w*]|$)/g, '$1')
      .replace(/\s*\|\s*/g, ' · ')
      .replace(/^ · | · $/g, '');
    out.push(line);
  }
  return out.join('\n');
}

/** Finds any of the terms: as the start of a word if it can, else anywhere. */
function* termMatches(folded: string, terms: string[]) {
  const any = [...terms]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((t) => (/\s/.test(t) ? (phrasePattern(t)?.source ?? escapeRe(t)) : wordPattern(t)))
    .join('|');
  if (!any) return;
  let found = false;
  for (const m of folded.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])(?:${any})`, 'giu'))) {
    found = true;
    yield m;
  }
  if (!found) yield* folded.matchAll(new RegExp(any, 'giu'));
}

/** How many matches are weighed when choosing what a snippet shows. */
const SNIPPET_MATCHES = 400;

/**
 * Builds a short excerpt with highlight ranges: around `whole` if the text has it as typed,
 * otherwise where most of the different terms are close together.
 */
export function makeSnippet(
  content: string,
  terms: string[],
  whole = '',
  /** Snippets stay between these: pages, or the rows of a sheet. */
  edge = '\f',
  radius = 70,
): Snippet | undefined {
  const folded = fold(content);
  const matches: { at: number; end: number; word: string }[] = [];
  for (const m of termMatches(folded, terms)) {
    matches.push({ at: m.index, end: m.index + m[0].length, word: m[0].toLowerCase() });
    if (matches.length >= SNIPPET_MATCHES) break;
  }
  const exact = wordsOf(whole).length > 1 ? phrasePattern(whole)?.exec(folded) : null;
  let first = matches[0];
  if (exact) first = { at: exact.index, end: exact.index + exact[0].length, word: '' };
  else {
    let best = 0;
    for (const [i, m] of matches.entries()) {
      const near = new Set<string>();
      for (let k = i; matches[k] && matches[k]!.at < m.at + radius * 2; k++)
        near.add(matches[k]!.word);
      if (near.size > best) [best, first] = [near.size, m];
    }
  }
  if (!first) return undefined;
  const from = content.lastIndexOf(edge, first.at) + 1;
  const next = content.indexOf(edge, first.end);
  const to = next < 0 ? content.length : next;
  let start = Math.max(from, first.at - radius);
  let end = Math.min(to, first.end + radius * 2);
  // Snap to word boundaries.
  if (start > from) {
    const space = content.indexOf(' ', start);
    if (space >= 0 && space < first.at) start = space + 1;
  }
  if (end < to) {
    const space = content.lastIndexOf(' ', end);
    if (space >= first.end) end = space;
  }
  const raw = content.slice(start, end);
  // Collapse whitespace while tracking offsets.
  let text = '';
  const map: number[] = [];
  let prevSpace = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]!;
    const space = /\s/.test(ch);
    if (space && prevSpace) continue;
    map[i] = text.length;
    text += space ? ' ' : ch;
    prevSpace = space;
  }
  const lead = start > from ? 1 : 0;
  const highlights: [number, number][] = [];
  for (const m of termMatches(folded.slice(start, end), terms)) {
    const s = map[m.index];
    const e = map[m.index + m[0].length - 1];
    if (s !== undefined && e !== undefined) highlights.push([s + lead, e + 1 + lead]);
  }
  return {
    text: `${lead ? '…' : ''}${text}${end < to ? '…' : ''}`,
    at: first.at,
    match: content.slice(first.at, first.end),
    highlights,
  };
}

/** The parts of a short text, such as a file name, to highlight. */
export const highlightsIn = (text: string, terms: string[]): [number, number][] =>
  [...termMatches(fold(text), terms)].map((m) => [m.index, m.index + m[0].length]);

/** The first case-insensitive occurrence of any of the terms (longest first), for jumping to a hit. */
export function findFirstMatch(text: string, terms: string[]): { from: number; to: number } | null {
  for (const m of termMatches(fold(text), terms))
    return { from: m.index, to: m.index + m[0].length };
  return null;
}
