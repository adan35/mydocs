import type { SpeechKey } from './settings';

const MODELS = { openai: 'gpt-transcribe', groq: 'whisper-large-v3-turbo' };
const URLS = {
  openai: 'https://api.openai.com/v1/audio/transcriptions',
  groq: 'https://api.groq.com/openai/v1/audio/transcriptions',
};

export class SpeechError extends Error {
  constructor(
    message: string,
    /** The provider refused this one clip, so sending it again soon is no use. */
    readonly refused = false,
  ) {
    super(message);
  }
}

/** Sends one clip of sound to the user's own provider and returns what was said. */
export async function transcribe(blob: Blob, k: SpeechKey): Promise<string> {
  const form = new FormData();
  const ext = blob.type.includes('mp4') ? 'mp4' : blob.type.includes('ogg') ? 'ogg' : 'webm';
  form.append('file', blob, `clip.${ext}`);
  form.append('model', MODELS[k.provider]);
  form.append('response_format', 'json');
  const label = k.provider === 'groq' ? 'Groq' : 'OpenAI';
  let res: Response;
  try {
    res = await fetch(URLS[k.provider], {
      method: 'POST',
      headers: { authorization: `Bearer ${k.key}` },
      body: form,
      signal: AbortSignal.timeout(60_000),
    });
  } catch {
    throw new SpeechError(`Could not reach ${label}. The sound is kept and will be sent again.`);
  }
  const data = (await res.json().catch(() => null)) as {
    text?: string;
    error?: { message?: string };
  } | null;
  if (!res.ok || typeof data?.text !== 'string')
    throw new SpeechError(
      data?.error?.message ?? `${label} returned an error (${res.status}).`,
      [400, 413, 415, 422].includes(res.status),
    );
  return data.text.trim();
}

const MIN_CLIP_MS = 15_000;
const MAX_CLIP_MS = 30_000;
/**
 * Loudness (RMS, 0 to 1) that counts as someone speaking. Below it nothing is sent: speech models
 * make up words when they are given silence. A quiet room's microphone sits near 0.002, soft
 * speech near 0.02.
 */
export const SPEECH_LEVEL = 0.006;

/** A clip ends at a pause once it is long enough, and anywhere before it gets too long. */
export const shouldCut = (ms: number, level: number) =>
  ms >= MAX_CLIP_MS || (ms >= MIN_CLIP_MS && level < SPEECH_LEVEL);

/**
 * Records a stream as a run of short, complete sound files. The recorder's own events are the
 * clock, because browsers slow timers down in a tab that is not on screen, as during a call.
 */
export function recordClips(stream: MediaStream, onClip: (sound: Blob, startedAt: number) => void) {
  const ctx = new AudioContext();
  void ctx.resume();
  const meter = ctx.createAnalyser();
  // At 44.1 or 48 kHz this window is longer than the 500 ms between checks, so none is missed.
  meter.fftSize = 32768;
  ctx.createMediaStreamSource(stream).connect(meter);
  const wave = new Float32Array(meter.fftSize);
  const level = () => {
    // Without a running meter everything counts as speech, so nothing is dropped by mistake.
    if (ctx.state !== 'running') return 1;
    meter.getFloatTimeDomainData(wave);
    return Math.sqrt(wave.reduce((sum, v) => sum + v * v, 0) / wave.length);
  };

  let current: { recorder: MediaRecorder; saved: Promise<void> };
  const begin = () => {
    const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 32_000 });
    const startedAt = Date.now();
    const parts: Blob[] = [];
    let spoken = false;
    const saved = new Promise<void>((resolve) => {
      recorder.onstop = () => {
        spoken ||= level() >= SPEECH_LEVEL;
        if (spoken && parts.length) onClip(new Blob(parts, { type: recorder.mimeType }), startedAt);
        resolve();
      };
    });
    recorder.ondataavailable = (e) => {
      if (e.data.size) parts.push(e.data);
      if (recorder.state !== 'recording' || current.recorder !== recorder) return;
      const loud = level();
      spoken ||= loud >= SPEECH_LEVEL;
      if (shouldCut(Date.now() - startedAt, loud)) {
        // The next one starts first, so no word falls between two clips.
        begin();
        recorder.stop();
      }
    };
    current = { recorder, saved };
    recorder.start(500);
  };
  begin();

  return async () => {
    const { recorder, saved } = current;
    if (recorder.state !== 'inactive') recorder.stop();
    await saved;
    await ctx.close();
  };
}

const stopTracks = (s?: MediaStream) => s?.getTracks().forEach((t) => t.stop());

export const canShareSound = () =>
  typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia;

export interface Listening {
  setMic(on: boolean): void;
  /** Resolves once the last clips were handed over. */
  stop(): Promise<void>;
}

/** Asks for the call's sound (a shared tab or screen) and the microphone, and records both apart. */
export async function startListening(o: {
  withCall: boolean;
  onClip(sound: Blob, startedAt: number, from: 'me' | 'call'): void;
  /** The user stopped sharing, closed the call's tab, or unplugged the only microphone. */
  onEnd(): void;
  /** The microphone went away while the call is still heard. */
  onMicLost(): void;
}): Promise<Listening> {
  let shared: MediaStream | undefined;
  let mic: MediaStream | undefined;
  try {
    if (o.withCall) {
      const options = {
        // Browsers only share sound along with a picture. The picture is not used.
        video: { displaySurface: 'browser' },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        systemAudio: 'include',
        selfBrowserSurface: 'exclude',
      };
      shared = await navigator.mediaDevices.getDisplayMedia(options);
      shared.getVideoTracks().forEach((t) => (t.enabled = false));
      if (!shared.getAudioTracks().length)
        throw new SpeechError(
          'No sound was shared. Pick the call’s tab and turn on “Also share tab audio”. Firefox and Safari cannot share sound: use Chrome or Edge.',
        );
    }
    mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true },
    });
  } catch (e) {
    stopTracks(shared);
    if (e instanceof SpeechError) throw e;
    throw new SpeechError(
      (e as Error).name === 'NotFoundError'
        ? 'No microphone was found.'
        : 'My Doc was not allowed to listen. Allow the microphone and sharing, then try again.',
    );
  }
  const recorders: (() => Promise<void>)[] = [];
  try {
    recorders.push(recordClips(mic, (sound, at) => o.onClip(sound, at, 'me')));
    if (shared)
      recorders.push(
        recordClips(new MediaStream(shared.getAudioTracks()), (sound, at) =>
          o.onClip(sound, at, 'call'),
        ),
      );
  } catch (e) {
    stopTracks(shared);
    stopTracks(mic);
    throw e;
  }
  shared?.getAudioTracks()[0]!.addEventListener('ended', o.onEnd);
  mic.getAudioTracks()[0]!.addEventListener('ended', shared ? o.onMicLost : o.onEnd);
  return {
    setMic: (on) => mic.getAudioTracks().forEach((t) => (t.enabled = on)),
    async stop() {
      await Promise.all(recorders.map((stop) => stop()));
      stopTracks(shared);
      stopTracks(mic);
    },
  };
}
