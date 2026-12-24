import { create } from 'zustand';
import { openEntry } from '../actions';
import { useApp } from '../app-store';
import { offerReminders } from '../aon/chat';
import { prefs } from '../prefs';
import { toast } from '../toast-store';
import type { Listening } from './listen';
import { speechKey, useMeetingSettings } from './settings';
import { readCall, removeBot, sendBot, VexaError, type CallLink } from './vexa';

export interface Line {
  /** Seconds since the call started. */
  at: number;
  speaker: string;
  text: string;
}

export interface MeetingRecord {
  kind: 'bot' | 'listen';
  title: string;
  me: string;
  startedAt: number;
  lines: Line[];
  /** The call is over and only the notes are missing. */
  ended?: boolean;
  /** The agent's name in the call and where it is. */
  botName?: string;
  platform?: string;
  native?: string;
  id?: string;
}

interface MeetingState {
  /** The call being followed. Saved on this device at every change, so a crash loses nothing said. */
  record: MeetingRecord | null;
  /** `stuck`: it needs the user, who can try again or stop. */
  phase: 'idle' | 'starting' | 'live' | 'finishing' | 'stuck';
  status: string;
  error: string;
  /** A problem that lasts, unlike `error`, which the next success clears. */
  warning: string;
  micOn: boolean;
  /** Clips of sound not yet turned into text. */
  waiting: number;
}

const KEY = 'mydoc:meeting';
const POLL_MS = 5000;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const message = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong.');

export const useMeeting = create<MeetingState>(() => ({
  record: null,
  phase: 'idle',
  status: '',
  error: '',
  warning: '',
  micOn: true,
  waiting: 0,
}));
const set = useMeeting.setState;
const get = useMeeting.getState;

export function clock(seconds: number): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(seconds / 3600);
  const m = Math.floor(seconds / 60) % 60;
  return `${h ? `${h}:` : ''}${p(m)}:${p(Math.floor(seconds) % 60)}`;
}

function keep(patch: Partial<MeetingRecord>) {
  const old = get().record;
  if (!old) return;
  const record = { ...old, ...patch };
  set({ record });
  if (!prefs.set(KEY, record))
    set({
      warning: 'This browser’s storage is full. Keep this tab open until the notes are saved.',
    });
}

function begin(record: MeetingRecord) {
  set({ record, phase: 'starting', status: '', error: '', warning: '', micOn: true, waiting: 0 });
  keep({});
}

function clear() {
  prefs.remove(KEY);
  clips = [];
  set({ record: null, phase: 'idle', status: '', error: '', warning: '', waiting: 0 });
}

// ---------------------------------------------------------------- the agent in the call

const vexaKey = () => useMeetingSettings.getState().vexaKey;
const place = (r: MeetingRecord) => ({ id: r.id, platform: r.platform!, native: r.native! });

export async function joinCall(o: { link: CallLink; title: string; me: string }) {
  if (get().phase !== 'idle') return;
  const botName = `${o.me ? `${o.me}'s ` : ''}MyDocs notetaker`.slice(0, 100);
  begin({
    kind: 'bot',
    title: o.title,
    me: o.me,
    startedAt: Date.now(),
    lines: [],
    botName,
    platform: o.link.platform,
    native: o.link.native,
  });
  try {
    keep(await sendBot(vexaKey(), o.link, botName));
  } catch (e) {
    // It may be in the call although the answer got lost: follow it, so it can still be removed.
    const maybeThere = e instanceof VexaError && [0, 409, 502, 504].includes(e.status);
    if (!maybeThere || !navigator.onLine) {
      clear();
      throw e;
    }
  }
  if (!get().record) return;
  set({ phase: 'live', status: 'On its way to the call…' });
  void follow();
}

function describe(status: string, r: MeetingRecord): string {
  if (status === 'awaiting_admission')
    return `Waiting to be let in. Admit “${r.botName}” in the call.`;
  if (status === 'needs_help')
    return 'The agent is stuck at the door. Try admitting it in the call.';
  if (status === 'active') return 'Listening and taking notes';
  if (status === 'stopping') return 'Leaving the call…';
  return 'On its way to the call…';
}

/** Changes whenever following must stop, so an older loop ends by itself. */
let turn = 0;

