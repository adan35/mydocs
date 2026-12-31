import { useCallback, useEffect, useState } from 'react';
import { Copy, Link2, Share2, X } from 'lucide-react';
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
  type Binding,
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
import { InviteForm } from './InviteForm';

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
  const [loaded, setInfo] = useState<ShareInfo | null>(null);
  /** This window put the document online, so it already has the details. */
  const [started, setStarted] = useState(false);
  /** Link access chosen before the document is online. */
  const [draftLink, setDraftLink] = useState<LinkRole>('off');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [email, setEmail] = useState('');
  /** People added since the dialog opened: the ones who still need the email. */
  const [added, setAdded] = useState<string[]>([]);
  const [emailed, setEmailed] = useState<string[]>([]);
  /** MyDocs could not send the email, so the person sends it from Gmail. */
  const [mailFailed, setMailFailed] = useState(false);
  const { phone } = useLayout();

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
    if (started) return;
    let live = true;
    void run(() => fetchInfo(binding)).then((i) => live && i && setInfo(i));
    return () => {
      live = false;
    };
  }, [binding, user, run, started]);

  // Nothing goes online by opening this window: until the first invite, team or link it is a draft.
  const info: ShareInfo | null =
    loaded ??
    (user && (!binding || started)
      ? { name, owner: user, role: 'owner', linkRole: draftLink, file, files: {} }
      : null);

  /** Does something with the online copy, making it first if needed. If that fails, it is removed. */
  const online = async <T,>(fn: (b: Binding, i: ShareInfo) => Promise<T>): Promise<T> => {
    if (binding && info) return fn(binding, info);
    setStarted(true);
    const b = await startSharing(entryId);
    try {
      const i =
        draftLink === 'off'
          ? await fetchInfo(b)
          : await updateSharing(b.id, { linkRole: draftLink });
      setInfo(i);
      return await fn(b, i);
    } catch (e) {
      await stopSharing(entryId).catch(() => {});
      // If the copy could not be removed, the window loads and shows it.
      setStarted(false);
      throw e;
    }
  };

  // Without link access the link carries no secret: it opens only for people already invited.
  const linkOf = (b: Binding, i: ShareInfo) =>
    shareUrl(b.id, i.linkRole === 'off' ? undefined : i.linkKey);
  const getLink = () => online(async (b, i) => linkOf(b, i));

  const copy = () =>
    run(async () => {
      const link = getLink();
      try {
        // Given as a promise, because Safari refuses to copy once the click is a moment ago.
        await navigator.clipboard.write([
          new ClipboardItem({
            'text/plain': link.then((l) => new Blob([l], { type: 'text/plain' })),
          }),
        ]);
        toast({
          message:
            info?.linkRole === 'off'
              ? 'Link copied. It opens only for people you invite.'
              : 'Link copied.',
          tone: 'success',
        });
      } catch {
        await link;
        toastError('Could not copy. Select the link and copy it by hand.');
      }
    });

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
    const link = binding && loaded && linkOf(binding, loaded);
    const whatsApp = (url: string) =>
      `https://wa.me/?text=${encodeURIComponent(`${name}: ${url}`)}`;
    const sentAt = info.files.file?.at;
    const set = (patch: Parameters<typeof updateSharing>[1]) =>
      void run(() => online((b) => updateSharing(b.id, patch))).then((i) => i && setInfo(i));
    const sent = (to: string[]) => setEmailed((a) => [...a, ...to]);
    const invite = (role: 'view' | 'edit') =>
      run(async () => {
        setMailFailed(false);
        const { emails: all, bad } = parseEmails(email);
        const emails = all.filter((a) => a !== user.email.toLowerCase());
        if (!all.length && bad.length)
          throw new Error(`Not invited: ${bad.join(', ')}. Not an email address`);
        if (!emails.length) throw new Error('You already have this document.');
        const failed = [...bad];
        let reason = bad.length ? 'Not an email address' : '';
        const notInvited = () => `Not invited: ${failed.join(', ')}. ${reason}`;
        const invited: string[] = [];
        const { id, canEmail } = await online(async (b, start) => {
          let now = start;
          for (const addr of emails) {
            try {
              now = await updateSharing(b.id, { addMember: { email: addr, role } });
              setInfo(now);
              setAdded((a) => [...new Set([...a, addr])]);
              // Someone who was already invited is not emailed again by a change of role.
              if (!start.members?.[addr]) invited.push(addr);
            } catch (e) {
              failed.push(addr);
              reason = e instanceof Error ? e.message : 'Something went wrong.';
            }
          }
          // With nobody added, a document that was not shared before goes offline again.
          if (failed.length === emails.length + bad.length) throw new Error(notInvited());
          return { id: b.id, canEmail: now.canEmail };
        });
        setEmail(failed.join(', '));
        let mailError = '';
        if (canEmail && invited.length && invited.length <= MAX_EMAILS) {
          try {
            await emailInvites(id, invited);
            sent(invited);
          } catch (e) {
            setMailFailed(true);
            mailError = `They were added, but got no email. ${e instanceof Error ? e.message : ''}`;
          }
        }
        if (failed.length) throw new Error(`${notInvited()} ${mailError}`.trim());
        if (mailError) throw new Error(mailError);
      });
    const teams = info.teams ?? [];
    const members = [
      ...new Set([...Object.keys(info.members ?? {}), ...teams.flatMap((t) => t.members)]),
    ];
    const fresh = added.filter((a) => members.includes(a) && !emailed.includes(a));
    const justSent = emailed.filter((a) => members.includes(a));
    const recipients = fresh.length ? fresh : justSent.length ? [] : members;
    body = (
      <div className="space-y-5">
        {!binding && (
          <p className="text-[14px] text-steel">
            <strong className="text-ink">{name}</strong> goes online when you invite someone, add a
            team, or copy or send the link.
            {file &&
              ' People can open and download it (up to 10 MB). To edit together, share a document or a CSV sheet.'}
          </p>
        )}
        <section>
          <h3 className="section-label mb-1.5">Invite people</h3>
          <InviteForm
            file={info.file}
            busy={busy}
            email={email}
            onEmail={setEmail}
            onInvite={(role) => void invite(role)}
          />
          <p className="mt-1 text-caption text-steel">
            Add one person or paste a list.{info.canEmail && ' MyDocs emails each of them.'} Each
            signs in with that Google account. For a Google Group address, turn on link access below
            and send the link instead.
          </p>
          {justSent.length > 0 && (
            <p role="status" className="mt-2 text-[14px] text-ink">
              Invite emailed to {justSent.join(', ')}.
            </p>
          )}
          {binding && recipients.length > 0 && (
            <EmailPeople
              key={recipients.join()}
              shareId={binding.id}
              to={recipients}
              viaGmail={!info.canEmail || mailFailed}
              gmailUrl={composeUrl({
                to: recipients,
                name,
                // Invited people need no secret, so a forwarded email opens nothing by itself.
                url: shareUrl(binding.id),
                from: user.email,
                phone,
              })}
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

        <section>
          <h3 className="section-label mb-1.5">Share with a team</h3>
          <AddTeam
            file={info.file}
            busy={busy}
            onAdd={(team, role) =>
              void run(() =>
                online((b) => updateSharing(b.id, { addTeam: { id: team.id, role } })),
              ).then((i) => {
                if (!i) return;
                setInfo(i);
                setAdded((a) => [...new Set([...a, ...team.members])]);
              })
            }
            // Its people may have changed, and this list shows them.
            onManaged={() =>
              binding && void run(() => fetchInfo(binding)).then((i) => i && setInfo(i))
            }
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
          <label htmlFor="link-role" className="section-label mb-1.5 block">
            Link access
          </label>
          <select
            id="link-role"
            className="input w-full"
            value={info.linkRole}
            disabled={busy}
            onChange={(e) => {
              const linkRole = e.target.value as LinkRole;
              if (binding) set({ linkRole });
              else setDraftLink(linkRole);
            }}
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
            {link && (
              <input
                readOnly
                aria-label="Share link"
                className="input min-w-0 flex-1"
                value={link}
                onFocus={(e) => e.currentTarget.select()}
              />
            )}
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => void copy()}
            >
              <Copy size={16} aria-hidden /> Copy link
            </button>
          </div>
          {!open && (
            <p className="mt-1 text-caption text-steel">
              The link opens only for people you invited. To let anyone open it, change link access
              above.
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            {'share' in navigator && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const url = await getLink();
                    await navigator.share({ title: name, url }).catch((e: Error) => {
                      // Making the link took longer than the browser lets a click count.
                      if (e.name === 'NotAllowedError')
                        throw new Error('The link is ready. Press Share… again.');
                    });
                  })
                }
              >
                <Share2 size={16} aria-hidden /> Share…
              </button>
            )}
            <a
              className="btn btn-secondary"
              href={whatsApp(link ?? '')}
              onClick={(e) => {
                if (link) return;
                e.preventDefault();
                if (busy) return;
                // Opened during the click, or the browser blocks it as a pop-up.
                const tab = window.open('', '_blank');
                if (tab) tab.opener = null;
                void run(async () => {
                  const url = await getLink();
                  if (!tab) throw new Error('The link is ready. Press WhatsApp again.');
                  return url;
                }).then((url) => {
                  if (!tab) return;
                  if (url) tab.location.href = whatsApp(url);
                  else tab.close();
                });
              }}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Link2 size={16} aria-hidden /> WhatsApp
            </a>
            {binding && open && (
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

        {info.file && sentAt && (
          <p className="text-caption text-steel">
            People get the version from {new Date(sentAt).toLocaleString()}. Changes you make here
            are not sent until you update it.
          </p>
        )}
        {binding && (
          <div>
            <button
              type="button"
              className="btn btn-secondary mr-2"
              disabled={busy}
              onClick={() =>
                info.file
                  ? void run(async () => {
                      await sendLatest(entryId);
                      if (binding) setInfo(await fetchInfo(binding));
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
        )}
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
