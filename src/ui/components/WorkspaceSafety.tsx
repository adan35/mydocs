import { useState } from 'react';
import { ArrowRight, Download, HardDrive, AlertCircle } from 'lucide-react';
import { useEditor } from '@/app/editor-store';
import { exportEntry, openEntry } from '@/app/actions';
import { navigate } from '@/app/router';
import { backup, canBackUpAutomatically, useBackup } from '@/app/backup';
import { relativeTime } from '../hooks';

/** One line that never claims more than what is true: when the last backup was, and what stops the next. */
export function BackupStatus() {
  const { folder, state, error, info } = useBackup();
  if (!folder) {
    const last = Math.max(info.at ?? 0, info.exportedAt ?? 0);
    return (
      <>
        Your workspace lives on this device.{' '}
        {last ? `Last backup ${relativeTime(last)}.` : 'No backup yet.'}
      </>
    );
  }
  const last = info.at ? `Last backup ${relativeTime(info.at)}.` : 'No backup yet.';
  if (state === 'running') return <>Backing up…</>;
  if (state === 'needs-permission')
    return (
      <span className="text-warning">
        Daily backup is paused until you allow access to “{folder}”. {last}
      </span>
    );
  if (state === 'error')
    return (
      <span className="text-danger">
        Daily backup failed: {error} {last}
      </span>
    );
  const missing = info.missing ?? [];
  return (
    <>
      Daily backup is on. {last}
      {missing.length > 0 && (
        <span className="text-danger">
          {' '}
          {missing.length} file{missing.length === 1 ? '' : 's'} could not be read and{' '}
          {missing.length === 1 ? 'is' : 'are'} not in it: {missing.slice(0, 3).join(', ')}
          {missing.length > 3 ? '…' : ''}
        </span>
      )}
    </>
  );
}

/** The one thing to do about backups right now, if there is one. */
export function BackupAction() {
  const { folder, state } = useBackup();
  if (!canBackUpAutomatically()) return null;
  const [label, run] = !folder
    ? (['Set up daily backup', backup.setUp] as const)
    : state === 'needs-permission'
      ? (['Allow', backup.now] as const)
      : state === 'error'
        ? (['Try again', backup.now] as const)
        : [null];
  if (!label) return null;
  return (
    <button type="button" className="btn btn-secondary" onClick={() => void run()}>
      {label}
    </button>
  );
}

/** A clear boundary between a local save and a separate backup. */
/** `only` picks which state shows: the warning (top of Home) or the calm reassurance (below the actions). */
export function WorkspaceSafety({ only }: { only?: 'unsaved' | 'safe' }) {
  const unsaved = useEditor(
    (s) => Object.values(s.buffers).filter((b) => b.text !== b.savedText).length,
  );
  const { folder, state } = useBackup();
  const [exporting, setExporting] = useState(false);
  const exportBackup = async () => {
    setExporting(true);
    try {
      await exportEntry(null, 'zip');
    } finally {
      setExporting(false);
    }
  };
  if (only && (only === 'unsaved') !== !!unsaved) return null;
  // All saved: one quiet line, so Home leads with your work instead of housekeeping.
  if (!unsaved)
    return (
      <section aria-label="Workspace safety" className="workspace-safety-quiet mb-8">
        <HardDrive size={16} className="shrink-0" aria-hidden />
        <p className="min-w-0 flex-1">
          <BackupStatus />{' '}
          <button
            type="button"
            className="font-medium text-primary underline-offset-2 hover:underline"
            onClick={() => navigate({ name: 'settings' })}
          >
            Storage & backups
          </button>
        </p>
        <BackupAction />
        {/* With a backup folder, every backup goes there; a plain zip is still in the export menu. */}
        {folder && state !== 'needs-permission' && state !== 'error' && (
          <button
            type="button"
            className="btn btn-ghost workspace-backup"
            disabled={state === 'running'}
            onClick={() => void backup.now()}
          >
            <HardDrive size={16} aria-hidden /> Back up now
          </button>
        )}
        {!folder && (
          <button
            type="button"
            className="btn btn-ghost workspace-backup"
            disabled={exporting}
            onClick={() => void exportBackup()}
          >
            <Download size={16} aria-hidden /> {exporting ? 'Exporting…' : 'Export backup'}
          </button>
        )}
      </section>
    );
  return (
    <section aria-label="Workspace safety" className="workspace-safety mb-6">
      <span className="workspace-safety-icon" aria-hidden>
        <AlertCircle size={21} />
      </span>
      <div className="min-w-0 flex-1">
        <h2 className="text-[14px] font-semibold text-ink">Some changes still need saving</h2>
        <p className="mt-1 text-caption text-steel">
          Keep My Doc open or export your latest work as a backup.
        </p>
        <button
          type="button"
          className="tap mt-2 inline-flex items-center gap-1 text-caption font-medium text-primary hover:underline"
          onClick={() => {
            const dirty = Object.values(useEditor.getState().buffers).find(
              (b) => b.text !== b.savedText,
            );
            if (dirty) void openEntry(dirty.id);
            else navigate({ name: 'settings' });
          }}
        >
          Review unsaved changes <ArrowRight size={14} aria-hidden />
        </button>
      </div>
      <button
        type="button"
        className="btn btn-secondary workspace-backup"
        disabled={exporting}
        onClick={() => void exportBackup()}
      >
        <Download size={16} aria-hidden /> {exporting ? 'Exporting…' : 'Export backup'}
      </button>
    </section>
  );
}
