import { create } from 'zustand';
import { stripComments } from '@/domain/markdown-scan';
import { speechChunks } from '@/domain/speech';
import { dialogs } from './dialog-store';
import { prefs } from './prefs';
import { markdownToPlainText } from './search';
import { toast } from './toast-store';

/** Reads a document aloud with the voices of the device. */

interface ReadAloud {
  title: string;
  chunks: string[];
  /** The piece being read; -1 when nothing is. */
  at: number;
  paused: boolean;
  rate: number;
}

const RATE_KEY = 'mydoc:read-aloud-rate';
const ONLINE_KEY = 'mydoc:read-aloud-online';

export const useReadAloud = create<ReadAloud>(() => ({
  title: '',
  chunks: [],
  at: -1,
  paused: false,
  rate: prefs.get(RATE_KEY, 1),
}));

export const canReadAloud = typeof speechSynthesis !== 'undefined';

let voice: SpeechSynthesisVoice | undefined;
/** Held here because Chrome stops reporting the end of an utterance nothing points at. */
let current: SpeechSynthesisUtterance | null = null;

function speak(at: number) {
  const { chunks, rate } = useReadAloud.getState();
  const text = chunks[at];
  // Cancelling ends the current piece, which must not start the one after it.
  current = null;
  speechSynthesis.cancel();
  if (text === undefined) return stopReading();
  const u = new SpeechSynthesisUtterance(text);
  if (voice) {
    u.voice = voice;
    u.lang = voice.lang;
  }
  u.rate = rate;
  u.onend = () => current === u && speak(at + 1);
  u.onerror = () => {
    if (current !== u) return;
    stopReading();
    toast({ message: "This device couldn't read the text aloud.", tone: 'error' });
  };
  current = u;
  useReadAloud.setState({ at, paused: false });
  speechSynthesis.speak(u);
}

/** Browsers load their voices late: waits for them, for up to two seconds. */
async function voices(): Promise<SpeechSynthesisVoice[]> {
  for (let i = 0; i < 20 && !speechSynthesis.getVoices().length; i++)
    await new Promise((r) => setTimeout(r, 100));
  return speechSynthesis.getVoices();
}

export async function readAloud(title: string, markdown: string) {
  const text = stripComments(markdown).replace(/^ {0,3}(```|~~~)[\s\S]*?^ {0,3}\1.*$/gm, '');
  const chunks = speechChunks(markdownToPlainText(text));
  if (!chunks.length) return void toast({ message: 'There is no text to read aloud.' });
  const all = await voices();
  if (!all.length)
    return void toast({ message: 'This device has no voice to read with.', tone: 'error' });
  const mine = all.filter((v) => v.lang.slice(0, 2) === navigator.language.slice(0, 2));
  const pool = mine.length ? mine : all;
  // A voice on the device first: the others send the text to a server.
  const local = pool.filter((v) => v.localService);
  voice = (local.length ? local : pool).find((v) => v.default) ?? local[0] ?? pool[0];
  if (!voice!.localService && !prefs.get(ONLINE_KEY, false)) {
    const ok = await dialogs.confirm({
      title: 'Read with an online voice?',
      message:
        'This browser has no voice on your device for this language. To read aloud, it sends the text to the company that provides the voice.',
      confirmLabel: 'Read aloud',
      cancelLabel: 'Cancel',
    });
    if (!ok) return;
    prefs.set(ONLINE_KEY, true);
  }
  useReadAloud.setState({ title, chunks });
  speak(0);
}

export function pauseReading() {
  const { paused, at } = useReadAloud.getState();
  // Resuming starts the sentence again: Android and some voices can't resume mid-way.
  if (paused) return speak(at);
  current = null;
  speechSynthesis.cancel();
  useReadAloud.setState({ paused: true });
}

export function stopReading() {
  current = null;
  speechSynthesis.cancel();
  useReadAloud.setState({ chunks: [], at: -1, paused: false });
}

const RATES = [1, 1.25, 1.5, 2, 0.75];

export function nextRate() {
  const { rate, at, paused } = useReadAloud.getState();
  const next = RATES[(RATES.indexOf(rate) + 1) % RATES.length]!;
  prefs.set(RATE_KEY, next);
  useReadAloud.setState({ rate: next });
  if (!paused) speak(at);
}
