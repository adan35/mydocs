import type { Entry, EntryId } from '@/domain/types';
import type { Tree } from '@/domain/tree';
import { extractLinks, type RawLink } from '@/domain/links';
import { extractTags } from '@/domain/tags';
import { baseName, isMarkdownName } from '@/domain/names';
import { findMentions } from '@/domain/mentions';
import { resolveMarkdownLink, resolveWikiLink, wikiCandidates } from './workspace';
import { extractAliases } from '@/domain/frontmatter';
import { extractTasks, SPRINT_TAG, type Task } from '@/domain/tasks';
import { readSprints, type Sprint } from '@/domain/sprints';
import { isShared } from '@/domain/projects';
import { readProps, type DocProps } from '@/domain/properties';

interface DocFacts {
  links: RawLink[];
  tags: string[];
  aliases: string[];
  tasks: Task[];
  props: DocProps;
  /** Set only for the document that lists the sprints. */
  sprints: Sprint[] | null;
}

/**
 * Derived knowledge: tags and links parsed from Markdown. Nothing here is stored;
 * the documents themselves are the source of truth, so exports lose nothing.
 */
export class KnowledgeIndex {
  private facts = new Map<EntryId, DocFacts>();
  /** Bumped on every change to the facts; derived caches compare against it. */
  private version = 0;
  /** Link resolution depends only on the tree, so it is cached per tree snapshot. */
  private resolved = new WeakMap<Tree, Map<string, EntryId | null>>();
  /** target → documents linking to it, rebuilt lazily when the tree or facts change. */
  private reverse: { tree: Tree; version: number; map: Map<EntryId, EntryId[]> } | null = null;
  /** Alias (lower-case) → documents declaring it in `aliases:`. */
  private aliasIndex = new Map<string, EntryId[]>();

  update(id: EntryId, name: string, text: string) {
    this.version++;
    this.forgetAliases(id);
    if (!isMarkdownName(name)) {
      this.facts.delete(id);
      return;
    }
    const tasks = extractTasks(text);
    // A task's sprint is about that task, not a subject of the document.
    const planned = tasks.some((t) => t.sprint);
    this.facts.set(id, {
      links: extractLinks(text),
      tags: extractTags(text).filter((t) => !planned || !SPRINT_TAG.test(t)),
      aliases: [],
      tasks,
      sprints: readSprints(text),
      props: readProps(text),
    });
    for (const a of extractAliases(text, name)) {
      const key = a.toLowerCase();
      this.facts.get(id)!.aliases.push(a);
      const list = this.aliasIndex.get(key);
      if (list) list.push(id);
      else this.aliasIndex.set(key, [id]);
    }
  }

  remove(id: EntryId) {
    this.version++;
    this.facts.delete(id);
    this.forgetAliases(id);
  }

  private forgetAliases(id: EntryId) {
    for (const [key, list] of this.aliasIndex) {
      const i = list.indexOf(id);
      if (i !== -1) list.splice(i, 1);
      if (!list.length) this.aliasIndex.delete(key);
    }
  }

  /** The `aliases:` names of a document, as written. */
  aliasesOf(id: EntryId): string[] {
    return this.facts.get(id)?.aliases ?? [];
  }

  /**
   * Resolves `[[Target]]` by file name or path first, then by an alias. When several
   * documents claim the same alias, Markdown files win and the first found is used
   * (the Links panel reports the link as ambiguous).
   */
  resolveWiki(tree: Tree, target: string, fromDir = ''): Entry | undefined {
    const byName = resolveWikiLink(tree, target, fromDir);
    if (byName) return byName;
    if (target.includes('/')) return undefined;
    let best: Entry | undefined;
    for (const id of this.aliasIndex.get(target.trim().toLowerCase()) ?? []) {
      const e = tree.get(id);
      if (!e || tree.isTrashed(id)) continue;
      if (!best || (isMarkdownName(e.name) && !isMarkdownName(best.name))) best = e;
    }
    return best;
  }

  /** Live documents an alias target could mean, beyond those named like it. */
  aliasCandidates(tree: Tree, target: string): Entry[] {
    return (this.aliasIndex.get(target.trim().toLowerCase()) ?? [])
      .map((id) => tree.get(id))
      .filter((e): e is NonNullable<typeof e> => !!e && !tree.isTrashed(e.id));
  }

