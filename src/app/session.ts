import type { EntryId } from '@/domain/types';
import { KnowledgeIndex } from './knowledge';
import { FileTexts } from './file-texts';
import { SearchIndex } from './search';
import type { Workspace, WorkspaceEvent } from './workspace';

/** How long indexing may hold the page before it lets input and drawing through. */
const SLICE_MS = 12;

const nextTask = () => new Promise<void>((r) => setTimeout(r, 0));
/** Waits for the page to have nothing better to do, but not for long. */
const whenIdle = () =>
  new Promise<void>((r) =>
    'requestIdleCallback' in globalThis
      ? requestIdleCallback(() => r(), { timeout: 200 })
      : setTimeout(r, 4),
  );

/**
 * A workspace plus the derived indexes that make it searchable and linkable.
 * Indexes are rebuilt on open and updated incrementally as documents change.
 */
export class WorkspaceSession {
  readonly knowledge = new KnowledgeIndex();
  readonly search = new SearchIndex();
  private indexedPaths = new Map<EntryId, string>();
  private unsubscribe: () => void;
  private listeners = new Set<() => void>();
  /** Entries the first build has not reached yet. */
  private building = new Set<EntryId>();
  private disposed = false;
  private syncTimer?: ReturnType<typeof setTimeout>;
  private notifyTimer?: ReturnType<typeof setTimeout>;
  readonly files: FileTexts;
  ready: Promise<void>;

  constructor(readonly workspace: Workspace) {
    this.files = new FileTexts(workspace, (id) => this.onFileText(id));
    this.unsubscribe = workspace.subscribe((e) => this.onEvent(e));
    this.ready = this.buildIndexes();
  }

  /** Notified after indexes change (tags, backlinks, search). */
  onIndexChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify() {
    for (const fn of this.listeners) fn();
  }

  /** Runs `fn` over `ids`, letting the page breathe between short bursts of work. */
  private async inSlices(ids: EntryId[], pause: () => Promise<void>, fn: (id: EntryId) => void) {
    let until = performance.now() + SLICE_MS;
    for (const id of ids) {
      if (this.disposed) return;
      fn(id);
      if (performance.now() < until) continue;
      await pause();
      until = performance.now() + SLICE_MS;
    }
  }

  private async buildIndexes() {
    const { tree } = this.workspace;
    const texts = this.workspace.allTexts();
    const ids: EntryId[] = [];
    for (const e of tree.liveEntries()) {
      ids.push(e.id);
      if (e.kind === 'file') this.knowledge.update(e.id, e.name, texts.get(e.id) ?? '');
    }
    this.building = new Set(ids);
    await this.inSlices(ids, nextTask, (id) => {
      // Changed (and indexed) while this was running.
      if (this.building.delete(id)) this.indexEntry(id);
    });
    this.building.clear();
    if (this.disposed) return;
    this.notify();
    void this.readFiles();
  }

  /** The words inside PDF and Office files: what was read before first, then the rest. */
  private async readFiles() {
    const known = await this.files.load();
    await this.inSlices(known, whenIdle, (id) => this.indexEntry(id));
    if (this.disposed) return;
    if (known.length) this.notify();
    this.files.sync();
  }

  private indexEntry(id: EntryId) {
    this.building.delete(id);
    const tree = this.workspace.tree;
    const e = tree.get(id);
    if (!e || tree.isTrashed(id)) {
      this.search.remove(id);
      this.knowledge.remove(id);
      this.indexedPaths.delete(id);
      return;
    }
    const text = e.kind === 'file' ? (this.workspace.allTexts().get(id) ?? '') : '';
    if (e.kind === 'file') this.knowledge.update(id, e.name, text);
    const path = tree.pathOf(id);
    this.indexedPaths.set(id, path);
    const inside = this.workspace.isEditable(e) ? { text } : this.files.get(id);
    this.search.upsert(
      id,
      e.name,
      path,
      inside?.text ?? '',
      this.knowledge.tagsOf(id),
      this.knowledge.aliasesOf(id),
      inside?.headings,
    );
  }

  private onEvent(event: WorkspaceEvent) {
    if (event.type === 'content') {
      for (const id of event.ids) {
        this.files.drop(id);
        this.indexEntry(id);
      }
      // A workbook being edited saves every second or so: read it once that settles.
      clearTimeout(this.syncTimer);
      this.syncTimer = setTimeout(() => this.files.sync(), 5000);
    } else {
      // Tree changed: reindex entries whose path or liveness changed.
      const tree = this.workspace.tree;
      const seen = new Set<EntryId>();
      for (const e of tree.liveEntries()) {
        seen.add(e.id);
        if (this.building.has(e.id) || this.indexedPaths.get(e.id) === tree.pathOf(e.id)) continue;
        this.files.keep(e);
        this.indexEntry(e.id);
      }
      for (const id of [...this.indexedPaths.keys()]) if (!seen.has(id)) this.indexEntry(id);
      this.files.sync();
    }
    this.notify();
  }

  private onFileText(id: EntryId) {
    this.indexEntry(id);
    // Files can finish many times a second: open views refresh at a calmer pace.
    this.notifyTimer ??= setTimeout(() => {
      this.notifyTimer = undefined;
      this.notify();
    }, 1000);
  }

  dispose() {
    this.disposed = true;
    this.files.stop();
    clearTimeout(this.syncTimer);
    clearTimeout(this.notifyTimer);
    this.unsubscribe();
    this.listeners.clear();
    this.workspace.store.close();
  }
}
