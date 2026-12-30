import type { Env } from './env';

export const MAIL_PER_REQUEST = 20;
/** Mail a day one person can send, and one address can get. Resend's free plan stops at 100 in all. */
export const MAIL_SENT_PER_DAY = 20;
export const MAIL_GOT_PER_DAY = 5;

export interface Invitation {
  fromName: string;
  fromEmail: string;
  /** The document's name, or the folder's when `many`. */
  name: string;
  many: boolean;
  role: 'view' | 'edit';
  file: boolean;
  /** The app's address, without a slash at the end. */
  app: string;
  link: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** One short line, whatever someone typed as their name or a document's. */
const line = (s: string, max: number) => {
  const chars = [...s.replace(/\p{C}/gu, ' ').replace(/\s+/g, ' ').trim()];
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : chars.join('');
};

/** One mailbox has many spellings (a.b+1@gmail.com), and all of them share its daily limit. */
export function mailbox(email: string) {
  const [user = '', host = ''] = email.split('@');
  const name = user.split('+')[0]!;
  return /^(gmail|googlemail)\.com$/.test(host)
    ? `${name.replace(/\./g, '')}@gmail.com`
    : `${name}@${host}`;
}

/** Keeps mail apps from turning a name like "evil.com" into a link inside a MyDocs email. */
const unlink = (s: string) => s.replace(/[.:@/](?=\S)/g, '$&\u200B');

export function inviteEmail(i: Invitation) {
  const who = line(i.fromName, 60) || i.fromEmail;
  const full = line(i.name, 100) || 'Untitled';
  const ext = i.many ? null : /\.([a-z0-9]{1,5})$/i.exec(full);
  const md = /^(md|markdown)$/i.test(ext?.[1] ?? '');
  const name = md ? full.slice(0, ext!.index) || full : full;
  const badge = i.many ? 'DOCS' : ext && !md ? ext[1]!.toUpperCase() : 'DOC';
  const what = i.many ? 'documents' : 'a document';
  const can = i.file
    ? 'You can open and download it'
    : i.role === 'edit'
      ? 'You can edit'
      : 'You can view';
  const button = i.many ? 'Open documents' : 'Open document';
  const title = `${who} shared ${what} with you`;
  const t = { title: esc(unlink(title)), name: esc(unlink(name)), from: esc(i.fromEmail) };

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${t.title}</title>
<style>
  @media (max-width: 480px) {
    .outer { padding: 20px 12px !important }
    .card { padding: 28px 22px !important }
    .title { font-size: 23px !important }
    .btn a { display: block !important }
    .btn { width: 100% !important }
  }
  @media (prefers-color-scheme: dark) {
    .bg { background: #1f1f22 !important }
    .card { background: #2a2a2e !important; border-color: #3a3a40 !important }
    .file { background: #333338 !important; border-color: #44444b !important }
    .title, .name, .brand { color: #f5f5f7 !important }
    .text { color: #b9b9c2 !important }
    .btn, .btn a { background: #f5f5f7 !important; color: #1a1a1a !important }
  }
</style>
</head>
<body class="bg" style="margin:0;padding:0;background:#f5f5f4">
<div style="display:none;max-height:0;overflow:hidden">${t.name}. ${can}.</div>
<table role="presentation" class="bg" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f4;font-family:Inter,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<tr><td class="outer" align="center" style="padding:40px 16px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
    <tr><td style="padding:0 4px 18px">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td><img src="${esc(i.app)}/icons/icon-192.png" width="28" height="28" alt="" style="display:block;border-radius:7px"></td>
        <td class="brand" style="padding-left:10px;font-size:16px;font-weight:600;color:#1a1a1a">MyDocs</td>
      </tr></table>
    </td></tr>
    <tr><td class="card" style="background:#ffffff;border:1px solid #e7e5e4;border-radius:16px;padding:36px">
      <h1 class="title" style="margin:0;font-size:26px;line-height:1.25;font-weight:650;letter-spacing:-0.02em;color:#1a1a1a;word-break:break-word">${t.title}</h1>
      <table role="presentation" class="file" width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0;background:#fafaf9;border:1px solid #e7e5e4;border-radius:12px;border-collapse:separate">
        <tr>
          <td width="44" style="padding:14px 0 14px 14px">
            <table role="presentation" cellpadding="0" cellspacing="0"><tr><td align="center" width="44" height="44" style="width:44px;height:44px;background:#5645d4;border-radius:10px;color:#ffffff;font-size:12px;font-weight:700">${badge}</td></tr></table>
          </td>
          <td style="padding:14px">
            <div class="name" style="font-size:16px;line-height:1.35;font-weight:600;color:#1a1a1a;word-break:break-word">${t.name}</div>
            <div class="text" style="margin-top:2px;font-size:14px;line-height:1.4;color:#6b6862">${can}</div>
          </td>
        </tr>
      </table>
      <table role="presentation" class="btn" cellpadding="0" cellspacing="0" style="background:#1a1a1a;border-radius:10px"><tr><td align="center">
        <a href="${esc(i.link)}" style="display:inline-block;padding:14px 26px;border-radius:10px;font-size:16px;font-weight:600;line-height:1.2;color:#ffffff;text-decoration:none">${button}</a>
      </td></tr></table>
      <p class="text" style="margin:20px 0 0;font-size:14px;line-height:1.55;color:#6b6862">Sign in with the Google account that got this email.</p>
    </td></tr>
    <tr><td class="text" style="padding:18px 4px 0;font-size:13px;line-height:1.55;color:#6b6862">
      Sent for ${t.from}. Reply to reach them directly. Didn't expect this? You can ignore it.
    </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>`;
  const text = `${unlink(title)}

${unlink(name)}
${can}

${button}: ${i.link}

Sign in with the Google account that got this email.

Sent for ${i.fromEmail}. Reply to reach them directly. Didn't expect this? You can ignore it.
`;
  return { subject: `${who} shared "${line(name, 60)}" with you`, html, text };
}

/**
 * Sends one email a person, so nobody sees who else was invited.
 * 'refused' means nothing went out; 'unknown' means it may have.
 */
export async function sendInvitation(
  env: Env,
  i: Omit<Invitation, 'role'>,
  to: { email: string; role: 'view' | 'edit' }[],
): Promise<'sent' | 'refused' | 'unknown'> {
  const name = (line(i.fromName, 60) || i.fromEmail).replace(/["\\<>]/g, '');
  const base = (env.DEV_AUTH === '1' && env.RESEND_URL) || 'https://api.resend.com';
  try {
    const res = await fetch(`${base}/emails/batch`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.RESEND_API_KEY}`,
        'content-type': 'application/json',
        'user-agent': 'mydocs/1.0',
      },
      body: JSON.stringify(
        to.map(({ email, role }) => ({
          from: `"${name} (MyDocs)" <${env.MAIL_FROM}>`,
          to: [email],
          reply_to: i.fromEmail,
          ...inviteEmail({ ...i, role }),
        })),
      ),
      signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) return 'sent';
    console.error('email refused', res.status, (await res.text()).slice(0, 300));
    return res.status < 500 ? 'refused' : 'unknown';
  } catch (err) {
    console.error('email failed', err);
    return 'unknown';
  }
}
