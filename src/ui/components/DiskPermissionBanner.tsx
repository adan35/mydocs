import { useState } from 'react';
import { File, Folder, HardDrive, X } from 'lucide-react';
import { accessPlan, allowAllDiskAccess, allowViaFolder } from '@/app/disk-access';
import { useDiskLinks } from '@/app/disk-links';
import { canWatchFolders, useFolderLinks } from '@/app/folder-sync';
import { Dialog } from './Dialog';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** After a restart: a banner with an "Allow all" button, and a dialog that says what it will ask. */
export function DiskPermissionBanner() {
  const files = useDiskLinks(
    (s) => Object.values(s.links).filter((l) => l.state === 'needs-permission').length,
  );
  const folders = useFolderLinks(
    (s) => Object.values(s.links).filter((l) => l.state === 'needs-permission').length,
  );
  const count = files + folders;
  const [hidden, setHidden] = useState(false);
  const [open, setOpen] = useState(false);
  if (open && count === 0) setOpen(false);
  // One click and the work carries on in the background. The banner comes back while
  // anything still needs access, so there is always a way to ask again.
  const run = (allow: () => Promise<void>) => async () => {
    setOpen(false);
    setHidden(true);
    await allow();
    if (accessPlan().items) setHidden(false);
  };
  const allowAll = run(allowAllDiskAccess);
  return (
    <>
      {count >= 2 && !hidden && (
        <div
          role="region"
          aria-label="Disk access"
          className="popover animate-in fixed top-[calc(12px+env(safe-area-inset-top))] left-1/2 z-[70] flex w-[calc(100%-24px)] max-w-[480px] -translate-x-1/2 items-center gap-3 bg-canvas py-2.5 pr-2 pl-3.5 text-[14px] text-ink"
        >
          <HardDrive size={16} className="shrink-0 text-primary" aria-hidden />
          <p className="min-w-0 flex-1 leading-snug">
            {folders ? `${count} linked files and folders` : `${count} linked files`} need
            permission to sync with your computer.
          </p>
          <button type="button" className="btn btn-primary" onClick={() => void allowAll()}>
            Allow all
          </button>
          <button type="button" className="btn" onClick={() => setOpen(true)}>
            Details
          </button>
          <button
            type="button"
            aria-label="Dismiss"
            className="tap flex size-7 shrink-0 items-center justify-center rounded-md opacity-60 hover:opacity-100"
            onClick={() => setHidden(true)}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {open && (
        <AccessDialog
          onClose={() => setOpen(false)}
          onAllow={() => void allowAll()}
          onPickFolder={() => void run(allowViaFolder)()}
        />
      )}
    </>
  );
}

function AccessDialog({
  onClose,
  onAllow,
  onPickFolder,
}: {
  onClose: () => void;
  onAllow: () => void;
  onPickFolder: () => void;
}) {
  // Re-read on every change: each restored item takes itself off the list.
  useDiskLinks((s) => s.links);
  useFolderLinks((s) => s.links);
  const { folders, files, items } = accessPlan();
  const listed = [
    ...folders.map((f) => ({ ...f, folder: true })),
    ...files.map((f) => ({ ...f, folder: false })),
  ];
  const shown = listed.slice(0, 8);
  return (
    <Dialog
      title="Allow access to your files"
      size="md"
      onClose={onClose}
      description={
        <>
          Your browser forgets file access when it closes.{' '}
          <strong>{plural(items, 'linked item')}</strong> need it again. Allow all asks the browser;
          in recent Chrome one answer usually covers every linked file.
        </>
      }
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Not now
          </button>
          {canWatchFolders() && (
            <button type="button" className="btn" onClick={onPickFolder}>
              Choose folder
            </button>
          )}
          <button type="button" className="btn btn-primary" onClick={onAllow}>
            Allow all
          </button>
        </>
      }
    >
      <ul className="max-h-[300px] space-y-1 overflow-auto text-[14px]" data-testid="access-list">
        {shown.map((f) => (
          <li key={f.id} className="flex items-center gap-2">
            {f.folder ? (
              <Folder size={14} className="shrink-0 opacity-60" aria-hidden />
            ) : (
              <File size={14} className="shrink-0 opacity-60" aria-hidden />
            )}
            <span className="min-w-0 truncate">{f.name}</span>
            {f.folder && <span className="shrink-0 text-ink/50">and the files inside</span>}
          </li>
        ))}
        {listed.length > shown.length && (
          <li className="text-ink/60">and {listed.length - shown.length} more</li>
        )}
      </ul>
      <p className="mt-3 text-[13px] text-ink/60">
        In Chrome, choose “Allow on every visit” to stop being asked after each restart. If the
        browser asks file by file instead, Choose folder lets you allow the folder that contains
        them once. Your edits are always kept in My Doc, whatever you choose.
      </p>
    </Dialog>
  );
}