  /** Markdown documents the index knows about (live and trashed). */
  documents(): EntryId[] {
    return [...this.facts.keys()];
  }

  tagsOf(id: EntryId): string[] {
    return this.facts.get(id)?.tags ?? [];
  }

  tasksOf(id: EntryId): readonly Task[] {
    return this.facts.get(id)?.tasks ?? [];
  }

  /** The document that lists the sprints (the oldest, should there be copies) and its list. */
  sprintList(tree: Tree): { id: EntryId; sprints: Sprint[] } | null {
    let found: { id: EntryId; sprints: Sprint[]; at: number } | null = null;
    for (const [id, { sprints }] of this.facts) {
      const at = tree.get(id)?.createdAt ?? 0;
      if (sprints && !tree.isTrashed(id) && (!found || at < found.at)) found = { id, sprints, at };
    }
    return found;
  }

  /** The folders that are projects, each with the document that lists its tasks. */
  projects(tree: Tree): Map<EntryId, EntryId> {
    const out = new Map<EntryId, EntryId>();
    for (const [id, { props }] of this.facts) {
      if (!props.project || props.archived || tree.isTrashed(id)) continue;
      const folder = tree.parentOf(id);
      if (!folder) continue;
      // What others share arrives in "Shared" and a person's folder in it: neither is one project.
      const path = tree.pathOf(folder.id);
      if (isShared(path) && path.split('/').length < 3) continue;
      const other = tree.get(out.get(folder.id));
      if (!other || tree.get(id)!.createdAt < other.createdAt) out.set(folder.id, id);
    }
    return out;
  }

  /** Status and due date, from the document's front matter. */
  propsOf(id: EntryId): DocProps | undefined {
    return this.facts.get(id)?.props;
  }

  /** All tags with counts, over live documents only. */
  allTags(tree: Tree): { tag: string; count: number }[] {
    const counts = new Map<string, number>();
    for (const [id, f] of this.facts) {
      if (tree.isTrashed(id)) continue;
      for (const t of f.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
    }
    return [...counts]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => a.tag.localeCompare(b.tag));
  }

  docsWithTag(tree: Tree, tag: string): EntryId[] {
    const out: EntryId[] = [];
    for (const [id, f] of this.facts) if (!tree.isTrashed(id) && f.tags.includes(tag)) out.push(id);
    return out;
  }

  /** Resolves a link written in document `fromId` to an entry id. */
  resolve(
    tree: Tree,
    fromId: EntryId,
    link: Pick<RawLink, 'kind' | 'target'>,
  ): EntryId | undefined {
    let cache = this.resolved.get(tree);
    if (!cache) this.resolved.set(tree, (cache = new Map()));
    const key = `${link.kind === 'wiki' ? 'w' : 'p'}\0${tree.dirOf(fromId)}\0${link.target}`;
    const hit = cache.get(key);
    if (hit !== undefined) return hit ?? undefined;
    const id = this.resolveUncached(tree, fromId, link);
    cache.set(key, id ?? null);
    return id;
  }

  private resolveUncached(
    tree: Tree,
    fromId: EntryId,
    link: Pick<RawLink, 'kind' | 'target'>,
  ): EntryId | undefined {
    const dir = tree.dirOf(fromId);
    return link.kind === 'wiki'
      ? this.resolveWiki(tree, link.target, dir)?.id
      : resolveMarkdownLink(tree, dir, link.target)?.id;
  }

  /**
   * Wiki links whose name matches several documents. They resolve to one of them
   * (Markdown first, then the first found), which may not be the one meant.
   */
  ambiguousLinks(tree: Tree, id: EntryId): { link: RawLink; candidates: EntryId[] }[] {
    const out: { link: RawLink; candidates: EntryId[] }[] = [];
    const seen = new Set<string>();
    for (const link of this.facts.get(id)?.links ?? []) {
      if (link.kind !== 'wiki' || link.embed) continue;
      const key = link.target.trim().toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const candidates = [
        ...new Set([
          ...wikiCandidates(tree, link.target, tree.dirOf(id)).filter((e) =>
            isMarkdownName(e.name),
          ),
          ...this.aliasCandidates(tree, link.target),
        ]),
      ];
      if (candidates.length > 1) out.push({ link, candidates: candidates.map((e) => e.id) });
    }
    return out;
  }