/** Reads the call every few seconds until it is over. */
async function follow() {
  const mine = ++turn;
  for (;;) {
    const r = get().record;
    if (!r) return;
    try {
      const now = await readCall(vexaKey(), place(r));
      if (mine !== turn) return;
      if (now.lines.length) keep({ lines: now.lines });
      set({ status: describe(now.status, r), error: '' });
      if (now.ended) {
        if (!get().record!.lines.length && now.status.startsWith('failed')) {
          clear();
          toast({
            message: 'The agent could not get into the call.',
            detail: 'Check that someone admits it, and that the call allows guests.',
            tone: 'error',
            duration: 10_000,
          });
          return;
        }
        return void write();
      }
    } catch (e) {
      if (mine !== turn) return;
      const status = e instanceof VexaError ? e.status : 0;
      // The call shows up a moment after the agent is sent.
      const early = status === 404 && Date.now() - r.startedAt < 60_000;
      // Asking again and again with a refused key can get it blocked.
      if ([401, 403, 404, 501].includes(status) && !early)
        return void set({ phase: 'stuck', error: message(e) });
      if (!early) set({ error: message(e) });
    }
    await sleep(POLL_MS);
    if (mine !== turn) return;
  }
}

/** Follows a call again after the user fixed what was wrong. */
export function followAgain() {
  set({ phase: 'live', error: '' });
  void follow();
}

/** `anyway` goes on when Vexa can't be told, because the key no longer works. */
async function leaveCall(r: MeetingRecord, anyway: boolean): Promise<boolean> {
  turn++;
  set({ phase: 'finishing', status: 'Leaving the call…', error: '' });
  try {
    await removeBot(vexaKey(), place(r));
  } catch (e) {
    if (!get().record) return false;
    const status = e instanceof VexaError ? e.status : 0;
    if (anyway && [401, 403, 501].includes(status)) return true;
    if (status !== 404) {
      set({ phase: 'live' });
      void follow();
      set({ error: `The agent may still be in the call. ${message(e)}` });
      return false;
    }
  }
  // The last sentences arrive a few seconds after it leaves.
  for (let i = 0; i < 10; i++) {
    const now = await readCall(vexaKey(), place(r), true).catch(() => null);
    if (now?.lines.length) keep({ lines: now.lines });
    if (!now || now.ended) break;
    await sleep(2000);
  }
  return !!get().record;
}

// ---------------------------------------------------------------- listening on this device

interface Clip {
  sound: Blob;
  at: number;
  speaker: string;
  /** The provider would not take it. Tried once more at the end. */
  refused?: boolean;
}
let clips: Clip[] = [];
let listening: Listening | null = null;
let sending: Promise<void> | null = null;

/** Turns waiting clips into text, oldest first. A clip leaves the queue only once its text is saved. */
function send(): Promise<void> {
  sending ??= (async () => {
    const { transcribe, SpeechError } = await import('./listen');
    let refusal: Error | undefined;
    let clip: Clip | undefined;
    while ((clip = clips.find((c) => !c.refused))) {
      const key = speechKey();
      if (!key) throw new Error('Add an OpenAI or Groq key in Settings.');
      let text: string;
      try {
        text = await transcribe(clip.sound, key);
      } catch (e) {
        if (!(e instanceof SpeechError && e.refused)) throw e;
        // One bad clip must not hold up the rest of the call.
        clip.refused = true;
        refusal = e;
        continue;
      }
      const r = get().record;
      if (!r || !clips.includes(clip)) return;
      if (text)
        keep({
          lines: [...r.lines, { at: clip.at, speaker: clip.speaker, text }].sort(
            (a, b) => a.at - b.at,
          ),
        });
      clips = clips.filter((c) => c !== clip);
      set({ waiting: clips.length, error: '' });
    }
    if (refusal) throw refusal;
  })().finally(() => (sending = null));
  return sending;
}

