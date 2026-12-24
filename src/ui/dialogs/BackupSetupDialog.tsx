import { useEffect, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { backup, useBackup, type BackupPlace } from '@/app/backup';
import { toastError } from '@/app/toast-store';
import { Dialog } from '../components/Dialog';

const MIN_LENGTH = 8;

/** One step: where backups go and the password that locks them. Also changes either later. */
export function BackupSetupDialog({ onClose }: { onClose: () => void }) {
  const encrypted = useBackup((s) => s.encrypted);
  const isOn = useBackup((s) => s.folder !== null);
  const [place, setPlace] = useState<BackupPlace | null>(null);
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void backup.current().then(setPlace, () => {});
  }, []);

  const tooShort = password.length > 0 && password.length < MIN_LENGTH;
  const differs = again.length > 0 && password !== again;
  // An existing password stays unless a new one is typed.
  const passwordOk = password ? !tooShort && password === again : encrypted && !again;
  const error = tooShort
    ? `Use at least ${MIN_LENGTH} characters.`
    : differs
      ? 'The two passwords are not the same.'
      : null;
  const field = (id: string, label: string, value: string, set: (v: string) => void) => (
    <div>
      <label className="mb-1.5 block text-caption font-medium text-slate" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        type="password"
        autoComplete="new-password"
        className="input"
        value={value}
        aria-invalid={!!error}
        aria-describedby={error ? 'backup-password-error' : undefined}
        onChange={(e) => set(e.target.value)}
      />
    </div>
  );

  return (
    <Dialog
      title={isOn ? 'Change backup folder or password' : 'Protect your documents with a backup'}
      description="My Doc saves an encrypted copy to this folder on every day something changed."
      onClose={() => !busy && onClose()}
      footer={
        <>
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={onClose}>
            {isOn ? 'Cancel' : 'Not now'}
          </button>
          <button
            type="submit"
            form="backup-form"
            className="btn btn-primary"
            disabled={busy || !place || !passwordOk}
          >
            {isOn ? 'Save and back up' : 'Start backing up'}
          </button>
        </>
      }
    >
      <form
        id="backup-form"
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!place || !passwordOk || busy) return;
          setBusy(true);
          void backup.start(place, password || undefined).then(onClose, (err) => {
            toastError('The backup could not be set up.', err);
            setBusy(false);
          });
        }}
      >
        <div>
          <p className="mb-1.5 text-caption font-medium text-slate">Folder</p>
          <div className="flex items-center gap-3">
            <button
              type="button"
              className="btn btn-secondary shrink-0"
              onClick={() => void backup.pick().then((p) => p && setPlace(p))}
            >
              <FolderOpen size={16} aria-hidden /> {place ? 'Change folder…' : 'Choose folder…'}
            </button>
            <span className="min-w-0 truncate text-body-sm text-ink" data-testid="backup-folder">
              {place ? (typeof place === 'string' ? place : place.name) : 'No folder chosen yet'}
            </span>
          </div>
        </div>
        {field(
          'backup-password',
          encrypted ? 'New password (empty keeps the current one)' : 'Password',
          password,
          setPassword,
        )}
        {field('backup-password-again', 'Repeat the password', again, setAgain)}
        {error && (
          <p id="backup-password-error" className="text-caption text-danger" role="alert">
            {error}
          </p>
        )}
        <p className="text-caption text-steel">
          Write the password down somewhere safe. Without it nobody can open these backups, not even
          My Doc.
          {encrypted ? ' Backups you already have keep the password they were made with.' : ''}
        </p>
      </form>
    </Dialog>
  );
}
