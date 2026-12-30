import { useEffect, useSyncExternalStore } from 'react';
import { useSettings } from '@/app/settings-store';
import { useMediaQuery } from '../hooks';
import type { AonArt, AonBird, AonMood, AonStage } from './bird-rig';
import idle from './art/bird/idle.webp';
import listening from './art/bird/listening.webp';
import searching from './art/bird/searching.webp';
import sleeping from './art/bird/sleeping.webp';
import success from './art/bird/success.webp';
import thinking from './art/bird/thinking.webp';

/** Finer pictures than HUDHUD_ART, fetched only when he is first drawn live. */
const AON_ART: Record<AonArt, string> = { idle, listening, searching, sleeping, success, thinking };

/** Draws every live AON bird on the page. Taken from ShopSyncer (features/ask/aonEngine.ts), same owner. */

/** How much he may move here; always still on a device set to reduce motion. */
export type AonMotion = 'full' | 'calm' | 'still';
export function useAonMotion(): AonMotion {
  const reduce = useMediaQuery('(prefers-reduced-motion: reduce)');
  const chosen = useSettings((s) => s.hudhudMotion);
  return reduce ? 'still' : chosen;
}

/** `simple`: this device can't draw him live (or is too slow for it), so the plain pictures are shown. */
type Mode = 'off' | 'loading' | 'live' | 'simple';

const FRAME_MS = 30;
/** After the last key outside the chat he stays at rest this long, so he never moves while someone writes. */
const REST_MS = 4000;
/** Doing nothing, he is alive for this long and then sits still: he only blinks (asleep, not even that). */
const IDLE_MS = 5000;
const IDLE: ReadonlySet<AonMood> = new Set<AonMood>(['calm', 'sleepy', 'sleep']);
/** A frame that takes longer than this on average is too much for the PC. */
const TOO_SLOW_MS = 14;
/** From here on (no graphics chip) his quiet moments are drawn half as often. */
const HEAVY_MS = 5;
/** The bird stands in 460 units of the 560 the drawing shows, so wings and crest have room around him. */
export const STAGE = 560 / 460;
interface Shown {
  bird: AonBird;
  mood: AonMood;
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  motion: AonMotion;
  onScreen: boolean;
  /** When he last had something to do. */
  busyAt: number;
  /** Seconds since he was last moved. */
  owed: number;
}

let mode: Mode = 'off';
let stage: AonStage | null = null;
let rig: typeof import('./bird-rig') | null = null;
let restUntil = 0;
let last = 0;
let checkedAt = 0;
let frame = 0;
let seed = 7;
const cost = { total: 0, frames: 0 };
/** What a slow PC gives up first: extra sharpness, and only then the live bird. */
let sharpness = 2;
let heavy = false;
const pointer = { x: 0, y: 0, at: 0, moved: 0 };
const shown = new Set<Shown>();
const listeners = new Set<() => void>();

function setMode(next: Mode) {
  mode = next;
  listeners.forEach((l) => l());
}

function giveUp() {
  cancelAnimationFrame(frame);
  frame = 0;
  stage = null;
  setMode('simple');
}

/** Everything but the first picture is prepared while the PC has nothing else to do. */
const whenIdle = (run: () => void) =>
  'requestIdleCallback' in window
    ? window.requestIdleCallback(run, { timeout: 3000 })
    : setTimeout(run, 300);

function start() {
  if (mode !== 'off') return;
  if (typeof WebGLRenderingContext === 'undefined') {
    setMode('simple');
    return;
  }
  setMode('loading');
  whenIdle(() => {
    void (async () => {
      try {
        rig = await import('./bird-rig');
        const arts = Object.keys(AON_ART) as AonArt[];
        const pictures = await Promise.all(
          arts.map(async (art) => {
            const img = new Image();
            img.src = AON_ART[art];
            await img.decode();
            return [art, img] as const;
          }),
        );
        const made = new rig.AonStage(
          Object.fromEntries(pictures) as Record<AonArt, HTMLImageElement>,
        );
        // Time a few real frames first (the very first one also loads the shader, so it does not count).
        const test = new rig.AonBird('calm', 1);
        made.draw(test, 224);
        made.finish();
        const from = performance.now();
        for (let i = 0; i < 4; i++) {
          test.step(0.033);
          made.draw(test, 224);
          made.finish();
        }
        if ((performance.now() - from) / 4 > TOO_SLOW_MS * 2) throw new Error('too slow');
        made.canvas.addEventListener('webglcontextlost', giveUp, { once: true });
        stage = made;
        window.addEventListener('keydown', onKey, { capture: true, passive: true });
        window.addEventListener('pointermove', onPointer, { passive: true });
        setMode('live');
        const left = [...arts];
        const prepare = () => {
          const next = left.shift();
          if (!next || !stage) return;
          stage.mesh(next);
          whenIdle(prepare);
        };
        whenIdle(prepare);
      } catch {
        giveUp();
      }
    })();
  });
}

/** Typing or scanning anywhere but in his own chat. */
function onKey(event: KeyboardEvent) {
  if (event.key === 'Shift' || event.key === 'Control' || event.key === 'Alt') return;
  if (event.target instanceof Element && event.target.closest('[data-testid="aon-panel"]')) return;
  restUntil = performance.now() + REST_MS;
}

