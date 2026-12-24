import { strToU8, zipSync } from 'fflate';
import type { Entry, EntryId } from '@/domain/types';
import { isMarkdownName } from '@/domain/names';
import { stripComments } from '@/domain/markdown-scan';
import { encodeHrefPath, relativePath, safeDecode } from '@/domain/paths';
import { markdownToPlainText } from './search';
import { downloadBlob } from './exporter';
import { resolveWikiTarget } from './wiki';
import { resolveMarkdownLink, type Workspace } from './workspace';

/**
 * Publishes a folder (or the whole workspace) as a static website: one page per
 * Markdown document, links between them rewritten to `.html`, the images and files
 * they use copied in, and a home page that lists and searches every page. The zip
 * opens from a disk or uploads to any static host. Nothing here needs a server.
 */

export interface PublishOptions {
  /** The folder to publish; null is the workspace root. */
  rootId: EntryId | null;
  /** Text that isn't saved yet, by document. */
  drafts?: ReadonlyMap<EntryId, string>;
  /** Site title; defaults to the folder or workspace name. */
  title?: string;
  /** Add a "Made with My Doc" line to every page. */
  credit?: boolean;
}

/** Search text kept for each page on the home page. */
const MAX_SEARCH_CHARS = 4000;
/** Plain text: there is no product address to send readers to, so the credit doesn't link. */
const CREDIT = 'Made with My Doc';

const SITE_STYLES = `
body{margin:0;background:#fff;color:#1a1a1a;font:16px/1.65 Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
main{max-width:760px;margin:0 auto;padding:24px 24px 64px}
h1,h2,h3,h4{line-height:1.25;font-weight:600;margin:1.6em 0 .6em}h1{font-size:2.2em;margin-top:.4em}h2{font-size:1.6em}h3{font-size:1.25em}
a{color:#0075de}code{font:.9em "JetBrains Mono",ui-monospace,monospace;background:#f6f5f4;padding:.15em .35em;border-radius:4px}
pre{background:#f6f5f4;border:1px solid #e5e3df;border-radius:8px;padding:16px;overflow:auto}pre code{background:none;padding:0}
blockquote{margin:1em 0;padding:.2em 1em;border-left:3px solid #c8c4be;color:#5d5b54}
table{border-collapse:collapse;width:100%}th,td{border:1px solid #e5e3df;padding:6px 12px;text-align:left}th{background:#fafaf9}
img{max-width:100%}.heading-anchor{display:none}.code-lang{display:none}hr{border:0;border-top:1px solid #e5e3df}
.contains-task-list{list-style:none;padding-left:1em}
blockquote.callout,details.callout{border-left-color:#5645d4;background:#f4f2fc;color:#1a1a1a;border-radius:0 8px 8px 0;padding:.6em 1em}.callout-title{display:block;font-weight:600}
.site-bar{display:flex;align-items:center;gap:12px;max-width:760px;margin:0 auto;padding:18px 24px 0;font-size:14px;color:#5d5b54}
.site-bar a{color:inherit;text-decoration:none;font-weight:600}
.site-credit{max-width:760px;margin:48px auto 0;padding:16px 24px 0;border-top:1px solid #e5e3df;font-size:13px;color:#8a877e}
.site-list{list-style:none;padding:0;margin:24px 0 0}
.site-list li{padding:10px 0;border-bottom:1px solid #efedea}
.site-list a{font-weight:600;text-decoration:none}.site-list a:hover{text-decoration:underline}
.site-list small{display:block;color:#8a877e;font-size:13px}
.site-search{width:100%;box-sizing:border-box;font:inherit;padding:10px 14px;border:1px solid #c8c4be;border-radius:8px;margin-top:20px}
.site-empty{display:none;color:#8a877e;margin-top:24px}
`;

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

/** `true` for http:, mailto:, //host and other addresses that leave the site. */
const isExternal = (href: string) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href);

interface Page {
  entry: Entry;
  path: string;
  /** Path of the `.html` file in the site. */
  file: string;
  title: string;
  search: string;
}

