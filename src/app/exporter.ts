import { Zip, ZipDeflate, ZipPassThrough } from 'fflate';
import type { Entry, EntryId } from '@/domain/types';
import { baseName, isMarkdownName } from '@/domain/names';
import { saveFile } from '@/platform';
import { WorkspaceError, type Workspace } from './workspace';
import { resolveWikiTarget } from './wiki';
import { stripComments } from '@/domain/markdown-scan';
import { encodeHrefPath, relativePath } from '@/domain/paths';
import { markdownToPlainText } from './search';

/** Hands an export to the platform: a download on the web, a Save dialog or share sheet in the apps. */
export function downloadBlob(blob: Blob, filename: string): Promise<boolean> {
  return saveFile(blob, filename);
}

/** What a zip holds, and the files that could not be read and so are not in it. */
export interface ZipResult {
  /** Files and empty folders written. */
  items: number;
  bytes: number;
  missing: string[];
}

const ZIP_MAX_ITEMS = 65_000;
const ZIP_MAX_BYTES = 4_000_000_000;
const ZIP_CHUNK = 4 * 1024 * 1024;

/**
 * Writes a zip of `rootId` (or the whole workspace when null) to `sink` piece by piece,
 * preserving structure. Works through one file at a time and pauses in between, so a big
 * workspace neither fills memory nor freezes the page. A file that can't be read doesn't
 * stop the rest: it is left out and reported in `missing`.
 */
export async function writeZip(
  ws: Workspace,
  rootId: EntryId | null,
  drafts: ReadonlyMap<EntryId, string>,
  sink: (chunk: Uint8Array<ArrayBuffer>) => Promise<void> | void,
): Promise<ZipResult> {
  const tree = ws.tree;
  const items: { path: string; entry: Entry }[] = [];
  const list = (entries: readonly Entry[], prefix: string) => {
    for (const e of entries) {
      const path = prefix + e.name;
      if (e.kind === 'file') items.push({ path, entry: e });
      else {
        const children = tree.childrenOf(e.id);
        if (children.length) list(children, `${path}/`);
        else items.push({ path: `${path}/`, entry: e });
      }
    }
  };
  list(tree.childrenOf(rootId), '');
  // The zip format's own limits; going past them would write an archive nothing can open.
  if (
    items.length > ZIP_MAX_ITEMS ||
    items.reduce((sum, i) => sum + i.entry.size, 0) > ZIP_MAX_BYTES
  )
    throw new WorkspaceError(
      'This is too large for one zip (the limit is 4 GB or 65,000 files). Export folders one at a time.',
    );

  const result: ZipResult = { items: 0, bytes: 0, missing: [] };
  let pending: Uint8Array[] = [];
  let pendingBytes = 0;
  let failed: Error | null = null;
  const zip = new Zip((err, chunk) => {
    if (err) failed = err;
    else {
      pending.push(chunk);
      pendingBytes += chunk.length;
    }
  });
  const flush = async () => {
    const out = new Uint8Array(pendingBytes);
    let at = 0;
    for (const c of pending) {
      out.set(c, at);
      at += c.length;
    }
    pending = [];
    pendingBytes = 0;
    result.bytes += out.length;
    await sink(out);
  };

  let paused = performance.now();
  for (const { path, entry } of items) {
    let data = new Uint8Array();
    if (entry.kind === 'file') {
      try {
        const text = drafts.get(entry.id);
        const blob = text === undefined ? await ws.readBlob(entry.id) : new Blob([text]);
        if (!blob) throw new Error('No content is stored for this file.');
        data = new Uint8Array(await blob.arrayBuffer());
      } catch (err) {
        // The whole database went away (workspace closed): nothing after this can be read.
        if (err instanceof DOMException && err.name === 'InvalidStateError') throw err;
        // Deleted for good while the zip was being made: not missing, just gone.
        if (ws.get(entry.id)) result.missing.push(path);
        continue;
      }
    }
    // Everything but text is already compressed (Office files, PDFs, pictures, media).
    const part = ws.isTextEntry(entry)
      ? new ZipDeflate(path, { level: 6 })
      : new ZipPassThrough(path);
    zip.add(part);
    part.push(data, true);
    if (failed) throw failed;
    result.items++;
    if (pendingBytes >= ZIP_CHUNK) await flush();
    if (performance.now() - paused > 30) {
      await new Promise((r) => setTimeout(r));
      paused = performance.now();
    }
  }
  zip.end();
  if (failed) throw failed;
  await flush();
  return result;
}

/** A zip of `rootId` (or the whole workspace when null) in memory. */
export async function buildZip(
  ws: Workspace,
  rootId: EntryId | null,
  drafts: ReadonlyMap<EntryId, string> = new Map(),
): Promise<ZipResult & { blob: Blob }> {
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const result = await writeZip(ws, rootId, drafts, (c) => void chunks.push(c));
  return { ...result, blob: new Blob(chunks, { type: 'application/zip' }) };
}