function onPointer(event: PointerEvent) {
  pointer.moved += Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y);
  pointer.x = event.clientX;
  pointer.y = event.clientY;
  pointer.at = performance.now();
}

const clamp = (x: number) => Math.max(-1, Math.min(1, x));

function paint(s: Shown) {
  if (!stage) return;
  const wide = s.canvas.clientWidth;
  if (wide === 0) return;
  // Drawn twice as fine as the screen and shown smaller, so he is crisp on a plain screen too.
  const pixels = Math.min(
    900,
    Math.round(wide * (sharpness > 1 ? Math.max(2, Math.min(3, window.devicePixelRatio)) : 1)),
  );
  if (s.canvas.width !== pixels) s.canvas.width = s.canvas.height = pixels;
  const x = s.canvas.getContext('2d');
  if (!x) return;
  stage.draw(s.bird, pixels);
  x.clearRect(0, 0, pixels, pixels);
  x.drawImage(stage.canvas, 0, 0, pixels, pixels, 0, 0, pixels, pixels);
}

function tick(now: number) {
  frame = shown.size > 0 && stage ? requestAnimationFrame(tick) : 0;
  if (now - last < FRAME_MS) return;
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const rest = now < restUntil;
  // A closed chat is still laid out on a phone, only invisible.
  const look = now - checkedAt > 500;
  if (look) checkedAt = now;
  const stroked = pointer.moved;
  pointer.moved = 0;
  let drawn = 0;
  let spent = 0;
  for (const s of shown) {
    if (!stage) return;
    if (look) s.onScreen = visible(s);
    if (!s.onScreen) continue;
    // A hand on him after the last key is meant for him.
    const rests = rest && !(s.mood === 'touch' && pointer.at > restUntil - REST_MS);
    const mood = rests ? 'calm' : s.mood;
    if (s.bird.mood !== mood) {
      s.bird.set(mood);
      s.root.dataset.mood = mood;
      s.busyAt = now;
    }
    const idles = IDLE.has(mood) && now - s.busyAt > IDLE_MS;
    if (mood === 'curious' || mood === 'touch') {
      const box = s.root.getBoundingClientRect();
      const reach = mood === 'touch' ? box.width * 0.45 : 160;
      s.bird.aim = [
        clamp((pointer.x - box.left - box.width / 2) / reach),
        clamp((pointer.y - box.top - box.height * 0.35) / reach),
      ];
      if (mood === 'touch')
        s.bird.stroke = Math.min(1, s.bird.stroke + stroked / (box.width * 1.6));
    }
    s.owed += dt;
    if (
      s.owed < (mood === 'sleep' ? 0.1 : heavy && (mood === 'calm' || mood === 'sleepy') ? 0.06 : 0)
    )
      continue;
    const step = s.owed;
    s.owed = 0;
    if (s.bird.step(step, { rest: rests || idles, calm: s.motion === 'calm' })) {
      stage.mesh(s.bird.art); // Prepared outside the timing: it happens once.
      const from = performance.now();
      paint(s);
      spent += performance.now() - from;
      drawn++;
    }
  }
  if (drawn === 0) return;
  cost.total += spent;
  if (++cost.frames < 60) return;
  const average = cost.total / cost.frames;
  cost.total = cost.frames = 0;
  heavy = average > HEAVY_MS;
  if (average <= TOO_SLOW_MS) return;
  if (sharpness > 1) sharpness = 1;
  else giveUp();
}

function visible(s: Shown) {
  const box = s.root.getBoundingClientRect();
  return (
    box.width > 0 &&
    box.bottom > 0 &&
    box.right > 0 &&
    box.top < window.innerHeight &&
    box.left < window.innerWidth &&
    getComputedStyle(s.root).visibility === 'visible'
  );
}

export interface AonHandle {
  mood: (mood: AonMood) => void;
  hop: () => void;
  remove: () => void;
}

/** Puts a bird on the page; the engine draws every bird from one place, 30 times a second at most. */
export function showBird(
  at: { root: HTMLElement; canvas: HTMLCanvasElement; motion: AonMotion },
  mood: AonMood,
): AonHandle | null {
  if (!rig || !stage) return null;
  const s: Shown = {
    ...at,
    mood,
    bird: new rig.AonBird(mood, (seed += 13)),
    onScreen: true,
    busyAt: performance.now(),
    owed: 0,
  };
  s.root.dataset.mood = mood;
  // His only place is the branch, so he sits from the start.
  s.bird.sitting = true;
  s.bird.now.sit = 1;
  shown.add(s);
  s.bird.step(0.001);
  s.onScreen = visible(s);
  if (s.onScreen) paint(s);
  if (!frame) {
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  return {
    mood: (next) => {
      s.mood = next;
    },
    hop: () => {
      if (s.motion !== 'full') return;
      s.busyAt = performance.now();
      s.bird.hop();
    },
    remove: () => shown.delete(s),
  };
}

/** Whether he can be drawn live here; asking starts it the first time. */
export function useAonLive(wanted: boolean): boolean {
  const live = useSyncExternalStore(subscribe, () => mode === 'live');
  useEffect(() => {
    if (wanted) start();
  }, [wanted]);
  return wanted && live;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