export async function buildSite(
  ws: Workspace,
  opts: PublishOptions,
): Promise<{ files: Record<string, Uint8Array>; pages: number }> {
  const tree = ws.tree;
  const rootPath = opts.rootId ? tree.pathOf(opts.rootId) : '';
  // An empty root path is the workspace root, which holds everything.
  const inside = (path: string) =>
    !rootPath || path === rootPath || path.startsWith(`${rootPath}/`);
  const { renderMarkdown } = await import('@/lib/markdown/render');
  const files: Record<string, Uint8Array> = Object.create(null);

  const pages: Page[] = [];
  const byPath = new Map<string, Page>();
  for (const e of tree.liveFiles()) {
    const path = tree.pathOf(e.id);
    if (!isMarkdownName(e.name) || !inside(path)) continue;
    const file = `${path.slice(0, -e.name.length)}${e.name.replace(/\.(md|markdown|mdx)$/i, '')}.html`;
    const page: Page = { entry: e, path, file, title: '', search: '' };
    pages.push(page);
    byPath.set(path, page);
  }

  // Files a page links to or shows are copied in; links to documents outside the folder are dropped.
  const assets = new Set<string>();
  const copyAsset = (path: string) => {
    assets.add(path);
    return path;
  };
  const targetHref = (page: Page, href: string): string | null => {
    if (isExternal(href)) return href;
    const fragment = href.match(/#.*$/)?.[0] ?? '';
    const raw = href.slice(0, href.length - fragment.length).split('?')[0] ?? '';
    if (!raw) return fragment || null;
    const hit = resolveMarkdownLink(tree, tree.dirOf(page.entry.id), safeDecode(raw));
    if (!hit || tree.isTrashed(hit.id) || !inside(tree.pathOf(hit.id))) return null;
    const target = byPath.get(tree.pathOf(hit.id));
    const to = target ? target.file : copyAsset(tree.pathOf(hit.id));
    return encodeHrefPath(relativePath(tree.dirOf(page.entry.id), to)) + fragment;
  };

  for (const page of pages) {
    const text = opts.drafts?.get(page.entry.id) ?? (await ws.readText(page.entry.id));
    const rendered = renderMarkdown(text).html.replace(/ data-heading="/g, ' id="');
    const doc = new DOMParser().parseFromString(`<body>${rendered}</body>`, 'text/html');
    // Wiki links are by name (or alias): turn each into the document's path first.
    for (const el of doc.querySelectorAll<HTMLElement>('[data-wiki]')) {
      const attr = el.tagName === 'IMG' ? 'src' : 'href';
      const fragment = el.getAttribute(attr)?.match(/#.*$/)?.[0] ?? '';
      const hit = resolveWikiTarget(tree, el.dataset.wiki!, tree.dirOf(page.entry.id));
      // From the workspace root: pages in folders would read a bare path as relative.
      if (el.dataset.wiki)
        el.setAttribute(
          attr,
          (hit ? `/${encodeHrefPath(tree.pathOf(hit.id))}` : el.dataset.wiki) + fragment,
        );
    }
    for (const el of doc.querySelectorAll<HTMLAnchorElement>('a[href]')) {
      const href = targetHref(page, el.getAttribute('href')!);
      if (href === null) el.removeAttribute('href');
      else el.setAttribute('href', href);
    }
    for (const el of doc.querySelectorAll<HTMLImageElement>('img[src]')) {
      const src = targetHref(page, el.getAttribute('src')!);
      if (src === null) el.removeAttribute('src');
      else el.setAttribute('src', src);
    }
    page.search = markdownToPlainText(stripComments(text))
      .toLocaleLowerCase()
      .slice(0, MAX_SEARCH_CHARS);
    page.title =
      (doc.querySelector('h1')?.textContent ?? '').replace(/\s*#$/, '').trim() ||
      page.entry.name.replace(/\.(md|markdown|mdx)$/i, '');
    const home = encodeHrefPath(relativePath(tree.dirOf(page.entry.id), 'index.html'));
    files[page.file] = strToU8(
      `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(page.title)}</title>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.19.0/dist/katex.min.css">
<style>${SITE_STYLES}</style></head>
<body><nav class="site-bar"><a href="${home}">${escapeHtml(opts.title ?? ws.name)}</a></nav><main>${doc.body.innerHTML}</main>${
        opts.credit === false ? '' : `<footer class="site-credit">${CREDIT}</footer>`
      }</body></html>`,
    );
  }

  for (const path of assets) {
    const hit = tree.findByPath(path);
    const blob = hit ? await ws.readBlob(hit.id) : null;
    if (blob) files[path] = new Uint8Array(await blob.arrayBuffer());
  }

  files['index.html'] = strToU8(homePage(pages, opts));
  return { files, pages: pages.length };
}

function homePage(pages: Page[], opts: PublishOptions): string {
  const title = escapeHtml(opts.title ?? 'Notes');
  // A JSON literal inside a script: `<` is escaped so page text can't close the tag.
  const data = JSON.stringify(pages.map((p) => ({ t: p.title, p: p.file, s: p.search }))).replace(
    /</g,
    '\\u003c',
  );
  const folderOf = (p: Page) => {
    const rest = p.path.slice(0, -p.entry.name.length).replace(/\/$/, '');
    return rest || '';
  };
  const rows = pages
    .slice()
    .sort((a, b) => folderOf(a).localeCompare(folderOf(b)) || a.title.localeCompare(b.title))
    .map((p) => {
      const folder = folderOf(p);
      return `<li><a href="${encodeHrefPath(p.file)}">${escapeHtml(p.title)}</a>${
        folder ? `<small>${escapeHtml(folder.split('/').join(' / '))}</small>` : ''
      }</li>`;
    })
    .join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title><style>${SITE_STYLES}</style></head>
<body><main><h1>${title}</h1><p>${pages.length} page${pages.length === 1 ? '' : 's'}</p>
<input class="site-search" id="q" type="search" placeholder="Search these pages" autocomplete="off" aria-label="Search these pages">
<p class="site-empty" id="empty">No page matches.</p><ol class="site-list" id="list">${rows}</ol></main>
<footer class="site-credit">${opts.credit === false ? '' : CREDIT}</footer>
<script>const P=${data};const q=document.getElementById('q'),items=[...document.querySelectorAll('#list li')];
q.addEventListener('input',()=>{const v=q.value.trim().toLowerCase();let n=0;P.forEach((p,i)=>{const hit=!v||p.t.toLowerCase().includes(v)||p.s.includes(v);items[i].hidden=!hit;if(hit)n++});document.getElementById('empty').style.display=n?'none':'block'})</script>
</body></html>`;
}

export async function exportSite(ws: Workspace, opts: PublishOptions): Promise<boolean> {
  // Named after the folder it publishes, or the workspace.
  const title = opts.title ?? (opts.rootId ? (ws.get(opts.rootId)?.name ?? 'site') : ws.name);
  const { files, pages } = await buildSite(ws, { ...opts, title });
  if (!pages) return false;
  const zip = zipSync(files, { level: 6 });
  return downloadBlob(
    new Blob([zip as Uint8Array<ArrayBuffer>], { type: 'application/zip' }),
    `${title}-site.zip`,
  );
}
