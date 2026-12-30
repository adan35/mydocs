import { useState } from 'react';
import { Mail } from 'lucide-react';
import { emailInvites, MAX_EMAILS } from '@/app/share';
import { toast } from '@/app/toast-store';

/** Sends the invite email from MyDocs, or opens a filled-in one in Gmail when it can't. */
export function EmailPeople({
  shareId,
  to,
  folder,
  viaGmail,
  gmailUrl,
  phone,
  onSent,
}: {
  shareId: string;
  to: string[];
  folder?: string;
  viaGmail: boolean;
  gmailUrl: string;
  phone: boolean;
  onSent(): void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const who = to.length === 1 ? to[0] : `${to.length} people`;
  const send = async () => {
    setBusy(true);
    try {
      await emailInvites(shareId, to, folder);
      toast({ message: `Invite emailed to ${who}.`, tone: 'success' });
      onSent();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The email could not be sent.');
    } finally {
      setBusy(false);
    }
  };
  if (!viaGmail && !error && to.length <= MAX_EMAILS)
    return (
      <button
        type="button"
        className="btn btn-primary mt-3 flex w-fit max-w-full"
        disabled={busy}
        onClick={() => void send()}
      >
        <Mail size={16} aria-hidden />
        <span className="truncate">{busy ? 'Sending…' : `Email ${who}`}</span>
      </button>
    );
  return (
    <>
      {error && (
        <p role="alert" className="mt-3 text-caption text-danger">
          {error} You can send it yourself:
        </p>
      )}
      <a
        className="btn btn-primary mt-3 flex w-fit max-w-full"
        href={gmailUrl}
        target="_blank"
        rel="noopener noreferrer"
      >
        <Mail size={16} aria-hidden />
        <span className="truncate">
          Email {who}
          {phone ? '' : ' in Gmail'}
        </span>
      </a>
    </>
  );
}
