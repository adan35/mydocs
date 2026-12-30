import type { Entry, EntryId } from '@/domain/types';
import { extensionOf } from '@/domain/names';
import { OFFICE_TEXT_EXTENSIONS, type FileText } from '@/lib/office-text';
import { convertInBackground, WorkerLost } from '@/lib/convert/client';
import { canWrite, type Workspace } from './workspace';

export const READABLE = new Set([...OFFICE_TEXT_EXTENSIONS, 'pdf', 'docx', 'xlsx', 'xls']);
const MAX_BYTES = 100 * 1024 * 1024;
const TIMEOUT_MS = 60_000;
const MAX_TRIES = 3;
/** Raise when reading improves, so files already read are read again. */
const READER_VERSION = 1;
const PREFIX = 'text:';

/** What was read from one file, kept in the workspace database so it is read only once. */
interface FileRecord extends FileText {
  v: number;
  /** The entry's `updatedAt` and size when it was read. */
  at: number;
  size: number;
  /**
   * `reading` is saved before starting: a file that takes the whole tab down with it is
   * found in this state next time, and given up on after `MAX_TRIES`.
   */
  state: 'reading' | 'done' | 'failed';
  tries: number;
}

export interface FileTextProgress {
  /** Files whose text can be searched, once read. */
  total: number;
  /** Still waiting to be read. */
  left: number;
  /** Read, but without any words: scans, locked or damaged files. */
  unreadable: number;
}

/** Loaded apart from reading, so that failing to load it is never held against a file. */
async function loadPdfReader() {
  const [{ pdfText }, { loadPdfJs }] = await Promise.all([
    import('@/lib/pdf-text'),
    import('@/lib/pdfjs'),
  ]);
  await loadPdfJs();
  return pdfText;
}

/** Gets ready to read the words of one kind of file; the function it gives does the reading. */
export async function textReader(name: string): Promise<(data: Uint8Array) => Promise<FileText>> {
  const pdf = extensionOf(name) === 'pdf' ? await loadPdfReader() : null;
  return (data) =>
    pdf ? pdf(data, TIMEOUT_MS) : convertInBackground('fileText', { data, name }, TIMEOUT_MS);
}

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The words inside PDF and Office files. Files are read one at a time in the background,
 * newest first; the text is a derived cache that can be thrown away and read again.
 */
export class FileTexts {
  private records = new Map<EntryId, FileRecord>();
  private running: Promise<void> | null = null;
  private stopped = false;
  private loaded = false;

  constructor(
    private workspace: Workspace,
    /** Called when the text of a file is ready. */
    private onText: (id: EntryId) => void,
  ) {}

  get(id: EntryId): FileText | undefined {
    const r = this.records.get(id);
    const e = this.workspace.get(id);
    return r?.state === 'done' && e && this.isCurrent(r, e) ? r : undefined;
  }

  /** Loads what was read before. Returns the files that have text. */
  async load(): Promise<EntryId[]> {
    try {
      const saved = await this.workspace.store.listMeta<FileRecord>(PREFIX);
      for (const [key, record] of saved) this.records.set(key.slice(PREFIX.length), record);
    } catch (err) {
      console.warn('The saved search text could not be loaded; files will be read again.', err);
    }
    this.loaded = true;
    this.prune();
    return [...this.records.keys()].filter((id) => this.get(id)?.text);
  }

  /** Reads files that are new or changed since they were last read. */
  sync() {
    if (!this.loaded || this.stopped) return;
    this.prune();
    this.running ??= this.run()
      // Reading could not start, e.g. pdf.js did not load while offline: the next change retries.
      .catch((err) => console.warn('Reading files for search stopped.', err))
      .finally(() => (this.running = null));
  }

  /** A file's name or place changed, not its content: what was read still holds. */
  keep(e: Entry) {
    const r = this.records.get(e.id);
    if (!r || r.at === e.updatedAt || r.size !== e.size) return;
    void this.save(e.id, { ...r, at: e.updatedAt });
  }

  /** A file's content changed: what was read no longer holds. */
  drop(id: EntryId) {
    this.records.delete(id);
  }

  /** Resolves when nothing is left to read. */
  async idle() {
    while (this.running) await this.running;
  }

  progress(): FileTextProgress {
    const files = this.loaded ? this.readable() : [];
    return {
      total: files.length,
      left: files.filter((e) => this.needsReading(e)).length,
      unreadable: files.filter((e) => !this.needsReading(e) && !this.get(e.id)?.text.trim()).length,
    };
  }

  stop() {
    this.stopped = true;
  }

  private readable(): Entry[] {
    return this.workspace.tree
      .liveFiles()
      .filter((e) => READABLE.has(extensionOf(e.name)) && !this.workspace.isEditable(e));
  }

  private isCurrent(r: FileRecord, e: Entry): boolean {
    return r.v === READER_VERSION && r.at === e.updatedAt && r.size === e.size;
  }

  private needsReading(e: Entry): boolean {
    const r = this.records.get(e.id);
    if (!r || !this.isCurrent(r, e)) return true;
    return r.state === 'reading' && r.tries < MAX_TRIES;
  }

  /** Forgets files that were deleted for good. */
  private prune() {
    const gone = [...this.records.keys()].filter((id) => !this.workspace.get(id));
    if (!gone.length) return;
    for (const id of gone) this.records.delete(id);
    this.workspace.store.deleteMeta(gone.map((id) => PREFIX + id)).catch(() => undefined);
  }

  private async save(id: EntryId, record: FileRecord) {
    this.records.set(id, record);
    // Only a cache: when storage is full, the text is searchable until the app closes.
    await this.workspace.store.setMeta(PREFIX + id, record).catch(() => undefined);
  }

  private async run() {
    while (!this.stopped && canWrite()) {
      const next = this.readable()
        .filter((e) => this.needsReading(e))
        .sort((a, b) => b.updatedAt - a.updatedAt)[0];
      if (!next) return;
      await this.read(next);
      await tick(10);
    }
  }

  private async read(e: Entry) {
    const read = await textReader(e.name);
    const old = this.records.get(e.id);
    const record: FileRecord = {
      v: READER_VERSION,
      at: e.updatedAt,
      size: e.size,
      state: 'reading',
      tries: (old && this.isCurrent(old, e) ? old.tries : 0) + 1,
      text: '',
    };
    await this.save(e.id, record);
    let next: FileRecord;
    try {
      if (e.size > MAX_BYTES) throw new Error('The file is too large to read for search.');
      const blob = await this.workspace.readBlob(e.id);
      if (!blob) throw new Error('The file could not be read.');
      const data = new Uint8Array(await blob.arrayBuffer());
      const text = await read(data);
      next = { ...record, ...text, state: 'done' };
    } catch (err) {
      if (err instanceof WorkerLost && record.tries < MAX_TRIES) return;
      next = { ...record, state: 'failed' };
    }
    const now = this.workspace.get(e.id);
    if (this.stopped || !now || !canWrite()) return;
    // Renamed or moved meanwhile is fine; new content is read again.
    if (now.updatedAt !== e.updatedAt && this.records.get(e.id)?.at !== now.updatedAt) return;
    await this.save(e.id, { ...next, at: now.updatedAt });
    this.onText(e.id);
  }
}
