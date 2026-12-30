import { useEffect, useRef, useState } from 'react';
import { useApp } from '@/app/app-store';
import { cloudAvailable, useAccount } from '@/app/cloud';
import { dialogs } from '@/app/dialog-store';
import { composeUrl, emailInvites, MAX_EMAILS, parseEmails, useShares } from '@/app/share';
import {
  filesToShare,
  shareAll,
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
import { InviteForm } from './InviteForm';
import { SignIn } from './SignIn';

const MAX_AT_ONCE = 200;
const MAX_UPLOAD = 100 * 1024 * 1024;

interface Result {
  text: string;
  /** Who can be emailed about it: the team, or the people just invited. */
  team?: Team;
  people?: string[];
}

const documents = (n: number) => `${n} ${n === 1 ? 'document' : 'documents'}`;

/** Shares several documents, or everything in a folder, with a team or people by email. */
export function ShareManyDialog({ entryIds, onClose }: { entryIds: EntryId[]; onClose(): void }) {
  const user = useAccount((s) => s.user);
  const tree = useApp((s) => s.session?.workspace.tree);
  const bindings = useShares((s) => s.bindings);
  const { phone } = useLayout();
  const [progress, setProgress] = useState<{ verb: string; done: number; of: number } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState('');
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
  // Any document that went through can vouch for who gets the email, which names the folder.
  // One people can edit goes first, because the email says what they may do.
  const vouchFor = (bad: typeof failed) => {
    const missed = new Set(bad.map((f) => f.item.entry.id));
    const now = useShares.getState().bindings;
    const ok = items.flatMap(({ entry }) => (missed.has(entry.id) ? [] : (now[entry.id] ?? [])));
    return (ok.find((b) => !b.file) ?? ok[0])?.id;
  };
  const vouch = vouchFor(failed);
  // Looked up again, because the team may have been edited since.
  const team = useTeams((s) => s.teams)?.find((t) => t.id === result?.team?.id);
  const mailTo = result?.people ?? team?.members;

  const run = async (
    verb: string,
    list: ShareItem[],
    fn: (onDone: (n: number) => void, signal: AbortSignal) => ReturnType<typeof shareAll>,
    done: (ok: number) => Result,
  ) => {
    const { signal } = (abort.current = new AbortController());
    setResult(null);
    setEmailError('');
    setEmailed(false);
    setFailed([]);
    setProgress({ verb, done: 0, of: list.length });
    const bad = await fn((n) => setProgress({ verb, done: n, of: list.length }), signal);
    setProgress(null);
    setFailed(bad);
    if (signal.aborted || bad.length === list.length) return null;
    setResult(done(list.length - bad.length));
    return bad;
  };

  const invite = async (role: 'view' | 'edit') => {
    const { emails, bad } = parseEmails(email);
    const people = emails.filter((e) => e !== user?.email.toLowerCase());
    if (bad.length) return setEmailError(`Not an email address: ${bad.join(', ')}.`);
    if (!people.length) return setEmailError('Add someone other than yourself.');
    if (people.length > MAX_EMAILS)
      return setEmailError(`Invite up to ${MAX_EMAILS} people at once, or make a team.`);
    const missed = await run(
      'Sharing',
      items,
      (onDone, signal) => shareAll(items, { emails: people }, role, onDone, signal),
      (ok) => ({ text: `Shared ${documents(ok)} with ${people.join(', ')}.`, people }),
    );
    if (!missed) return;
    // After a partial failure the addresses stay, to try again.
    if (!missed.length) setEmail('');
    try {
      await emailInvites(vouchFor(missed)!, people, name);
      setEmailed(true);
    } catch (e) {
      const reason = e instanceof Error ? e.message : '';
      setEmailError(`They were added, but got no email. ${reason}`);
    }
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
          for the people you choose. Documents you add later are not shared until you do this again.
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
        <section>
          <h3 className="section-label mb-1.5">Invite people</h3>
          <InviteForm
            busy={!!progress}
            email={email}
            onEmail={setEmail}
            onInvite={(role) => void invite(role)}
          />
          <p className="mt-1 text-caption text-steel">
            Add one person or paste a list. Each gets one email and signs in with that Google
            account.
          </p>
          {emailError && (
            <p role="alert" className="mt-1 text-caption text-danger">
              {emailError}
            </p>
          )}
        </section>
        <section>
          <h3 className="section-label mb-1.5">Share with a team</h3>
          <AddTeam
            busy={!!progress}
            label="Share"
            onAdd={(team, role) =>
              void run(
                'Sharing',
                items,
                (onDone, signal) => shareAll(items, { team: team.id }, role, onDone, signal),
                (ok) => ({ text: `Shared ${documents(ok)} with ${team.name}.`, team }),
              )
            }
          />
        </section>
        {progress && (
          <p role="status" className="text-[14px] text-charcoal">
            {progress.verb} {progress.done} of {progress.of}… Closing this window stops it.
          </p>
        )}
        {result && (
          <div role="status" className="text-[14px] text-ink">
            {result.text}
            {emailed && ' Invite emailed.'}
            {!!mailTo?.length && vouch && !emailed && (!result.people || emailError) && (
              <EmailPeople
                shareId={vouch}
                to={mailTo}
                folder={name}
                viaGmail={!!result.people}
                gmailUrl={composeUrl({
                  to: mailTo,
                  name,
                  url: `${location.origin}${location.pathname}#/shared`,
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
                    'The online copies are deleted and everyone loses access. Your copies on this device stay.',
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