/** Exports a zip. `saved` is false when the person cancelled. */
export async function exportZip(
  ws: Workspace,
  rootId: EntryId | null,
  drafts?: ReadonlyMap<EntryId, string>,
): Promise<ZipResult & { saved: boolean }> {
  const { blob, ...result } = await buildZip(ws, rootId, drafts);
  const name = rootId ? ws.get(rootId)!.name : ws.name;
  return { ...result, saved: await downloadBlob(blob, `${name}.zip`) };
}

export async function exportFile(ws: Workspace, id: EntryId, draft?: string) {
  const e = ws.get(id);
  if (!e) return;
  const blob = draft === undefined ? await ws.readBlob(id) : new Blob([draft], { type: e.mime });
  if (blob) await downloadBlob(blob, e.name);
}

const HTML_STYLES = `
body{margin:0;background:#fff;color:#1a1a1a;font:16px/1.65 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:48px 24px}
h1,h2,h3,h4{line-height:1.25;font-weight:600;margin:1.6em 0 .6em}h1{font-size:2.2em;margin-top:0}h2{font-size:1.6em}h3{font-size:1.25em}
a{color:#0075de}code{font:.9em "JetBrains Mono",ui-monospace,monospace;background:#f6f5f4;padding:.15em .35em;border-radius:4px}
pre{background:#f6f5f4;border:1px solid #e5e3df;border-radius:8px;padding:16px;overflow:auto}pre code{background:none;padding:0}
blockquote{margin:1em 0;padding:.2em 1em;border-left:3px solid #c8c4be;color:#5d5b54}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #e5e3df;padding:6px 12px;text-align:left}th{background:#fafaf9}
img{max-width:100%}.heading-anchor{display:none}.code-lang{display:none}hr{border:0;border-top:1px solid #e5e3df}
.contains-task-list{list-style:none;padding-left:1em}
blockquote.callout,details.callout{border-left-color:#5645d4;background:#f4f2fc;color:#1a1a1a;border-radius:0 8px 8px 0;padding:.6em 1em}.callout-title{display:block;font-weight:600}
`;

/** Standalone HTML (sanitized, no scripts) that opens anywhere. */
export async function documentHtml(
  title: string,
  markdown: string,
  /** Relative href for a [[wiki link]] target, so links keep working next to the exported file. */
  resolveWiki?: (target: string) => string | null,
): Promise<string> {
  // Loaded on demand: the renderer is large and only needed for exports and the preview.
  const { renderMarkdown } = await import('@/lib/markdown/render');
  // Headings carry data-heading in the app; real ids make anchors work in the exported file.
  let html = renderMarkdown(markdown).html.replace(/ data-heading="/g, ' id="');
  if (resolveWiki && html.includes('data-wiki=')) {
    const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
    for (const el of doc.querySelectorAll<HTMLElement>('[data-wiki]')) {
      const href = resolveWiki(el.dataset.wiki!);
      if (!href) continue;
      const attr = el.tagName === 'IMG' ? 'src' : 'href';
      const fragment = el.getAttribute(attr)?.match(/#.*$/)?.[0] ?? '';
      el.setAttribute(attr, href + (attr === 'href' ? fragment : ''));
    }
    html = doc.body.innerHTML;
  }
  const safeTitle = title.replace(
    /[&<>"]/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!,
  );
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${safeTitle}</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.19.0/dist/katex.min.css">
<style>${HTML_STYLES}</style></head>
<body><main>${html}</main></body></html>`;
}

export async function exportHtml(ws: Workspace, id: EntryId, draft?: string) {
  const e = ws.get(id);
  if (!e) return;
  const text = draft ?? (await ws.readText(id));
  const tree = ws.tree;
  const fromDir = tree.dirOf(id);
  const resolveWiki = (target: string) => {
    const hit = resolveWikiTarget(tree, target, fromDir);
    return hit ? encodeHrefPath(relativePath(fromDir, tree.pathOf(hit.id))) : null;
  };
  const html = isMarkdownName(e.name)
    ? await documentHtml(baseName(e.name), text, resolveWiki)
    : await documentHtml(e.name, '~~~~~~~~\n' + text + '\n~~~~~~~~');
  await downloadBlob(new Blob([html], { type: 'text/html' }), `${baseName(e.name)}.html`);
}

/** Plain text: Markdown syntax is dropped so the words read cleanly anywhere. */
export async function exportText(ws: Workspace, id: EntryId, draft?: string) {
  const e = ws.get(id);
  if (!e) return;
  const text = draft ?? (await ws.readText(id));
  const plain = isMarkdownName(e.name) ? markdownToPlainText(stripComments(text)) : text;
  await downloadBlob(
    new Blob([plain], { type: 'text/plain;charset=utf-8' }),
    `${baseName(e.name)}.txt`,
  );
}
