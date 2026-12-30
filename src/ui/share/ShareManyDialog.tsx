import { useEffect, useRef, useState } from 'react';
import { useApp } from '@/app/app-store';
import { cloudAvailable, useAccount } from '@/app/cloud';
import { dialogs } from '@/app/dialog-store';
import { composeUrl, useShares } from '@/app/share';
import {
  filesToShare,
  shareWithTeam,
  stopSharingAll,
  uploadBytes,
  useTeams,
  type ShareItem,
  type Team,
} from '@/app/teams';
import { formatBytes } from '@/domain/names';
import type { EntryId } from '@/domain/types';
import { Dialog } from '../components/Dialog';
import { useLayout } from '../hooks';
import { AddTeam } from './AddTeam';
import { EmailPeople } from './EmailPeople';
import { SignIn } from './SignIn';

const MAX_AT_ONCE = 200;
const MAX_UPLOAD = 100 * 1024 * 1024;
const documents = (n: number) => `${n} ${n === 1 ? 'document' : 'documents'}`;

/** Shares several documents, or everything in a folder, with a team. */
export function ShareManyDialog({ entryIds, onClose }: { entryIds: EntryId[]; onClose(): void }) {
  const user = useAccount((s) => s.user);
  const tree = useApp((s) => s.session?.workspace.tree);
  const bindings = useShares((s) => s.bindings);
  const { phone } = useLayout();
  const [progress, setProgress] = useState<{ verb: string; done: number; of: number } | null>(null);
  const [result, setResult] = useState<{ text: string; team?: Team } | null>(null);
  const [emailed, setEmailed] = useState(false);
  const [failed, setFailed] = useState<{ item: ShareItem; reason: string }[]>([]);
  // Closing the dialog stops after the document being sent.
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const all = tree ? filesToShare(tree, entryIds) : [];
  const items = all.filter(({ entry }) => (bindings[entry.id]?.role ?? 'owner') === 'owner');
  const shared = items.filter(({ entry }) => bindings[entry.id]);
  const first = tree?.get(entryIds[0]!);
  const name = entryIds.length === 1 && first ? first.name : documents(items.length);
  const bytes = uploadBytes(items);
  // Any document that went through can vouch for the team; the email names the folder.
  const missed = new Set(failed.map((f) => f.item.entry.id));
  const vouch = shared.find(({ entry }) => !missed.has(entry.id));
  // Looked up again, because the team may have been edited since.
  const mailTo = useTeams((s) => s.teams)?.find((t) => t.id === result?.team?.id)?.members;

  const run = async (
    verb: string,
    list: ShareItem[],
    fn: (onDone: (n: number) => void, signal: AbortSignal) => ReturnType<typeof shareWithTeam>,
    done: (ok: number) => { text: string; team?: Team },
  ) => {
    abort.current = new AbortController();
    setResult(null);
    setEmailed(false);
    setFailed([]);
    setProgress({ verb, done: 0, of: list.length });
    const bad = await fn(
      (n) => setProgress({ verb, done: n, of: list.length }),
      abort.current.signal,
    );
    setProgress(null);
    setFailed(bad);
    if (bad.length < list.length) setResult(done(list.length - bad.length));
  };

  let body;
  if (!cloudAvailable || !user) {
    body = (
      <>
        <p className="mb-3 text-[14px] text-steel">
          Sign in with Google to share. Nothing is shared until you choose to.
        </p>
        <SignIn />
      </>
    );
  } else if (!items.length) {
    body = (
      <p className="text-[14px] text-steel">
        {all.length
          ? 'These documents belong to someone else, so only they can share them.'
          : 'There is nothing to share here.'}
      </p>
    );
  } else if (items.length > MAX_AT_ONCE) {
    body = (
      <p className="text-[14px] text-steel">
        This is {documents(items.length)}. You can share up to {MAX_AT_ONCE} at once, so pick a
        smaller folder.
      </p>
    );
  } else {
    body = (
      <div className="space-y-4">
        <p className="text-[14px] text-steel">
          This puts a copy of <strong className="text-ink">{documents(items.length)}</strong> online
          for the team. Documents you add later are not shared until you do this again.
          {all.length > items.length &&
            ` ${documents(all.length - items.length)} shared by other people will be left out.`}
        </p>
        <details className="text-[14px]">
          <summary className="cursor-pointer text-charcoal">See what will be shared</summary>
          <ul className="mt-2 max-h-40 overflow-y-auto text-steel">
            {items.map(({ entry, folder }) => (
              <li key={entry.id} className="truncate py-0.5">
                {folder ? `${folder}/` : ''}
                {entry.name}
              </li>
            ))}
          </ul>
        </details>
        {bytes > 0 && (
          <p className={`text-caption ${bytes > MAX_UPLOAD ? 'text-danger' : 'text-steel'}`}>
            Word, Excel, PDF and other files are shared as view-only copies: {formatBytes(bytes)} of
            your {formatBytes(MAX_UPLOAD)}, up to 10 MB each.
          </p>
        )}
        <AddTeam
          busy={!!progress}
          label="Share"
          onAdd={(team, role) =>
            void run(
              'Sharing',
              items,
              (onDone, signal) => shareWithTeam(items, team.id, role, onDone, signal),
              (ok) => ({ text: `Shared ${documents(ok)} with ${team.name}.`, team }),
            )
          }
        />
        {progress && (
          <p role="status" className="text-[14px] text-charcoal">
            {progress.verb} {progress.done} of {progress.of}… Closing this window stops it.
          </p>
        )}
        {result && (
          <div role="status" className="text-[14px] text-ink">
            {result.text}
            {emailed && ' Invite emailed.'}
            {!!mailTo?.length && vouch && !emailed && (
              <EmailPeople
                shareId={bindings[vouch.entry.id]!.id}
                to={mailTo}
                folder={name}
                viaGmail={false}
                gmailUrl={composeUrl({
                  to: mailTo,
                  subject: `${name} (shared with you)`,
                  body: `I shared "${name}" with you. Open it here:\n${location.origin}${location.pathname}#/shared\n\nSign in with the Google account this email was sent to.`,
                  from: user.email,
                  phone,
                })}
                phone={phone}
                onSent={() => setEmailed(true)}
              />
            )}
          </div>
        )}
        {failed.length > 0 && (
          <div role="alert" className="text-caption text-danger">
            {documents(failed.length)} did not go through. You can try again.
            <ul className="mt-1 max-h-32 overflow-y-auto">
              {failed.map(({ item, reason }) => (
                <li key={item.entry.id}>
                  {item.entry.name}: {reason}
                </li>
              ))}
            </ul>
          </div>
        )}
        {shared.length > 0 && (
          <button
            type="button"
            className="btn btn-secondary text-danger"
            disabled={!!progress}
            onClick={async () => {
              if (
                await dialogs.confirm({
                  title: `Stop sharing ${documents(shared.length)}?`,
                  message:
                    'The online copies are deleted and everyone loses access, not only one team. Your copies on this device stay.',
                  confirmLabel: 'Stop sharing',
                  danger: true,
                })
              )
                await run(
                  'Stopping',
                  shared,
                  (onDone, signal) => stopSharingAll(shared, onDone, signal),
                  (ok) => ({ text: `Stopped sharing ${documents(ok)}.` }),
                );
            }}
          >
            Stop sharing{' '}
            {first?.kind === 'folder' && entryIds.length === 1 && shared.length === items.length
              ? 'this folder'
              : documents(shared.length)}
          </button>
        )}
      </div>
    );
  }
  return (
    <Dialog title={`Share ${name}`} onClose={onClose} size="md">
      {body}
    </Dialog>
  );
}
