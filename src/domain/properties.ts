import { isMap, isSeq, parseDocument, stringify, type Scalar } from 'yaml';
import { parseFrontMatter } from './frontmatter';
import { splitFrontMatter } from './markdown-scan';

/** The front matter fields the Table shows and edits. Other fields are left alone. */
export interface DocProps {
  status: string;
  /** `YYYY-MM-DD`, or whatever text the author wrote. */
  due: string;
  /** `archived: true`, as archived notes have it: its tasks are out of the way. */
  archived: boolean;
  /** The emoji shown in place of the file icon, or ''. */
  icon: string;
  /** `mydocs: project`: this document makes its folder a project. */
  project: boolean;
  /** False when the front matter can't be read, so an edit could damage it. */
  editable: boolean;
}

const ISO = /^(\d{4}-\d{2}-\d{2})(?:[T ].*)?$/;

/** `2026-12-30` when `s` is a real calendar date, else null. */
export function asDate(s: string): string | null {
  const day = ISO.exec(s.trim())?.[1];
  if (!day) return null;
  const d = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(day) ? day : null;
}

const EMOJI =
  /^(?:\p{RI}{2}|[\d#*]\uFE0F?\u20E3|\p{Extended_Pictographic}[\p{Emoji_Modifier}\uFE0F\u200D\p{Extended_Pictographic}\u{E0020}-\u{E007F}]{0,12})$/u;

/** `s` when it is one emoji. Other apps also keep icon names (`LiRocket`) in this field. */
export const asEmoji = (s: string): string => (EMOJI.test(s.trim()) ? s.trim() : '');

const asText = (v: unknown): string =>
  Array.isArray(v)
    ? v.map(asText).filter(Boolean).join(', ')
    : typeof v === 'string' || typeof v === 'number'
      ? String(v).trim()
      : '';

export function readProps(src: string): DocProps {
  const none = { status: '', due: '', archived: false, icon: '', project: false };
  if (splitFrontMatter(src).raw === null) return { ...none, editable: true };
  const fm = parseFrontMatter(src);
  // An empty block (only comments) parses to nothing, but is still safe to add to.
  if (!fm) return { ...none, editable: setProperty(src, 'status', 'x') !== null };
  const value = (key: string) => {
    const k = Object.keys(fm).find((x) => x.toLowerCase() === key);
    return k ? asText(fm[k]) : '';
  };
  const due = value('due');
  return {
    status: value('status'),
    due: asDate(due) ?? due,
    archived: fm.archived === true,
    icon: asEmoji(value('icon')),
    project: fm.mydocs === 'project',
    editable: true,
  };
}

/**
 * Sets one front matter field (null removes it) and leaves every other byte of the document
 * as written: comments, key order and quoting survive. Returns null when the front matter
 * can't be read or has a shape that can't be edited in place.
 */
export function setProperty(src: string, key: string, value: unknown): string | null {
  const eol = /^[^\n]*\r\n/.test(src) ? '\r\n' : '\n';
  const yaml = (v: unknown, flow = false) => {
    const out = stringify(
      { [key]: v },
      flow
        ? { lineWidth: 0, collectionStyle: 'flow', flowCollectionPadding: false }
        : { lineWidth: 0 },
    ).trimEnd();
    // Flow style also wraps the field itself in braces.
    return (flow ? out.slice(1, -1) : out).replace(/\n/g, eol);
  };
  const { raw, bodyOffset } = splitFrontMatter(src);
  if (raw === null) return value === null ? src : `---${eol}${yaml(value)}${eol}---${eol}${src}`;

  const start = src.indexOf('\n') + 1;
  const doc = parseDocument(raw);
  const map = doc.contents;
  if (doc.errors.length || (map && (!isMap(map) || map.flow))) return null;
  const pair = map?.items.find(
    (p) => String((p.key as Scalar | null)?.value ?? '').toLowerCase() === key.toLowerCase(),
  );
  if (!pair) {
    if (value === null) return src;
    const sep = !raw || raw.endsWith('\n') ? '' : eol;
    return src.slice(0, start) + raw + sep + yaml(value) + src.slice(start + raw.length);
  }

  const keyNode = pair.key as Scalar;
  const old = pair.value as Scalar | null;
  const from = keyNode.range![0];
  // An anchor would lose the aliases that point at it.
  if (old && 'anchor' in old && old.anchor) return null;
  const valueEnd = old?.range ? Math.max(old.range[1], keyNode.range![1]) : keyNode.range![1];
  let to = valueEnd;
  while (to > from && /\s/.test(raw[to - 1]!)) to--;
  if (value !== null) {
    key = String(keyNode.value);
    // `status:` with nothing after it: the range stops at the key, before its colon.
    if (!raw.slice(from, to).includes(':')) to = raw.indexOf(':', to) + 1;
    return (
      src.slice(0, start + from) + yaml(value, isSeq(old) && !!old.flow) + src.slice(start + to)
    );
  }
  const lineEnd = raw.indexOf('\n', to);
  let rest = raw.slice(0, from) + (lineEnd < 0 ? '' : raw.slice(lineEnd + 1));
  if (!rest.trim()) return src.slice(bodyOffset);
  if (lineEnd < 0) rest = rest.replace(/\r?\n$/, '');
  return src.slice(0, start) + rest + src.slice(start + raw.length);
}
