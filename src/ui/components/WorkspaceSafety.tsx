import { useState } from 'react';
import { ArrowRight, Download, HardDrive, AlertCircle } from 'lucide-react';
import { useEditor } from '@/app/editor-store';
import { exportEntry, openEntry } from '@/app/actions';
import { navigate } from '@/app/router';

/** A clear boundary between a local save and a separate backup. */
/** `only` picks which state shows: the warning (top of Home) or the calm reassurance (below the actions). */
export function WorkspaceSafety({ only }: { only?: 'unsaved' | 'safe' }) {
  const unsaved = useEditor(
    (s) => Object.values(s.buffers).filter((b) => b.text !== b.savedText).length,
  );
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
          Your workspace lives on this device.{' '}
          <span className="max-sm:hidden">No account needed.</span>{' '}
          <button
            type="button"
            className="font-medium text-primary underline-offset-2 hover:underline"
            onClick={() => navigate({ name: 'settings' })}
          >
            Storage & backups
          </button>
        </p>
        <button
          type="button"
          className="btn btn-ghost workspace-backup"
          disabled={exporting}
          onClick={() => void exportBackup()}
        >
          <Download size={16} aria-hidden /> {exporting ? 'Exporting…' : 'Export backup'}
        </button>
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
