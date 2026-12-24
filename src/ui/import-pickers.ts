import { runImport } from '@/app/actions';
import { itemsFromFileList, itemsFromHandles, type ImportItem } from '@/app/importer';
import { canSaveToDisk } from '@/app/disk-links';
import { useSettings } from '@/app/settings-store';
import { toast } from '@/app/toast-store';

type PickerWindow = Window & {
  showOpenFilePicker(opts?: { multiple?: boolean }): Promise<FileSystemFileHandle[]>;
  showDirectoryPicker(opts?: { mode?: 'read' | 'readwrite' }): Promise<FileSystemDirectoryHandle>;
};

/** A picker that aborts sooner than this never showed its dialog. */
const INSTANT_ABORT_MS = 300;

/** Imports an Obsidian vault: a folder import that also shows line breaks the way Obsidian does. */
export function pickVault(targetId?: string | null) {
  pickImport('folder', targetId, () => {
    if (useSettings.getState().lineBreaks) return;
    useSettings.getState().update({ lineBreaks: true });
    toast({ message: 'Single line breaks now show as in Obsidian. Change this in Settings.' });
  });
}

/** Opens the browser's file/folder picker and imports the selection. */
export function pickImport(
  kind: 'files' | 'folder' | 'zip',
  targetId?: string | null,
  /** Runs once something was imported. */
  onDone?: () => void,
) {
  const target = targetId === undefined ? undefined : targetId;
  // Where the browser allows it, keep a handle to each picked file so edits are saved
  // back to the original file on disk.
  if (kind !== 'zip' && canSaveToDisk()) {
    const started = performance.now();
    void pickWithHandles(kind).then(
      (items) => items.length && void runImport(items, target).then((id) => id && onDone?.()),
      (err: unknown) => {
        // Cancelled pickers reject with AbortError. Some browsers (automation-controlled
        // or policy-restricted ones) abort at once without showing a dialog; nobody can
        // cancel a real dialog that fast, so fall back to the input like any other error.
        const cancelled = err instanceof DOMException && err.name === 'AbortError';
        if (!cancelled || performance.now() - started < INSTANT_ABORT_MS)
          pickWithInput(kind, target, onDone);
      },
    );
    return;
  }
  pickWithInput(kind, target, onDone);
}

function pickWithInput(
  kind: 'files' | 'folder' | 'zip',
  targetId?: string | null,
  onDone?: () => void,
) {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = kind !== 'zip';
  if (kind === 'folder') input.webkitdirectory = true;
  if (kind === 'zip') input.accept = '.zip,application/zip';
  input.style.display = 'none';
  input.addEventListener('change', () => {
    const files = input.files ? itemsFromFileList(input.files) : [];
    input.remove();
    if (files.length) void runImport(files, targetId).then((id) => id && onDone?.());
  });
  document.body.append(input);
  input.click();
}

async function pickWithHandles(kind: 'files' | 'folder'): Promise<ImportItem[]> {
  const w = window as unknown as PickerWindow;
  if (kind === 'files') return itemsFromHandles(await w.showOpenFilePicker({ multiple: true }));
  return itemsFromHandles([await w.showDirectoryPicker({ mode: 'readwrite' })]);
}
