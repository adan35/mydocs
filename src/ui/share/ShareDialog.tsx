import { useCallback, useEffect, useState } from 'react';
import { Copy, Link2, Mail, Share2, X } from 'lucide-react';
import { cloudAvailable, useAccount } from '@/app/cloud';
import { useApp, ws } from '@/app/app-store';
import { dialogs } from '@/app/dialog-store';
import {
  composeUrl,
  emailInvites,
  fetchInfo,
  getLatest,
  leaveShare,
  MAX_EMAILS,
  parseEmails,
  sendLatest,
  shareUrl,
  startSharing,
  stopSharing,
  updateSharing,
  useShares,
  type LinkRole,
  type ShareInfo,
} from '@/app/share';
import { toast, toastError } from '@/app/toast-store';
import type { EntryId } from '@/domain/types';
import { isNativeApp } from '@/platform';
import { Dialog } from '../components/Dialog';
import { useLayout } from '../hooks';
import { SignIn } from './SignIn';
import { AddTeam } from './AddTeam';
import { EmailPeople } from './EmailPeople';

const LINK_OPTIONS: [LinkRole, string][] = [
  ['off', 'Only people I invite'],
  ['view', 'Anyone with the link can view'],
  ['edit', 'Anyone with the link can edit'],
];

export function ShareDialog({ entryId, onClose }: { entryId: EntryId; onClose(): void }) {
  const user = useAccount((s) => s.user);
  const binding = useShares((s) => s.bindings[entryId]);
  const name = useApp((s) => s.session?.workspace.get(entryId)?.name ?? '');
  /** Word, Excel, PDF…: people get a copy instead of editing together. */
  const file = useApp((s) => {
    const e = s.session?.workspace.get(entryId);
    return !!e && !ws().isEditable(e);
  });
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  /** People added since the dialog opened: the ones who still need the email. */
  const [added, setAdded] = useState<string[]>([]);
  const [emailed, setEmailed] = useState<string[]>([]);
  /** MyDocs could not send the email, so the person sends it from Gmail. */
  const [mailFailed, setMailFailed] = useState(false);
  const { phone } = useLayout();
  const [memberRole, setMemberRole] = useState<'view' | 'edit'>('edit');

  const run = useCallback(async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError('');
    try {
      return await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!binding || !user) return setInfo(null);
    let live = true;
    void run(() => fetchInfo(binding)).then((i) => live && i && setInfo(i));
    return () => {
      live = false;
    };
  }, [binding, user, run]);

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast({ message: 'Link copied.', tone: 'success' });
    } catch {
      toastError('Could not copy. Select the link and copy it by hand.');
    }
  };

  let body;
  if (!cloudAvailable) {
    body = (
      <p className="text-[14px] text-steel">
        {isNativeApp
          ? 'Open My Doc in your browser to share documents. Sharing needs Google sign-in, which works on the web version.'
          : 'Sharing is not set up on this site yet.'}
      </p>
    );
  } else if (!user) {
    body = (
      <>
        <p className="mb-3 text-[14px] text-steel">
          Sign in with Google to share this document and edit it together. Nothing is shared until
          you choose to.
        </p>
        <SignIn />
      </>
    );
  } else if (!binding) {
    body = (
      <>
        <p className="mb-3 text-[14px] text-steel">
          Sharing puts a {file ? '' : 'live '}copy of <strong className="text-ink">{name}</strong>{' '}
          online so you can send a link or invite people by email. Your copy here stays yours; it
          keeps saving on this device.
          {file &&
            ' People can open and download it (up to 10 MB). To edit together, share a document or a CSV sheet.'}
        </p>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => void run(() => startSharing(entryId))}
        >
          Share this document
        </button>
      </>
    );
  } else if (!info) {
    body = <p className="text-[14px] text-steel">{error ? '' : 'Loading…'}</p>;
  } else if (info.role !== 'owner') {
    body = (
      <>
        <p className="text-[14px] text-charcoal">
          Shared by <strong>{info.owner.name}</strong>. You can{' '}
          <strong>{info.role === 'edit' ? 'edit' : 'view'}</strong> this document.
        </p>
        <button
          type="button"
          className="btn btn-secondary mt-4 mr-2"
          disabled={busy}
          onClick={() =>
            info.file
              ? void run(async () => {
                  await getLatest(entryId);
                  onClose();
                })
              : void dialogs.shareHistory(entryId)
          }
        >
          {info.file ? 'Get the latest version' : 'Who changed what'}
        </button>
        <button
          type="button"
          className="btn btn-secondary mt-4"
          onClick={() => {
            leaveShare(entryId);
            toast({ message: 'This copy is now just yours.' });
            onClose();
          }}
        >
          {info.file ? 'Keep as my own copy' : 'Stop syncing this copy'}
        </button>
      </>
    );
  } else {
    const open = info.linkRole !== 'off';
    // Without link access the link carries no secret: it opens only for people already invited.
    const link = shareUrl(binding.id, open ? info.linkKey : undefined);
    const message = `${name}: ${link}`;
    const sentAt = info.files.file?.at;
    const set = (patch: Parameters<typeof updateSharing>[1]) =>
      void run(() => updateSharing(binding.id, patch)).then((i) => i && setInfo(i));
    const sent = (to: string[]) => setEmailed((a) => [...a, ...to]);
    const invite = () =>
      run(async () => {
        setMailFailed(false);
        const { emails, bad } = parseEmails(email);
        const failed = [...bad];
        let reason = bad.length ? 'Not an email address' : '';
        const invited: string[] = [];
        for (const addr of emails) {
          try {
            const i = await updateSharing(binding.id, {
              addMember: { email: addr, role: info.file ? 'view' : memberRole },
            });
            setInfo(i);
            // The owner's own address is ignored by the server.
            if (!i.members?.[addr]) continue;
            setAdded((a) => [...new Set([...a, addr])]);
            // Someone who was already invited is not emailed again by a change of role.
            if (!info.members?.[addr]) invited.push(addr);
          } catch (e) {
            failed.push(addr);
            reason = e instanceof Error ? e.message : 'Something went wrong.';
          }
        }
        setEmail(failed.join(', '));
        let mailError = '';
        if (info.canEmail && invited.length && invited.length <= MAX_EMAILS) {
          try {
            await emailInvites(binding.id, invited);
            sent(invited);
          } catch (e) {
            setMailFailed(true);
            mailError = `They were added, but got no email. ${e instanceof Error ? e.message : ''}`;
          }
        }
        if (failed.length)
          throw new Error(`Not invited: ${failed.join(', ')}. ${reason} ${mailError}`.trim());
        if (mailError) throw new Error(mailError);
      });
    const teams = info.teams ?? [];
    const members = [
      ...new Set([...Object.keys(info.members ?? {}), ...teams.flatMap((t) => t.members)]),
    ];
    const fresh = added.filter((a) => members.includes(a) && !emailed.includes(a));
    const justSent = emailed.filter((a) => members.includes(a));
    const recipients = fresh.length ? fresh : justSent.length ? [] : members;
    const mail = (to: string[], url: string, note = '') =>
      composeUrl({
        to,
        subject: `${name} (shared with you)`,
        body: `I shared "${name}" with you. Open it here:\n${url}\n${note}`,
        from: user.email,
        phone,
      });
    body = (
      <div className="space-y-5">
        <section>
          <label htmlFor="link-role" className="section-label mb-1.5 block">
            Link access
          </label>
          <select
            id="link-role"
            className="input w-full"
            value={info.linkRole}
            disabled={busy}
            onChange={(e) => set({ linkRole: e.target.value as LinkRole })}
          >
            {LINK_OPTIONS.filter(([v]) => !info.file || v !== 'edit').map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          {info.linkRole === 'edit' && (
            <p className="mt-1 text-caption text-steel">
              People need to sign in with Google to edit; without signing in they can only read.
            </p>
          )}
          <div className="mt-2 flex gap-2">
            <input
              readOnly
              aria-label="Share link"
              className="input min-w-0 flex-1"
              value={link}
              onFocus={(e) => e.currentTarget.select()}
            />
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() => void copy(link)}
            >
              <Copy size={16} aria-hidden /> Copy link
            </button>
          </div>
          {!open && (
            <p className="mt-1 text-caption text-steel">
              This link opens only for people you invite below. To let anyone open it, change link
              access above.
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            {'share' in navigator && (
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => void navigator.share({ title: name, url: link }).catch(() => {})}
              >
                <Share2 size={16} aria-hidden /> Share…
              </button>
            )}
            <a
              className="btn btn-secondary"
              href={`https://wa.me/?text=${encodeURIComponent(message)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Link2 size={16} aria-hidden /> WhatsApp
            </a>
            {!phone && (
              <a
                className="btn btn-secondary"
                href={mail([], link)}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Mail size={16} aria-hidden /> Gmail
              </a>
            )}
            <a
              className="btn btn-secondary"
              href={`mailto:?subject=${encodeURIComponent(name)}&body=${encodeURIComponent(link)}`}
            >
              <Mail size={16} aria-hidden /> Email
            </a>
            {open && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy}
                title="Stops every link already sent from working"
                onClick={async () => {
                  if (
                    await dialogs.confirm({
                      title: 'Make a new link?',
                      message: 'Links you already sent will stop working.',
                      confirmLabel: 'Make new link',
                    })
                  )
                    set({ rotateKey: true });
                }}
              >
                New link
              </button>
            )}
          </div>
        </section>

        <section>
          <h3 className="section-label mb-1.5">Share with a team</h3>
          <AddTeam
            file={info.file}
            busy={busy}
            onAdd={(team, role) =>
              void run(() => updateSharing(binding.id, { addTeam: { id: team.id, role } })).then(
                (i) => {
                  if (!i) return;
                  setInfo(i);
                  setAdded((a) => [...new Set([...a, ...team.members])]);
                },
              )
            }
            // Its people may have changed, and this list shows them.
            onManaged={() => void run(() => fetchInfo(binding)).then((i) => i && setInfo(i))}
          />
          {teams.length > 0 && (
            <ul className="mt-2 divide-y divide-hairline-soft">
              {teams.map((t) => (
                <li key={t.id} className="flex items-center gap-2 py-1.5 text-[14px]">
                  <span className="min-w-0 flex-1 truncate">
                    {t.name}{' '}
                    <span className="text-steel">
                      · {t.members.length} {t.members.length === 1 ? 'person' : 'people'}
                    </span>
                  </span>
                  {!info.file && (
                    <select
                      className="input h-8 w-auto"
                      aria-label={`Role for ${t.name}`}
                      value={t.role}
                      disabled={busy}
                      onChange={(e) =>
                        set({ addTeam: { id: t.id, role: e.target.value as 'view' | 'edit' } })
                      }
                    >
                      <option value="edit">Can edit</option>
                      <option value="view">Can view</option>
                    </select>
                  )}
                  <button
                    type="button"
                    className="icon-btn"
                    aria-label={`Remove ${t.name}`}
                    disabled={busy}
                    onClick={() => set({ removeTeam: t.id })}
                  >
                    <X size={16} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h3 className="section-label mb-1.5">Invite people</h3>
          <form
            className="flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (email.trim()) void invite();
            }}
          >
            <input
              className="input w-auto min-w-0 flex-1"
              type="text"
              inputMode="email"
              autoCapitalize="none"
              spellCheck={false}
              aria-label="Email addresses"
              placeholder="ann@gmail.com, bob@gmail.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
            {!info.file && (
              <select
                className="input w-auto"
                aria-label="Role"
                value={memberRole}
                onChange={(e) => setMemberRole(e.target.value as 'view' | 'edit')}
              >
                <option value="edit">Can edit</option>
                <option value="view">Can view</option>
              </select>
            )}
            <button type="submit" className="btn btn-secondary" disabled={busy}>
              Invite
            </button>
          </form>
          <p className="mt-1 text-caption text-steel">
            Add one person or paste a list.{info.canEmail && ' MyDocs emails each of them.'} Each
            signs in with that Google account. For a Google Group address, turn on link access above
            and send the link instead.
          </p>
          {justSent.length > 0 && (
            <p role="status" className="mt-2 text-[14px] text-ink">
              Invite emailed to {justSent.join(', ')}.
            </p>
          )}
          {recipients.length > 0 && (
            <EmailPeople
              key={recipients.join()}
              shareId={binding.id}
              to={recipients}
              viaGmail={!info.canEmail || mailFailed}
              gmailUrl={mail(
                recipients,
                // Invited people need no secret, so a forwarded email opens nothing by itself.
                shareUrl(binding.id),
                '\nSign in with the Google account this email was sent to.',
              )}
              phone={phone}
              onSent={() => sent(recipients)}
            />
          )}
          <ul className="mt-2 divide-y divide-hairline-soft">
            {Object.entries(info.members ?? {}).map(([addr, role]) => (
              <li key={addr} className="flex items-center gap-2 py-1.5 text-[14px]">
                <span className="min-w-0 flex-1 truncate">{addr}</span>
                {!info.file && (
                  <select
                    className="input h-8 w-auto"
                    aria-label={`Role for ${addr}`}
                    value={role}
                    disabled={busy}
                    onChange={(e) =>
                      set({ addMember: { email: addr, role: e.target.value as 'view' | 'edit' } })
                    }
                  >
                    <option value="edit">Can edit</option>
                    <option value="view">Can view</option>
                  </select>
                )}
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Remove ${addr}`}
                  disabled={busy}
                  onClick={() => set({ removeMember: addr })}
                >
                  <X size={16} />
                </button>
              </li>
            ))}
          </ul>
        </section>

        {info.file && sentAt && (
          <p className="text-caption text-steel">
            People get the version from {new Date(sentAt).toLocaleString()}. Changes you make here
            are not sent until you update it.
          </p>
        )}
        <button
          type="button"
          className="btn btn-secondary mr-2"
          disabled={busy}
          onClick={() =>
            info.file
              ? void run(async () => {
                  await sendLatest(entryId);
                  setInfo(await fetchInfo(binding));
                  toast({ message: 'The shared copy is up to date.', tone: 'success' });
                })
              : void dialogs.shareHistory(entryId)
          }
        >
          {info.file ? 'Update the shared copy' : 'Who changed what'}
        </button>
        <button
          type="button"
          className="btn btn-secondary text-danger"
          disabled={busy}
          onClick={async () => {
            if (
              await dialogs.confirm({
                title: 'Stop sharing?',
                message:
                  'The online copy is deleted and everyone loses access. Your copy on this device stays.',
                confirmLabel: 'Stop sharing',
                danger: true,
              })
            ) {
              await run(() => stopSharing(entryId));
              onClose();
            }
          }}
        >
          Stop sharing
        </button>
      </div>
    );
  }

  return (
    <Dialog title="Share" onClose={onClose} size="md">
      {body}
      {error && (
        <p role="alert" className="mt-3 text-caption text-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}