export async function listenHere(o: { withCall: boolean; title: string; me: string }) {
  if (get().phase !== 'idle') return;
  set({ phase: 'starting', error: '' });
  const startedAt = Date.now();
  try {
    const { startListening } = await import('./listen');
    const started = await startListening({
      withCall: o.withCall,
      onClip(sound, at, from) {
        // The last clips of a call that another tab took over.
        if (get().record?.startedAt !== startedAt) return;
        const speaker = from === 'call' ? 'Others' : o.withCall ? o.me || 'Me' : 'Room';
        clips.push({ sound, at: Math.max(0, Math.round((at - startedAt) / 1000)), speaker });
        set({ waiting: clips.length });
        // A failed clip is sent again with the next one, and at the end.
        void send().catch((e) => set({ error: message(e) }));
      },
      onEnd: () => void finishMeeting(),
      onMicLost: () =>
        set({ warning: 'Your microphone was disconnected. Only the others are heard now.' }),
    });
    if (useApp.getState().phase !== 'ready') {
      // Another tab took over while the browser was asking.
      await started.stop();
      set({ phase: 'idle' });
      return;
    }
    listening = started;
  } catch (e) {
    set({ phase: 'idle' });
    throw e;
  }
  begin({ kind: 'listen', title: o.title, me: o.me, startedAt, lines: [] });
  set({ phase: 'live', status: 'Listening and taking notes' });
}

export function setMic(on: boolean) {
  listening?.setMic(on);
  set({ micOn: on });
}

async function stopListening(): Promise<void> {
  const l = listening;
  listening = null;
  await l?.stop();
}

/** Leaving the page now would lose sound that is not text yet. */
export const soundAtRisk = () => !!listening || clips.length > 0 || !!get().warning;

// ---------------------------------------------------------------- ending

/** Ends the call here and writes the notes. After a problem it carries on where it stopped. */
export async function finishMeeting() {
  const { record: r, phase } = get();
  if (!r || (phase !== 'live' && phase !== 'stuck')) return;
  if (r.kind === 'bot' && !r.ended && !(await leaveCall(r, phase === 'stuck'))) return;
  if (r.kind === 'listen') {
    set({ phase: 'finishing', status: 'Writing down the last words…', error: '' });
    await stopListening();
    try {
      // Let a send that is already running end first, then try everything that is left.
      await sending?.catch(() => undefined);
      clips.forEach((c) => (c.refused = false));
      await send();
    } catch (e) {
      if (!get().record) return;
      set({ phase: 'stuck', error: message(e) });
      return;
    }
  }
  if (get().record) await write();
}

let stop = new AbortController();

/** Writes the notes from what there is, leaving out sound that could not be turned into text. */
export async function write() {
  if (!get().record) return;
  clips = [];
  stop = new AbortController();
  keep({ ended: true });
  set({ phase: 'finishing', status: 'Writing the notes…', error: '', waiting: 0 });
  const r = get().record;
  if (!r) return;
  if (!r.lines.length) {
    clear();
    toast({ message: 'Nothing was said, so there are no notes.' });
    return;
  }
  try {
    const { saveMeeting } = await import('./notes');
    const { id, problem } = await saveMeeting(r, stop.signal);
    clear();
    await openEntry(id);
    if (problem)
      toast({
        message: 'The transcript is saved, but the notes could not be written.',
        detail: problem,
        tone: 'error',
        duration: 10_000,
      });
    else offerReminders(id);
  } catch (e) {
    if (get().record) set({ phase: 'stuck', error: message(e) });
  }
}

export async function discardMeeting() {
  const { record: r, phase } = get();
  if (!r) return;
  if (r.kind === 'bot' && !r.ended && !(await leaveCall(r, phase === 'stuck'))) return;
  await stopListening();
  clear();
}

/** Picks up a call that was being followed when the app closed. */
export function resumeMeeting() {
  if (get().record) return;
  const record = prefs.get<MeetingRecord | null>(KEY, null);
  if (!record || !Array.isArray(record.lines)) return;
  if (record.kind === 'bot' && !record.ended) {
    set({ record, phase: 'live', status: 'Checking on the call…' });
    void follow();
  } else
    set({
      record,
      phase: 'stuck',
      error: 'My Doc closed before the notes were written. What was said until then is safe.',
    });
}

/** Another tab took over, or the app is going away: stop here, keep what is saved. */
export function suspendMeeting() {
  if (!get().record) return;
  turn++;
  stop.abort();
  void stopListening();
  clips = [];
  set({ record: null, phase: 'idle', status: '', error: '', warning: '', waiting: 0 });
}
