import type { EntryId } from '@/domain/types';
import type { Tree } from '@/domain/tree';
import { ws } from '../app-store';
import { parseFrontMatter, stripFrontMatter } from '@/domain/frontmatter';

/** AON's memory is an ordinary Markdown file: `AON.md` at the root, or inside a folder. */
export const AON_FILE = 'AON.md';
const MAX_PER_FILE = 4000;

type Texts = ReadonlyMap<EntryId, string>;

function aonFileIn(tree: Tree, folderId: EntryId | null) {
  return tree
    .childrenOf(folderId)
    .find((e) => e.kind === 'file' && e.name.toLocaleLowerCase() === AON_FILE.toLocaleLowerCase());
}

/** Standing instructions that apply to a document: the root AON.md, then each folder's. */
export function instructionsFor(tree: Tree, texts: Texts, docId?: EntryId): string {
  const folders: (EntryId | null)[] = [
    null,
    ...(docId ? tree.ancestors(docId).map((a) => a.id) : []),
  ];
  const parts: string[] = [];
  for (const f of folders) {
    const file = aonFileIn(tree, f);
    const body = file
      ? stripFrontMatter(texts.get(file.id) ?? '')
          .body.replace(/<!--[\s\S]*?-->/g, '')
          .trim()
      : '';
    if (body) parts.push(body.slice(0, MAX_PER_FILE));
  }
  return parts.join('\n\n');
}

/**
 * A folder is private to AON when its AON.md says `private: true`. AON then neither
 * reads nor sends anything inside it. (A root AON.md can't hide the whole workspace.)
 */
export function isPrivate(tree: Tree, texts: Texts, id: EntryId): boolean {
  return tree.ancestors(id).some((folder) => saysPrivate(tree, texts, folder.id));
}

/** Documents AON may see: not in the trash and not in a folder marked private. */
export const aonCanSee = (id: EntryId): boolean => aonSees()(id);

/** The same for a list: looks at each folder once, so thousands of files stay quick. */
export function aonSees(): (id: EntryId) => boolean {
  const { tree } = ws();
  const texts = ws().allTexts();
  const known = new Map<EntryId, boolean>();
  const hides = (folder: EntryId) => {
    let is = known.get(folder);
    if (is === undefined) known.set(folder, (is = saysPrivate(tree, texts, folder)));
    return is;
  };
  return (id) => !tree.isTrashed(id) && !tree.ancestors(id).some((f) => hides(f.id));
}

function saysPrivate(tree: Tree, texts: Texts, folderId: EntryId): boolean {
  const file = aonFileIn(tree, folderId);
  return !!file && parseFrontMatter(texts.get(file.id) ?? '')?.private === true;
}

/** Whether a folder path is, or lies in, a private folder; parts that don't exist yet are not. */
export function isPrivatePath(tree: Tree, texts: Texts, path: string): boolean {
  const parts = path.split('/').filter(Boolean);
  return parts.some((_, i) => {
    const folder = tree.findByPath(parts.slice(0, i + 1).join('/'));
    return folder?.kind === 'folder' && saysPrivate(tree, texts, folder.id);
  });
}

export const MAX_MEMORY = 300;

/** One line AON is asked to remember, as it goes in AON.md; '' when nothing is left of it. */
export const memoryLine = (text: string): string =>
  text
    .replace(/<!--|-->/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[-*#>\s]+/, '')
    .trim()
    .slice(0, MAX_MEMORY);

/** The root AON.md with one more line, or null when AON would not read that far. */
export function withMemory(src: string, line: string): string | null {
  const next = `${src.trimEnd()}\n- ${line}\n`;
  const read = stripFrontMatter(next)
    .body.replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  return read.length <= MAX_PER_FILE && read.endsWith(line) ? next : null;
}

/** The workspace's AON.md, made from the starter when there is none yet. */
export async function ensureAonFile(): Promise<EntryId> {
  return aonFileIn(ws().tree, null)?.id ?? (await ws().createFile(null, AON_FILE, STARTER)).id;
}

export const STARTER = `# How AON should help me

- Keep answers short and direct.

<!--
This file is AON's memory. AON reads it with every request; edit it any time.
Add what AON should always know: your projects, the people you work with, your language.
An AON.md inside a folder adds rules for that folder only. To keep AON out of a folder,
start that folder's AON.md with these three lines: ---, private: true, ---
-->
`;
