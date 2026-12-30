import { useRef } from 'react';
import { FileText, Image, Paperclip, X } from 'lucide-react';
import { useAon } from '@/app/aon/chat';
import { attachFiles } from '@/app/aon/files';

/** Pasted files (a screenshot, a copied document) are attached instead of typed. */
export function pasteFiles(e: React.ClipboardEvent) {
  const files = [...e.clipboardData.files];
  if (!files.length) return;
  e.preventDefault();
  void attachFiles(files);
}

export function AttachButton() {
  const reading = useAon((s) => s.reading > 0);
  const names = useAon((s) => s.files.map((f) => f.name).join(', '));
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className={`icon-btn shrink-0 ${reading ? 'animate-pulse' : ''}`}
        aria-label={reading ? 'Reading the file…' : 'Attach a file'}
        title="Attach a file or picture"
        aria-disabled={reading}
        onClick={() => !reading && picker.current?.click()}
      >
        <Paperclip size={16} />
      </button>
      <span aria-live="polite" className="sr-only">
        {names && `Attached: ${names}`}
      </span>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          void attachFiles([...(e.target.files ?? [])]);
          // The same file can be picked again after it was removed.
          e.target.value = '';
        }}
      />
    </>
  );
}

/** The files that go along with the next question. */
export function FileChips() {
  const files = useAon((s) => s.files);
  if (!files.length) return null;
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Attached files">
      {files.map((f, i) => (
        <li
          key={i}
          className="flex max-w-full items-center gap-1.5 rounded-md bg-surface-soft py-1 pr-1 pl-2.5 text-caption text-steel"
        >
          {f.image ? <Image size={14} aria-hidden /> : <FileText size={14} aria-hidden />}
          <span className="min-w-0 truncate" title={f.name}>
            {f.name}
          </span>
          <button
            type="button"
            className="icon-btn"
            aria-label={`Remove ${f.name}`}
            onClick={() => useAon.setState((s) => ({ files: s.files.filter((x) => x !== f) }))}
          >
            <X size={14} />
          </button>
        </li>
      ))}
    </ul>
  );
}