  /** True when `id` has at least one link that opens another live document. */
  linkedFrom(tree: Tree, id: EntryId): boolean {
    return this.outgoing(tree, id).some((o) => o.targetId !== undefined && o.targetId !== id);
  }

  outgoing(tree: Tree, id: EntryId): { link: RawLink; targetId?: EntryId }[] {
    return (this.facts.get(id)?.links ?? []).map((link) => ({
      link,
      targetId: this.resolve(tree, id, link),
    }));
  }

  /** Documents linking to `id`. */
  backlinks(tree: Tree, id: EntryId): EntryId[] {
    if (!this.reverse || this.reverse.tree !== tree || this.reverse.version !== this.version) {
      const map = new Map<EntryId, EntryId[]>();
      for (const [from, f] of this.facts) {
        if (tree.isTrashed(from)) continue;
        const targets = new Set<EntryId>();
        for (const l of f.links) {
          if (l.kind === 'image') continue;
          const t = this.resolve(tree, from, l);
          if (t && t !== from) targets.add(t);
        }
        for (const t of targets) {
          const list = map.get(t);
          if (list) list.push(from);
          else map.set(t, [from]);
        }
      }
      this.reverse = { tree, version: this.version, map };
    }
    return [...(this.reverse.map.get(id) ?? [])];
  }

  /**
   * Documents that mention `id`'s name in plain text without linking to it.
   * Scans text only on demand (when the panel is open), capped for big workspaces.
   */
  unlinkedMentions(
    tree: Tree,
    id: EntryId,
    texts: ReadonlyMap<EntryId, string>,
    limit = 30,
  ): { id: EntryId; count: number }[] {
    const target = tree.get(id);
    if (!target) return [];
    const name = baseName(target.name);
    if (name.length < 3) return [];
    const linked = new Set(this.backlinks(tree, id));
    const needle = name.toLocaleLowerCase();
    const out: { id: EntryId; count: number }[] = [];
    for (const from of this.facts.keys()) {
      if (from === id || linked.has(from) || tree.isTrashed(from)) continue;
      const text = texts.get(from);
      // Cheap pre-check before the precise scan.
      if (!text || !text.toLocaleLowerCase().includes(needle)) continue;
      const count = findMentions(text, name).length;
      if (count) out.push({ id: from, count });
      if (out.length >= limit) break;
    }
    return out.sort((a, b) => b.count - a.count);
  }

  /**
   * Related documents, ranked by direct links, shared tags, shared link targets
   * and sharing a folder. Quiet suggestions, never stored.
   */
  related(tree: Tree, id: EntryId, limit = 6): EntryId[] {
    const mine = this.facts.get(id);
    if (!mine) return [];
    const myTags = new Set(mine.tags);
    const myTargets = new Set(
      this.outgoing(tree, id)
        .map((o) => o.targetId)
        .filter((t): t is EntryId => !!t),
    );
    const linkedFrom = new Set(this.backlinks(tree, id));
    const folder = tree.get(id)?.parentId ?? null;
    const scores: { id: EntryId; score: number }[] = [];
    for (const [other, f] of this.facts) {
      if (other === id || tree.isTrashed(other)) continue;
      let score = 0;
      if (myTargets.has(other)) score += 3;
      if (linkedFrom.has(other)) score += 3;
      for (const t of f.tags) if (myTags.has(t)) score += 2;
      if (score === 0 && !f.links.length) continue;
      for (const l of f.links) {
        const target = l.kind === 'image' ? undefined : this.resolve(tree, other, l);
        if (target && target !== id && myTargets.has(target)) score += 1;
      }
      if (score > 0 && tree.get(other)?.parentId === folder) score += 1;
      if (score > 0) scores.push({ id: other, score });
    }
    return scores
      .sort(
        (a, b) =>
          b.score - a.score || (tree.get(b.id)?.updatedAt ?? 0) - (tree.get(a.id)?.updatedAt ?? 0),
      )
      .slice(0, limit)
      .map((s) => s.id);
  }

  /** Links that point at nothing (useful for "broken link" hints). */
  brokenLinks(tree: Tree, id: EntryId): RawLink[] {
    return this.outgoing(tree, id)
      .filter((o) => !o.targetId)
      .map((o) => o.link);
  }
}
