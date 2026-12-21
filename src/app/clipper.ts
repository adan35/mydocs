import type { EntryId } from '@/domain/types';
import { sanitizeName } from '@/domain/names';
import { ws } from './app-store';

/**
 * The web clipper: a bookmarklet saves the page you're reading as a note. It opens
 * this app in a small window with the page details in the address. My Doc works in
 * one tab at a time, so when it's already open elsewhere that tab does the saving
 * (they talk over a BroadcastChannel) and the clipper window only confirms.
 */

export interface Clip {
  /** Page title. */
  title: string;
  /** Page address. */
  url: string;
  /** Selected text, if any. */
  text: string;
}

export const CLIP_CHANNEL = 'mydoc-clipper';
/** Top-level folder clips are saved in (created when needed). */
export const CLIP_FOLDER = 'Inbox';
const MAX_TITLE = 120;
const MAX_TEXT = 6000;

export function cleanClip(raw: Partial<Clip>): Clip {
  const oneLine = (s: string, max: number) => s.replace(/\s+/g, ' ').trim().slice(0, max);
  const url = oneLine(raw.url ?? '', 2000);
  return {
    title: oneLine(raw.title ?? '', MAX_TITLE),
    url: /^(https?:|file:)/i.test(url) ? url : '',
    text: (raw.text ?? '').replace(/\r\n?/g, '\n').trim().slice(0, MAX_TEXT),
  };
}

/** The note a clip becomes. Plain Markdown, so it searches, exports and syncs like any other. */
export function clipBody(clip: Clip, now = Date.now()): string {
  const d = new Date(now);
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`;
  const head = clip.url
    ? `---\nsource: ${JSON.stringify(clip.url)}\nclipped: ${date}\n---\n\n`
    : '';
  const quote = clip.text
    ? clip.text
        .split('\n')
        .map((l) => `> ${l}`)
        .join('\n')
    : '';
  const link = clip.url ? `Saved from [${clip.title || clip.url}](${clip.url}) on ${date}.` : '';
  return `${head}# ${clip.title || 'Clipped page'}\n\n${[quote, link].filter(Boolean).join('\n\n')}\n`;
}

const inflight = new Map<string, Promise<EntryId>>();

/** Saves a clip as a note in the Inbox folder. The same clip asked for twice is saved once. */
export function saveClip(raw: Clip): Promise<EntryId> {
  const clip = cleanClip(raw);
  const key = `${clip.url}\n${clip.text}`;
  const running = inflight.get(key);
  if (running) return running;
  const run = (async () => {
    const workspace = ws();
    const folder = await workspace.ensureFolder(null, CLIP_FOLDER);
    const name = `${sanitizeName(clip.title || 'Clipped page', 'Clipped page')}.md`;
    const entry = await workspace.createFile(folder.id, name, clipBody(clip), { uniquify: true });
    return entry.id;
  })().finally(() => inflight.delete(key));
  inflight.set(key, run);
  return run;
}

interface ClipMessage {
  type: 'clip';
  id: number;
  clip: Clip;
}
interface ClipReply {
  type: 'clipped';
  id: number;
  ok: boolean;
}

/** In the tab that owns the workspace: saves clips sent by a clipper window. */
export function listenForClips(): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const channel = new BroadcastChannel(CLIP_CHANNEL);
  channel.onmessage = (event: MessageEvent) => {
    const msg = event.data as Partial<ClipMessage> | null;
    if (msg?.type !== 'clip' || typeof msg.id !== 'number' || !msg.clip) return;
    const reply = (ok: boolean): ClipReply => ({ type: 'clipped', id: msg.id!, ok });
    saveClip(msg.clip as Clip).then(
      () => channel.postMessage(reply(true)),
      () => channel.postMessage(reply(false)),
    );
  };
  return () => channel.close();
}

/** How an attempt to hand a clip to the open tab ended. */
export type ClipHandOff = 'saved' | 'failed' | 'no-answer';

const asking = new Map<string, Promise<ClipHandOff>>();

/**
 * In a clipper window: asks the tab that has My Doc open to save the clip. The same
 * clip asked for twice (React re-running an effect) shares one request.
 */
export function sendClip(clip: Clip, timeoutMs = 20_000): Promise<ClipHandOff> {
  const clean = cleanClip(clip);
  const key = `${clean.url}\n${clean.text}`;
  const running = asking.get(key);
  if (running) return running;
  if (typeof BroadcastChannel === 'undefined') return Promise.resolve('no-answer');
  const request = new Promise<ClipHandOff>((resolve) => {
    const channel = new BroadcastChannel(CLIP_CHANNEL);
    const id = Math.random();
    const done = (result: ClipHandOff) => {
      clearTimeout(timer);
      channel.close();
      resolve(result);
    };
    const timer = setTimeout(() => done('no-answer'), timeoutMs);
    channel.onmessage = (event: MessageEvent) => {
      const r = event.data as Partial<ClipReply> | null;
      if (r?.type === 'clipped' && r.id === id) done(r.ok === true ? 'saved' : 'failed');
    };
    channel.postMessage({ type: 'clip', id, clip: clean } satisfies ClipMessage);
  }).finally(() => asking.delete(key));
  asking.set(key, request);
  return request;
}

/**
 * The bookmarklet. Dragged to the bookmarks bar, it sends the current page's title,
 * address and selection here without leaving the page.
 */
export function bookmarklet(appUrl: string): string {
  const base = JSON.stringify(appUrl.replace(/#.*$/, ''));
  return (
    "javascript:(function(){var s=String(getSelection?getSelection():'');" +
    `open(${base}+'#/clip?title='+encodeURIComponent(document.title.slice(0,${MAX_TITLE}))` +
    "+'&url='+encodeURIComponent(location.href)+'&text='+encodeURIComponent(String(s).slice(0," +
    `${MAX_TEXT}))` +
    ",'mydoc-clip','width=560,height=760')}())"
  );
}
