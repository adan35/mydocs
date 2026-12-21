import type { Entry } from '@/domain/types';
import type { Tree } from '@/domain/tree';
import { resolveWikiLink } from './workspace';
import { useApp } from './app-store';

/**
 * Resolves a wiki target (`[[Name]]`, `[[Folder/Name]]`) to a live document: by file
 * name or path, then by an `aliases:` front-matter name. Works with no open session
 * (exports in tests), where only names resolve.
 */
export function resolveWikiTarget(tree: Tree, target: string): Entry | undefined {
  return (
    resolveWikiLink(tree, target) ?? useApp.getState().session?.knowledge.resolveWiki(tree, target)
  );
}
