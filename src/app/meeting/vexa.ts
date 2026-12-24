import type { Line } from './meeting';

export interface CallLink {
  url: string;
  platform: 'google_meet' | 'zoom' | 'teams';
  /** The meeting's own id, as Vexa names it. */
  native: string;
}

function parseUrl(raw: string): CallLink | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  const found = (platform: CallLink['platform'], id: string | undefined) =>
    id ? { url: u.href, platform, native: id } : null;
  if (u.hostname === 'meet.google.com')
    return found('google_meet', u.pathname.match(/^\/([a-z]{3}-[a-z]{4}-[a-z]{3})\/?$/i)?.[1]);
  if (/(^|\.)zoom\.us$/.test(u.hostname))
    return found('zoom', u.pathname.match(/^\/(?:j|s|wc\/join|wc)\/(\d{9,11})(?:\/|$)/)?.[1]);
  if (/^teams\.(live|microsoft)\.com$/.test(u.hostname)) {
    const path = u.pathname.replace(/%3a/gi, ':').replace(/%40/g, '@');
    return found('teams', path.match(/\/(?:meet|meetup-join)\/(\d{10,15}|19:[^/]+)/)?.[1]);
  }
  return null;
}

/** The first Meet, Zoom or Teams link in what was pasted, which may be a whole invitation. */
export function findCallLink(text: string): CallLink | null {
  for (const m of text.matchAll(/https:\/\/[^\s<>"']+/g)) {
    const link = parseUrl(m[0].replace(/[).,;]+$/, ''));
    if (link) return link;
  }
  return null;
}

export class VexaError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function explain(status: number, detail: unknown): string {
  const d = (Array.isArray(detail) ? detail[0] : detail) as
    { reason?: string; message?: string; msg?: string } | string | undefined;
  const reason = typeof d === 'string' ? d : (d?.reason ?? d?.message ?? d?.msg ?? '');
  if (/concurren/i.test(reason)) return 'Your Vexa plan has no free slot: another call is running.';
  if (status === 401) return 'Vexa did not accept the key. Check it in Settings.';
  if (status === 402) return 'Your Vexa credit is used up. Add credit at vexa.ai.';
  if (status === 409) return 'An agent is already in that call.';
  return reason ? `Vexa: ${reason}` : `Vexa returned an error (${status}).`;
}

async function call<T>(key: string, method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api/vexa/${path}`, {
      method,
      headers: {
        'x-api-key': key.trim(),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new VexaError('Could not reach the meeting service. Check your connection.', 0);
  }
  const data = (await res.json().catch(() => undefined)) as (T & { detail?: unknown }) | undefined;
  if (!res.ok) throw new VexaError(explain(res.status, data?.detail), res.status);
  // A host without the relay answers with the app's own page instead of JSON.
  if (data === undefined)
    throw new VexaError('The meeting service is not set up on this site.', 501);
  return data;
}

export const checkKey = (key: string) => call(key, 'GET', 'bots/status');

const callPath = (c: { platform: string; native: string }) =>
  `${c.platform}/${encodeURIComponent(c.native)}`;

/** Sends the agent to a call. Vexa's own ids win over the ones read from the link. */
export async function sendBot(
  key: string,
  link: CallLink,
  name: string,
): Promise<{ id?: string; native: string }> {
  const r = await call<{ id?: number | string; native_meeting_id?: string }>(key, 'POST', 'bots', {
    meeting_url: link.url,
    bot_name: name,
    // Text is all the notes need, so no sound is kept.
    recording_enabled: false,
  });
  return {
    id: r.id === undefined ? undefined : String(r.id),
    native: r.native_meeting_id || link.native,
  };
}

export const removeBot = (key: string, c: { platform: string; native: string }) =>
  call(key, 'DELETE', `bots/${callPath(c)}`);

interface Segment {
  speaker?: string | null;
  text?: string;
  start?: number;
  completed?: boolean;
}

/** Vexa sends a guess first (`completed: false`) and the settled text after it. */
export function toLines(segments: Segment[], withDrafts: boolean): Line[] {
  return segments
    .filter((s) => s.text?.trim() && (withDrafts || s.completed !== false))
    .map((s) => ({
      at: Math.max(0, Math.round(s.start ?? 0)),
      speaker: s.speaker?.trim() || 'Someone',
      text: s.text!.trim(),
    }))
    .sort((a, b) => a.at - b.at);
}

export async function readCall(
  key: string,
  c: { id?: string; platform: string; native: string },
  withDrafts = false,
): Promise<{ status: string; ended: boolean; lines: Line[] }> {
  const read = (path: string) =>
    call<{ status?: string; segments?: Segment[] }>(key, 'GET', `transcripts/${path}`);
  const byLink = () => read(callPath(c));
  // The id tells two calls on the same link apart, but Vexa does not document that it returns one.
  const r = await (c.id
    ? read(`by-id/${encodeURIComponent(c.id)}`).catch((e) => {
        if (e instanceof VexaError && e.status === 404) return byLink();
        throw e;
      })
    : byLink());
  const status = r.status ?? 'active';
  const ended = /^(completed|failed)/.test(status);
  return { status, ended, lines: toLines(r.segments ?? [], ended || withDrafts) };
}
