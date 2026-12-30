/**
 * Taken from ShopSyncer (features/ask/aonRig.ts), same owner.
 * The live Aon bird: one flat picture per pose, bent like a puppet. A 40x40 mesh is moved by the graphics chip, eyelids
 * and gaze are drawn in the shader, and springs carry every part from one expression to the next. All coordinates are
 * units of the owner's drawing; the pictures are three times as fine.
 */
export type AonArt = 'idle' | 'listening' | 'thinking' | 'searching' | 'success' | 'sleeping';
export type AonMood =
  | 'calm'
  | 'curious'
  | 'hello'
  | 'listen'
  | 'think'
  | 'search'
  | 'talk'
  | 'found'
  | 'wink'
  | 'careful'
  | 'surprise'
  | 'sorry'
  | 'sleepy'
  | 'sleep'
  | 'touch'
  // On his way (aonTravel.ts).
  | 'hop'
  | 'peek';

type Point = [number, number];
interface Part {
  o: Point;
  r: Point;
  p: Point[];
}
interface Eye {
  c: Point;
  r: Point;
  a: number;
  i: Point;
  ir: number;
}
interface Picture {
  w: number;
  h: number;
  foot: Point;
  hip: number;
  body: Point;
  s: number;
  /** Feet off the ground. */
  air?: number;
  head: { c: Point; r: Point; n: Point; d: Point; m: Point };
  crest: Part & { axis: number };
  eyes: [Eye, Eye];
  brows: [[number, number, number], [number, number, number]];
  cheek: Point;
  beak: { p: Point[]; mid?: Point[]; bot?: Point[] };
  wingA?: Part;
  wingB?: Part;
  tail?: Part;
}

export const POSES: Record<AonArt, Picture> = {
  idle: {
    w: 309,
    h: 406,
    foot: [175, 392],
    hip: 335,
    body: [185, 270],
    s: 1,
    head: { c: [182, 140], r: [62, 62], n: [190, 198], d: [0, 1], m: [-15, 25] },
    crest: {
      o: [172, 125],
      axis: -160,
      r: [40, 72],
      p: [
        [30, 60],
        [60, -5],
        [140, -5],
        [190, 20],
        [194, 84],
        [165, 82],
        [140, 95],
        [122, 125],
        [118, 150],
        [90, 172],
        [38, 150],
      ],
    },
    eyes: [
      { c: [165, 143], r: [21, 16], a: 0, i: [159, 143], ir: 14 },
      { c: [225, 121], r: [9.5, 15.5], a: -0.1, i: [223, 121], ir: 11 },
    ],
    brows: [
      [155, 113, 20],
      [214, 94, 11],
    ],
    cheek: [153, 172],
    beak: {
      p: [
        [194, 157],
        [212, 136],
        [250, 140],
        [285, 155],
        [307, 184],
        [270, 169],
        [212, 165],
      ],
      mid: [
        [194, 157],
        [210, 157.5],
        [228, 157],
        [250, 156],
        [270, 161],
        [290, 171.5],
        [302, 181],
      ],
      bot: [
        [194, 158],
        [210, 163],
        [228, 161.5],
        [250, 161],
        [270, 166],
        [290, 176],
        [302, 182],
      ],
    },
    wingA: {
      o: [160, 235],
      r: [20, 120],
      p: [
        [172, 225],
        [180, 250],
        [160, 290],
        [120, 318],
        [50, 345],
        [60, 320],
        [100, 250],
        [130, 222],
      ],
    },
    tail: {
      o: [100, 330],
      r: [5, 70],
      p: [
        [0, 395],
        [55, 335],
        [110, 340],
        [100, 358],
        [60, 392],
      ],
    },
  },
  listening: {
    w: 415,
    h: 335,
    foot: [195, 322],
    hip: 272,
    body: [180, 215],
    s: 1,
    head: { c: [275, 140], r: [62, 58], n: [225, 180], d: [-0.6, 0.8], m: [-18, 26] },
    crest: {
      o: [272, 125],
      axis: -160,
      r: [40, 72],
      p: [
        [140, 60],
        [160, 10],
        [210, -5],
        [290, 0],
        [322, 40],
        [317, 92],
        [280, 90],
        [245, 98],
        [222, 120],
        [215, 146],
        [180, 146],
        [145, 110],
      ],
    },
    eyes: [
      { c: [275, 141], r: [20, 16], a: 0, i: [283, 141], ir: 13 },
      { c: [331.5, 130], r: [6.5, 15], a: -0.05, i: [331, 130], ir: 9 },
    ],
    brows: [
      [271, 112, 20],
      [326, 103, 9],
    ],
    cheek: [258, 170],
    beak: {
      p: [
        [300, 161],
        [318, 145],
        [350, 150],
        [390, 172],
        [412, 198],
        [370, 175],
        [325, 172],
      ],
    },
    wingA: {
      o: [195, 190],
      r: [20, 130],
      p: [
        [170, 155],
        [205, 180],
        [198, 215],
        [160, 238],
        [40, 245],
        [60, 215],
        [120, 175],
      ],
    },
    tail: {
      o: [110, 245],
      r: [5, 80],
      p: [
        [0, 300],
        [55, 250],
        [118, 252],
        [95, 288],
        [55, 308],
      ],
    },
  },
  thinking: {
    w: 281,
    h: 390,
    foot: [155, 375],
    hip: 325,
    body: [155, 265],
    s: 1.02,
    head: { c: [155, 118], r: [62, 60], n: [165, 182], d: [0, 1], m: [-15, 25] },
    crest: {
      o: [150, 110],
      axis: -170,
      r: [40, 72],
      p: [
        [-5, 60],
        [40, 15],
        [100, -5],
        [150, 12],
        [166, 62],
        [140, 62],
        [115, 80],
        [98, 105],
        [96, 145],
        [60, 172],
        [10, 150],
      ],
    },
    eyes: [
      { c: [143, 117], r: [20, 16], a: 0.1, i: [149, 114], ir: 13 },
      { c: [201, 94], r: [8, 14], a: -0.3, i: [202, 95], ir: 10 },
    ],
    brows: [
      [131, 90, 20],
      [189, 72, 10],
    ],
    cheek: [125, 147],
    beak: {
      p: [
        [170, 130],
        [187, 108],
        [230, 102],
        [270, 112],
        [225, 119],
        [195, 134],
      ],
    },
    wingB: {
      o: [258, 272],
      r: [45, 140],
      p: [
        [185, 135],
        [215, 130],
        [262, 190],
        [280, 250],
        [255, 310],
        [215, 300],
        [190, 230],
        [180, 180],
      ],
    },
    tail: {
      o: [105, 325],
      r: [5, 60],
      p: [
        [30, 378],
        [72, 330],
        [128, 340],
        [110, 375],
      ],
    },
  },
  searching: {
    w: 458,
    h: 349,
    foot: [230, 345],
    hip: 400,
    body: [250, 230],
    s: 0.95,
    air: 1,
    head: { c: [300, 125], r: [55, 48], n: [285, 176], d: [-0.3, 0.95], m: [-14, 22] },
    crest: {
      o: [300, 125],
      axis: -165,
      r: [36, 64],
      p: [
        [185, 50],
        [215, 15],
        [300, 15],
        [330, 55],
        [333, 84],
        [300, 80],
        [270, 92],
        [250, 110],
        [245, 132],
        [205, 125],
      ],
    },
    eyes: [
      { c: [300, 120], r: [18, 14], a: 0, i: [306, 121], ir: 12 },
      { c: [352, 124], r: [5, 12], a: 0, i: [352, 124], ir: 8 },
    ],
    brows: [
      [300, 95, 17],
      [348, 100, 7],
    ],
    cheek: [283, 146],
    beak: {
      p: [
        [318, 141],
        [335, 130],
        [370, 138],
        [400, 160],
        [412, 180],
        [380, 162],
        [340, 153],
      ],
    },
    wingA: {
      o: [232, 188],
      r: [12, 150],
      p: [
        [-8, -8],
        [60, -4],
        [180, 92],
        [242, 165],
        [236, 192],
        [200, 226],
        [165, 248],
        [125, 258],
        [40, 230],
        [-8, 70],
      ],
    },
    wingB: {
      o: [318, 192],
      r: [12, 120],
      p: [
        [314, 186],
        [350, 162],
        [395, 150],
        [455, 138],
        [460, 190],
        [390, 262],
        [310, 282],
        [276, 272],
        [300, 240],
      ],
    },
    tail: {
      o: [180, 262],
      r: [5, 90],
      p: [
        [70, 295],
        [160, 246],
        [190, 278],
        [140, 325],
        [80, 315],
      ],
    },
  },
  success: {
    w: 337,
    h: 385,
    foot: [190, 380],
    hip: 420,
    body: [200, 265],
    s: 0.98,
    air: 1,
    head: { c: [180, 140], r: [62, 55], n: [200, 192], d: [0, 1], m: [-15, 22] },
    crest: {
      o: [180, 130],
      axis: -120,
      r: [40, 70],
      p: [
        [35, 60],
        [80, 8],
        [200, -6],
        [252, 25],
        [252, 80],
        [222, 95],
        [200, 86],
        [160, 90],
        [130, 115],
        [122, 150],
        [90, 172],
        [45, 140],
      ],
    },
    eyes: [
      { c: [0, 0], r: [1, 1], a: 0, i: [0, 0], ir: 1 },
      { c: [229, 118], r: [7, 11], a: 0, i: [229, 118], ir: 8 },
    ],
    brows: [
      [162, 112, 22],
      [218, 97, 9],
    ],
    cheek: [160, 162],
    beak: {
      p: [
        [197, 148],
        [215, 133],
        [250, 117],
        [288, 124],
        [262, 162],
        [215, 158],
      ],
    },
    wingA: {
      o: [160, 215],
      r: [12, 130],
      p: [
        [-5, 150],
        [50, 148],
        [100, 188],
        [160, 204],
        [163, 240],
        [142, 286],
        [108, 305],
        [52, 300],
        [-5, 225],
      ],
    },
    wingB: {
      o: [240, 212],
      r: [8, 90],
      p: [
        [240, 203],
        [290, 162],
        [325, 138],
        [340, 165],
        [315, 235],
        [270, 286],
        [250, 284],
        [254, 235],
      ],
    },
    tail: {
      o: [135, 310],
      r: [5, 90],
      p: [
        [25, 345],
        [105, 302],
        [145, 325],
        [95, 378],
        [40, 362],
      ],
    },
  },
  sleeping: {
    w: 355,
    h: 339,
    foot: [215, 325],
    hip: 318,
    body: [230, 230],
    s: 0.98,
    head: { c: [215, 130], r: [75, 55], n: [250, 165], d: [0.3, 0.95], m: [-30, 20] },
    crest: {
      o: [215, 125],
      axis: -20,
      r: [45, 90],
      p: [
        [160, 90],
        [185, 30],
        [250, -5],
        [352, 28],
        [358, 110],
        [320, 126],
        [290, 118],
        [265, 90],
        [230, 80],
        [195, 80],
      ],
    },
    eyes: [
      { c: [0, 0], r: [1, 1], a: 0, i: [0, 0], ir: 1 },
      { c: [0, 0], r: [1, 1], a: 0, i: [0, 0], ir: 1 },
    ],
    brows: [
      [210, 115, 18],
      [0, 0, 1],
    ],
    cheek: [235, 165],
    beak: {
      p: [
        [200, 168],
        [160, 166],
        [120, 240],
        [150, 215],
      ],
    },
  },
};

/** Every moving part: its rest value, springs per second, damping. */
const PARAMS = {
  crest: [0.96, 3, 0.5],
  crestLen: [0, 3, 0.5],
  ripple: [0, 2, 1],
  headRot: [0, 2, 0.62],
  headX: [0, 2, 0.75],
  headY: [0, 2.2, 0.7],
  turnX: [0, 2.2, 0.8],
  turnY: [0, 2.2, 0.8],
  browA: [0, 4, 0.7],
  browB: [0, 4, 0.7],
  tiltA: [0, 4, 0.7],
  tiltB: [0, 4, 0.7],
  lidA: [0, 7, 1],
  lidB: [0, 7, 1],
  low: [0, 5, 0.9],
  lidTilt: [0, 4, 1],
  lowA: [0, 7, 1],
  wide: [0, 4, 0.55],
  pupil: [1, 2.5, 0.8],
  gazeX: [0, 7, 0.9],
  gazeY: [0, 7, 0.9],
  beakRot: [0, 5, 0.7],
  beakOpen: [0, 9, 0.8],
  blush: [0, 1.5, 1],
  wingA: [0, 5, 0.7],
  wingB: [0, 5, 0.7],
  foldA: [0, 5, 0.8],
  foldB: [0, 5, 0.8],
  tail: [0, 3, 0.45],
  lean: [0, 2, 0.7],
  crouch: [0, 3, 0.6],
  rot: [0, 2.4, 0.65],
  x: [0, 2.5, 0.8],
  y: [0, 3, 0.7],
  squash: [0, 4.2, 0.38],
  sit: [0, 3.2, 0.55],
  face: [1, 4, 1],
} satisfies Record<string, [rest: number, hz: number, damping: number]>;

type Param = keyof typeof PARAMS;
const KEYS = Object.keys(PARAMS) as Param[];
/** The parts that travel: small on the Calm setting. */
const BIG: ReadonlySet<Param> = new Set<Param>([
  'x',
  'y',
  'rot',
  'wingA',
  'wingB',
  'tail',
  'squash',
  'crouch',
  'lean',
]);
const wave = (t: number, hz: number, ph = 0) => Math.sin((t * hz + ph) * 6.2832);
const beat = (t: number, every: number, len: number) => {
  const u = (t % every) / len;
  return u < 1 ? Math.sin(u * Math.PI) : 0;
};

interface Mood {
  /** The picture he is drawn from. */
  art: AonArt;
  /** Where each part wants to be, `t` seconds into the expression. */
  f: (t: number, bird: AonBird) => Partial<Record<Param, number>>;
  /** Breathes like a sleeper. */
  slow?: boolean;
}

export const MOODS: Record<AonMood, Mood> = {
  calm: {
    art: 'idle',
    f: (t, r) => ({
      crest: 0.96 + r.life.crest * 0.3,
      headRot: r.life.head + wave(t, 0.11) * 0.015,
      turnX: r.life.look * 5,
      gazeX: r.life.look * 4.5,
      gazeY: r.life.lookY * 2.5,
      lidA: 0.06,
      lidB: 0.06,
      tail: r.life.tail,
      wingA: r.life.wing,
    }),
  },
  curious: {
    art: 'idle',
    f: (_t, r) => ({
      crest: 1.04,
      headRot: -0.05 + r.look.y * 0.1 + r.look.x * 0.04,
      turnX: r.look.x * 9,
      turnY: r.look.y * 5,
      gazeX: r.look.x * 5,
      gazeY: r.look.y * 4,
      browA: -3,
      browB: -2.5,
      pupil: 1.12,
      wide: 0.05,
      lean: 4 + r.look.x * 6,
    }),
  },
  hello: {
    art: 'success',
    f: (t) => ({
      crest: 1.04 + wave(t, 1) * 0.02,
      wingB: -0.12 + wave(t, 2.1) * 0.3,
      foldB: 0.04,
      wingA: -0.12,
      headRot: wave(t, 1.05) * 0.05,
      y: -Math.abs(wave(t, 1.05)) * 7,
      blush: 0.5,
      tail: wave(t, 2.1) * 0.1,
      rot: wave(t, 1.05) * 0.02,
    }),
  },
  listen: {
    art: 'listening',
    f: (t, r) => {
      const v = r.voice;
      return {
        crest: 0.97 + v * 0.14,
        crestLen: v * 0.05,
        headRot: 0.035 + wave(t, 0.22) * 0.05 + v * -0.04,
        headX: 5,
        turnX: 3,
        pupil: 1.08,
        browA: -2 - v * 3,
        browB: -2 - v * 2,
        wide: 0.03,
        lean: 7,
        tail: wave(t, 0.5) * 0.04,
        wingA: 0,
      };
    },
  },
  think: {
    art: 'thinking',
    f: (t) => ({
      crest: 0.97 + wave(t, 0.4) * 0.03,
      ripple: 0.03,
      headRot: wave(t, 0.17) * 0.055,
      gazeX: wave(t, 0.23) * 4.5,
      gazeY: -2.5 + wave(t, 0.31) * 1.5,
      lidA: 0.16 + wave(t, 0.23) * 0.08,
      lidB: 0.16,
      browA: wave(t, 0.4) * -3,
      tiltA: -0.08,
      browB: 1.5,
      wingB: Math.max(0, wave(t, 1.5)) * -0.075,
      tail: wave(t, 0.3) * 0.05,
    }),
  },
  search: {
    art: 'searching',
    f: (t) => {
      const f = wave(t, 2.6),
        lag = wave(t, 2.6, -0.16);
      return {
        crest: 0.92,
        ripple: 0.05,
        wingA: f * 0.5 - 0.12,
        foldA: 0.12 + lag * 0.16,
        wingB: f * -0.13,
        foldB: 0.05 + lag * 0.07,
        y: -14 + wave(t, 2.6, 0.28) * 9 + wave(t, 0.4) * 6,
        x: wave(t, 0.33) * 12,
        rot: 0.03 + wave(t, 0.33, 0.2) * 0.05,
        headRot: wave(t, 0.5) * 0.08 - 0.02,
        turnX: wave(t, 0.5) * 5,
        gazeX: wave(t, 0.5, 0.1) * 5 - 1,
        gazeY: 1.5,
        browA: 1.5,
        tail: wave(t, 1.3) * 0.09,
        lidA: 0.08,
        lidB: 0.08,
      };
    },
  },
  talk: {
    art: 'idle',
    f: (t) => {
      const s =
        Math.max(0, wave(t, 3.1) * 0.6 + wave(t, 1.9, 0.3) * 0.5 + 0.15) *
        (wave(t, 0.37) > -0.75 ? 1 : 0);
      return {
        crest: 0.97 + s * 0.05,
        beakOpen: s,
        beakRot: -s * 0.05,
        headRot: wave(t, 0.8) * 0.035 - s * 0.03,
        turnX: wave(t, 0.3) * 6,
        gazeX: wave(t, 0.3, 0.05) * 3.5,
        browA: -1.5 - s * 3,
        browB: -1.5 - s * 2,
        low: 0.18,
        wingA: s * 0.05,
        blush: 0.2,
        headY: -s * 2,
      };
    },
  },
  found: {
    art: 'success',
    f: (t) => {
      const h = Math.abs(wave(t, 0.95));
      return {
        crest: 1.1,
        ripple: 0.04,
        y: -h * 30,
        squash: (h - 0.35) * 0.1,
        wingA: -0.05 + wave(t, 1.9, 0.1) * 0.32,
        foldA: 0.05,
        wingB: wave(t, 1.9, 0.1) * -0.3,
        headRot: wave(t, 0.95) * 0.05,
        rot: wave(t, 0.475) * 0.05,
        blush: 0.8,
        tail: wave(t, 1.9) * 0.14,
        browA: -3,
      };
    },
  },
  wink: {
    art: 'idle',
    f: (t) => {
      const w = beat(t + 1.6, 2.6, 0.9);
      return {
        crest: 1.02,
        headRot: 0.06 + w * 0.05,
        headX: 3,
        lidA: Math.min(1, w * 2.4),
        lowA: Math.min(1, w * 2.4),
        browA: 2.5 * w,
        browB: -4,
        lidB: 0,
        low: 0.28,
        blush: 0.5,
        turnX: 5,
        wingA: w * 0.07,
        squash: w * 0.02,
      };
    },
  },
  careful: {
    art: 'idle',
    f: (t) => {
      const k = beat(t, 3, 1.5);
      return {
        crest: 1.06,
        turnX: k * wave(t, 1.2) * 6,
        gazeX: 2 - k * wave(t, 1.2) * 4,
        headRot: 0.06,
        browA: -2.5,
        browB: -1,
        tiltA: -0.12,
        tiltB: 0.1,
        lidA: 0.06,
        lidB: 0.06,
        pupil: 1.06,
        lean: 5,
      };
    },
  },
  surprise: {
    art: 'idle',
    f: (_t) => ({
      crest: 1.14,
      crestLen: 0.05,
      headY: -7,
      headRot: -0.09,
      browA: -7,
      browB: -6,
      wide: 0.09,
      pupil: 0.92,
      beakOpen: 0.4,
      beakRot: -0.03,
      tail: -0.18,
      crouch: -5,
      wingA: 0.1,
    }),
  },
  sorry: {
    art: 'idle',
    f: (t) => ({
      crest: 0.62,
      crestLen: -0.03,
      headRot: 0.17 + wave(t, 0.16) * 0.02,
      headX: 4,
      headY: 7,
      gazeX: 1 + wave(t, 0.12) * 3,
      gazeY: 4,
      lidA: 0.3,
      lidB: 0.3,
      lidTilt: -0.38,
      browA: -2.5,
      browB: -3,
      tiltA: -0.3,
      tiltB: 0.25,
      pupil: 1.15,
      tail: 0.14,
      crouch: 6,
      turnY: 3,
    }),
  },
  sleepy: {
    art: 'idle',
    f: (t) => {
      const n = Math.pow((wave(t, 0.22) + 1) / 2, 2);
      return {
        crest: 0.7,
        headRot: 0.04 + n * 0.15,
        headY: 2 + n * 7,
        lidA: 0.5 + n * 0.36,
        lidB: 0.5 + n * 0.36,
        browA: 1.5 - n * 3,
        tail: 0.1,
        crouch: 4 + n * 3,
        beakOpen: beat(t + 3, 9, 1.7) * 0.9,
        gazeY: 3,
      };
    },
  },
  hop: {
    art: 'idle',
    f: () => ({ crest: 0.98, wingA: 0.05, headRot: -0.04, browA: -2, browB: -2, gazeX: 3 }),
  },
  peek: {
    art: 'idle',
    f: (t) => ({
      crest: 1,
      headRot: wave(t, 0.6) * 0.04,
      gazeX: wave(t, 0.9) * 4,
      browA: -3,
      browB: -3,
      wide: 0.04,
    }),
  },
  // Under a hand: a start, then he melts into it, leans to where he is stroked and fluffs up with every stroke.
  touch: {
    art: 'idle',
    f: (t, r) => {
      const s = r.stroke,
        m = Math.min(1, Math.max(0, (t - 0.28) / 0.4)),
        x = r.look.x,
        y = r.look.y;
      return {
        crest: 1.08 - m * (y < 0 ? 0.16 : 0.08) + s * (0.16 + wave(t, 3.4) * 0.1),
        crestLen: s * 0.05,
        ripple: s * 0.1,
        headRot: x * 0.13 * m + wave(t, 0.7) * 0.03,
        headX: x * 7 * m,
        headY: m * (3 - y * 3),
        turnX: x * 7,
        turnY: y * 3,
        lidA: m,
        lidB: m,
        low: m * 0.3,
        lidTilt: -0.2 * m,
        wide: 0.13 * (1 - m),
        browA: -4 + m,
        browB: -4 + m,
        blush: m,
        wingA: s * (0.1 + wave(t, 5) * 0.12),
        foldA: s * 0.04,
        tail: wave(t, 2.3) * (0.05 + s * 0.16),
        lean: x * 11 * m,
        squash: s * wave(t, 5) * 0.018 - m * 0.025,
        beakOpen: beat(t, 1.9, 0.3) * m * 0.5,
      };
    },
  },
  sleep: {
    art: 'sleeping',
    slow: true,
    f: (t) => ({
      crest: 0.98 + wave(t, 0.2) * 0.02,
      headRot: wave(t, 0.2, -0.1) * 0.02,
      blush: 0.35,
    }),
  },
};

const VS = `
attribute vec2 aP; attribute vec4 aW; attribute vec2 aV; attribute float aO;
uniform vec4 uHead, uNeck, uCrest, uA, uB, uTail, uBody, uFoot, uPlace; uniform vec2 uTurn, uHm, uHinge, uSize;
uniform float uHr, uBeak, uOpen, uBreath, uCr, uLean, uRot, uSq, uT; uniform vec3 uBr0, uBr1; uniform vec4 uBrv; uniform vec4 uStage;
varying vec2 vP; varying float vO;
vec2 rt(vec2 v,float a){float c=cos(a),s=sin(a);return vec2(v.x*c-v.y*s,v.x*s+v.y*c);}
void main(){ vP=aP; vO=aO; vec2 q=aP, p=aP;
  vec2 b=p-uBr0.xy; float w=exp(-dot(b,b)/(uBr0.z*uBr0.z))*step(0.,uBr0.z-1.5); q.y+=w*(uBrv.x+uBrv.z*b.x);
  b=p-uBr1.xy; w=exp(-dot(b,b)/(uBr1.z*uBr1.z))*step(0.,uBr1.z-1.5); q.y+=w*(uBrv.y+uBrv.w*b.x);
  vec2 e=(p-uHead.xy)/uHead.zw; float d=max(sqrt(max(0.,1.-dot(e,e))),aV.y*.95); q+=uTurn*d;
  q=uHinge+rt(q-uHinge,uBeak*aV.y+uOpen*step(.5,aO))-(q-uHinge)*.13*step(.5,aO);
  vec2 v=q-uCrest.xy; float a=atan(rt(v,-uCrest.z).y,rt(v,-uCrest.z).x);
  q=uCrest.xy+rt(v,(a*(uCrest.w-1.)+uTurn.x*.012+uBrv.x*.0)*aW.y)*(1.+aW.y*uStage.w);
  q+=aW.y*uStage.z*24.*vec2(sin(a*4.+uT*9.),cos(a*4.+uT*9.));
  q=uNeck.xy+rt(q-uNeck.xy,uHr*aW.x)+uHm*aW.x;
  v=q-uA.xy; q=uA.xy+rt(v*(1.-uA.w*aW.z),uA.z*aW.z);
  v=q-uB.xy; q=uB.xy+rt(v*(1.-uB.w*aW.w),uB.z*aW.w);
  v=q-uTail.xy; q=uTail.xy+rt(v,uTail.z*aV.x);
  b=(p-uBody.xy)/uBody.zw; w=exp(-dot(b,b)); q.x+=(p.x-uBody.x)*uBreath*w; 
  float up=clamp((uFoot.y-p.y)/max(1.,uFoot.y-uFoot.z),0.,1.);
  float hi=clamp((uFoot.z-p.y)/200.,0.,1.2);
  q.y+=uCr*up-uBreath*70.*hi*uFoot.w; q.x+=uLean*hi*hi*1.6;
  v=q-uFoot.xy; v=vec2(v.x*(1.-uSq*.8),v.y*(1.+uSq)); v.y+=uFoot.w<.5?150.:0.; v=rt(v,uRot); v.y-=uFoot.w<.5?150.:0.;
  v=v*uPlace.z+uPlace.xy;
  gl_Position=vec4((v-uStage.xy)/280.*vec2(1.,-1.)+vec2(-1.,1.),0.,1.); }`;
const FS = `precision highp float; varying vec2 vP; varying float vO;
uniform sampler2D uTex; uniform vec2 uSize; uniform float uMode, uAlpha; uniform vec4 uE0,uE1; uniform vec4 uI0,uI1; uniform vec4 uL0,uL1; uniform vec4 uG; uniform vec3 uCheek; uniform vec3 uLash;
vec4 T(vec2 p){return texture2D(uTex,p/uSize,-.6);}
vec2 rt(vec2 v,float a){float c=cos(a),s=sin(a);return vec2(v.x*c-v.y*s,v.x*s+v.y*c);}
vec4 eye(vec4 col,vec4 E,vec4 I,vec4 L){ if(E.z<2.)return col;
  vec2 e=rt(vP-E.xy,-I.w)/E.zw; float l=length(e); if(l>1.7)return col;
  vec2 s=vP; s=E.xy+(s-E.xy)/(1.+uG.w*(1.-smoothstep(.95,1.65,l)));
  vec2 e2=rt(s-E.xy,-I.w)/E.zw; float l2=length(e2);
  s-=uG.xy*L.w*(1.-smoothstep(.4,1.,l2));
  vec2 k=(s-I.xy)/I.z; s=I.xy+(s-I.xy)*mix(1./uG.z,1.,smoothstep(.35,1.05,length(k)));
  if(l<1.65)col=T(s);
  float px=1./min(E.z,E.w), x=clamp(e.x,-1.,1.), c=sqrt(max(0.,1.-x*x)), in1=1.-smoothstep(1.12,1.24,l);
  if(L.x>.02||L.y>.02){ float yb=c*mix(1.2,-.5,L.y), y=-c*mix(1.2,-.86,L.x)+L.z*x*.5*step(.02,L.x), sil=T(vP).a; y=min(y,yb);
    vec2 up=L.w>.9?vec2(e.x*.55,-1.42):vec2(e.x*.15-1.75,e.y*.3-.3), dn=L.w>.9?vec2(e.x*.55,1.45):up;
    vec4 skin=T(E.xy+rt(up*E.zw,I.w)); skin.rgb*=.93+.1*smoothstep(1.,-.6,e.y-y*.5);
    col=mix(col,skin*sil,(1.-smoothstep(-px,px,e.y-y))*in1*step(.02,L.x));
    skin=T(E.xy+rt(dn*E.zw,I.w)); col=mix(col,skin*sil,smoothstep(-px,px,e.y-yb)*in1*step(.02,L.y));
    float w=.07+.05*L.x, end=(1.-smoothstep(.95,1.1,abs(e.x)))*step(l,1.35)*sil;
    col=mix(col,vec4(uLash,1.),(1.-smoothstep(w,w+1.6*px,abs(e.y-y)))*end*smoothstep(.02,.12,L.x)); }
  return col; }
void main(){ 
  if(uMode>1.5){ gl_FragColor=vec4(mix(vec3(.30,.08,.07),vec3(.78,.30,.25),vO),1.)*uAlpha; return; }
  vec4 col=T(vP);
  if(uMode<.5){ col=eye(col,uE0,uI0,uL0); col=eye(col,uE1,uI1,uL1);
    vec2 c=(vP-uCheek.xy)/vec2(24.,15.); col.rgb=mix(col.rgb,vec3(.93,.30,.17)*col.a,exp(-dot(c,c)*1.6)*uCheek.z*.5*step(.55,col.r)); }
  else col=vec4(col.rgb*.8,col.a);
  gl_FragColor=col*uAlpha; }`;

/** Distance to a polygon's edge, positive inside. */
function polyDist(p: Point, poly: Point[]) {
  let d = 1e9;
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [ax, ay] = poly[i]!;
    const [bx, by] = poly[j]!;
    const ex = bx - ax,
      ey = by - ay,
      wx = p[0] - ax,
      wy = p[1] - ay;
    const u = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey)));
    const dx = wx - ex * u,
      dy = wy - ey * u;
    d = Math.min(d, dx * dx + dy * dy);
    if (ay > p[1] !== by > p[1] && p[0] < ((bx - ax) * (p[1] - ay)) / (by - ay) + ax)
      inside = !inside;
  }
  return Math.sqrt(d) * (inside ? 1 : -1);
}

const smooth = (a: number, b: number, x: number) => {
  const u = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

/** A part that touches the picture's border reaches past it, so its tips never smear. */
const bleed = (part: Part, P: Picture): Point[] =>
  part.p.map(([x, y]) => [
    x <= 2 ? -60 : x >= P.w - 8 ? P.w + 60 : x,
    y <= 2 ? -60 : y >= P.h - 6 ? P.h + 60 : y,
  ]);

/** How strongly each part pulls one mesh point: head, crest, near wing, far wing, tail, beak. */
function weigher(P: Picture) {
  const soft = (part: Part | undefined, feather: number) => {
    if (!part) return () => 0;
    const poly = bleed(part, P);
    return (p: Point) => smooth(-feather, feather * 0.4, polyDist(p, poly));
  };
  const ramp = (part: Part | undefined, feather: number) => {
    const inside = soft(part, feather);
    return (p: Point) =>
      part
        ? inside(p) * smooth(part.r[0], part.r[1], Math.hypot(p[0] - part.o[0], p[1] - part.o[1]))
        : 0;
  };
  const wing = P.air ? 7 : 4;
  const crest = ramp(P.crest, 13),
    wingA = ramp(P.wingA, wing),
    wingB = ramp(P.wingB, wing),
    tail = ramp(P.tail, 8);
  const overA = P.air ? soft(P.wingA, 6) : () => 0;
  const overB = soft(P.wingB, 5);
  const H = P.head;
  return (p: Point) => {
    const beak = smooth(-9, 1, polyDist(p, P.beak.p));
    const head = 1 - smooth(H.m[0], H.m[1], (p[0] - H.n[0]) * H.d[0] + (p[1] - H.n[1]) * H.d[1]);
    return [
      Math.max(head * (1 - Math.max(overA(p), overB(p))), beak),
      crest(p),
      wingA(p) * (1 - beak),
      wingB(p) * (1 - beak),
      tail(p),
      beak,
    ];
  };
}

interface Mesh {
  vertices: WebGLBuffer;
  indices: WebGLBuffer;
  texture: WebGLTexture;
  main: number;
  mouth: number;
  beak: number;
}

/** The one drawing surface all birds on the page share; each is copied from it onto its own small canvas. */
export class AonStage {
  readonly canvas = document.createElement('canvas');
  private readonly gl: WebGLRenderingContext;
  private readonly program: WebGLProgram;
  private readonly uniforms: Record<string, WebGLUniformLocation | null> = {};
  private readonly meshes: Partial<Record<AonArt, Mesh>> = {};

  constructor(private readonly images: Record<AonArt, HTMLImageElement>) {
    const gl = this.canvas.getContext('webgl', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
    });
    if (!gl) throw new Error('no webgl');
    this.gl = gl;
    const program = gl.createProgram() as WebGLProgram;
    for (const [type, source] of [
      [gl.VERTEX_SHADER, VS],
      [gl.FRAGMENT_SHADER, FS],
    ] as const) {
      const shader = gl.createShader(type) as WebGLShader;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('aon shader');
    gl.useProgram(program);
    this.program = program;
    for (let i = 0; i < gl.getProgramParameter(program, gl.ACTIVE_UNIFORMS); i++) {
      const name = gl.getActiveUniform(program, i)?.name;
      if (name) this.uniforms[name] = gl.getUniformLocation(program, name);
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  /** Builds one picture's mesh (tens of milliseconds on an old PC), so it can be done ahead, one at a time. */
  mesh(art: AonArt): Mesh {
    const ready = this.meshes[art];
    if (ready) return ready;
    const gl = this.gl;
    const P = POSES[art];
    const N = 40;
    const V: number[] = [];
    const I: number[] = [];
    const weights = weigher(P);
    const add = (x: number, y: number) => V.push(x, y, ...weights([x, y]), 0);
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) add((P.w * i) / N, (P.h * j) / N);
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const a = j * (N + 1) + i;
        const b = a + N + 1;
        I.push(a, a + 1, b, b, a + 1, b + 1);
      }
    const main = I.length;
    let mouth = 0;
    let beak = 0;
    if (P.beak.mid && P.beak.bot) {
      const point = ([x, y]: Point, open: number) => {
        V.push(x, y, 1, 0, 0, 0, 0, 1, open);
        return V.length / 9 - 1;
      };
      const strip = (A: Point[], B: Point[], openA: number, openB: number, n: number) => {
        const from = I.length;
        let pa = 0;
        let pb = 0;
        for (let i = 0; i < n; i++) {
          const a = point(A[i]!, openA);
          const b = point(B[i]!, openB === 1 && openA === 0 && i === n - 1 ? 0 : openB);
          if (i) I.push(pa, a, pb, pb, a, b);
          pa = a;
          pb = b;
        }
        return I.length - from;
      };
      mouth = strip(P.beak.mid, P.beak.mid, 0, 1, 6);
      beak = strip(P.beak.mid, P.beak.bot, 1, 1, P.beak.mid.length);
    }
    const vertices = gl.createBuffer() as WebGLBuffer;
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(V), gl.STATIC_DRAW);
    const indices = gl.createBuffer() as WebGLBuffer;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(I), gl.STATIC_DRAW);
    const texture = gl.createTexture() as WebGLTexture;
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    // A power-of-two copy: WebGL 1 smooths small sizes only then.
    const copy = document.createElement('canvas');
    copy.width = copy.height = 1024;
    const x = copy.getContext('2d') as CanvasRenderingContext2D;
    x.imageSmoothingQuality = 'high';
    x.drawImage(this.images[art], 0, 0, 1024, 1024);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, copy);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return (this.meshes[art] = { vertices, indices, texture, main, mouth, beak });
  }

  /** Draws the bird `size` pixels square in the top left corner of the stage. */
  draw(bird: AonBird, size: number) {
    const gl = this.gl;
    if (this.canvas.width < size || this.canvas.height < size)
      this.canvas.width = this.canvas.height = size;
    gl.viewport(0, this.canvas.height - size, size, size);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const [from, u] = bird.fade;
    if (u < 1) this.picture(bird, from, 1 - u * u);
    this.picture(bird, bird.art, u < 1 ? Math.sqrt(u) : 1);
  }

  /** Waits until the drawing is really done (for timing it). */
  finish() {
    this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, new Uint8Array(4));
  }

  private uniform(name: string, x = 0, y?: number, z?: number, w?: number) {
    const at = this.uniforms[name];
    if (!at) return;
    const gl = this.gl;
    if (y === undefined) gl.uniform1f(at, x);
    else if (z === undefined) gl.uniform2f(at, x, y);
    else if (w === undefined) gl.uniform3f(at, x, y, z);
    else gl.uniform4f(at, x, y, z, w);
  }

  private picture(bird: AonBird, art: AonArt, alpha: number) {
    const gl = this.gl;
    const M = this.mesh(art);
    const P = POSES[art];
    const p = bird.now;
    const RAD = Math.PI / 180;
    const blink = Math.sin(Math.min(1, bird.blink) * Math.PI) ** 0.6 || 0;
    gl.bindBuffer(gl.ARRAY_BUFFER, M.vertices);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, M.indices);
    gl.bindTexture(gl.TEXTURE_2D, M.texture);
    let offset = 0;
    for (const [name, size] of [
      ['aP', 2],
      ['aW', 4],
      ['aV', 2],
      ['aO', 1],
    ] as const) {
      const at = gl.getAttribLocation(this.program, name);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, gl.FLOAT, false, 36, offset);
      offset += size * 4;
    }
    const set = this.uniform.bind(this);
    const none: Point = [0, 0];
    const H = P.head,
      C = P.crest;
    set('uSize', P.w, P.h);
    set('uHead', ...H.c, ...H.r);
    set('uNeck', ...H.n, 0, 0);
    set('uCrest', ...C.o, C.axis * RAD, art === 'success' ? 0.9 + p.crest * 0.1 : p.crest);
    set('uA', ...(P.wingA?.o ?? none), p.wingA, p.foldA);
    set('uB', ...(P.wingB?.o ?? none), p.wingB, p.foldB);
    set('uTail', ...(P.tail?.o ?? none), p.tail, 0);
    set('uBody', ...P.body, 75, 80);
    set('uFoot', ...P.foot, P.hip, P.air ? 0 : 1);
    set('uPlace', 230 + p.x, 436 + p.y - (P.air ? 34 : 0), P.s, 0);
    set('uTurn', p.turnX, p.turnY);
    set('uHm', p.headX, p.headY);
    set('uHinge', ...P.beak.p[0]!);
    set('uHr', p.headRot);
    set('uBeak', p.beakRot);
    set('uOpen', Math.max(0, p.beakOpen) * 0.3);
    set('uBreath', bird.breath);
    set('uCr', p.crouch);
    set('uLean', p.lean);
    set('uRot', p.rot);
    set('uSq', p.squash);
    set('uT', bird.time);
    set('uBr0', ...P.brows[0]);
    set('uBr1', ...P.brows[1]);
    set('uBrv', p.browA + blink * 1.5, p.browB + blink * 1.5, p.tiltA, p.tiltB);
    set('uStage', -50, -100, p.ripple, p.crestLen);
    const [near, far] = P.eyes;
    const lid = (x: number) => Math.max(0, Math.min(1, Math.max(x, blink)));
    set('uE0', ...near.c, ...near.r);
    set('uE1', ...far.c, ...far.r);
    set('uI0', ...near.i, near.ir, near.a);
    set('uI1', ...far.i, far.ir, far.a);
    set('uL0', lid(p.lidA), Math.max(0, p.low, p.lowA), p.lidTilt, 1);
    set('uL1', lid(p.lidB), Math.max(0, p.low), -p.lidTilt, 0.62);
    set('uG', p.gazeX, p.gazeY, p.pupil, p.wide);
    set('uCheek', ...P.cheek, Math.max(0, p.blush));
    set('uLash', 0.09, 0.065, 0.055);
    set('uAlpha', alpha);
    set('uMode', 0);
    gl.drawElements(gl.TRIANGLES, M.main, gl.UNSIGNED_SHORT, 0);
    if (M.beak && p.beakOpen > 0.02) {
      set('uMode', 2);
      gl.drawElements(gl.TRIANGLES, M.mouth, gl.UNSIGNED_SHORT, M.main * 2);
      set('uMode', 1);
      gl.drawElements(gl.TRIANGLES, M.beak, gl.UNSIGNED_SHORT, (M.main + M.mouth) * 2);
    }
  }
}

/** Seconds a bird takes to come to rest before he is frozen. */
const SETTLE = 0.9;

/** One bird's body: where every part is now, and where the expression wants it. */
export class AonBird {
  readonly now = Object.fromEntries(KEYS.map((k) => [k, PARAMS[k][0]])) as Record<Param, number>;
  private readonly speed = Object.fromEntries(KEYS.map((k) => [k, 0])) as Record<Param, number>;
  /** The little things he does by himself: a glance, a tilt, a flick of the tail. */
  readonly life = { crest: 0, head: 0, look: 0, lookY: 0, tail: 0, wing: 0 };
  /** Where he looks while curious, -1..1 each way. */
  readonly look = { x: 0, y: 0 };
  aim: Point = [0, 0];
  /** He sits on the edge of something: no shadow under him. */
  sitting = false;
  /** Looks to the left. */
  flip = false;
  /** How loud the person is, 0..1; it falls back by itself. */
  voice = 0;
  /** How much he is being stroked, 0..1; it falls back by itself. */
  stroke = 0;
  blink = 0;
  art: AonArt;
  time = 0;
  private clock = 0;
  private since = 0;
  private restFor = 0;
  private nextBlink = 1.5;
  private nextAct = 2.5;
  private swap: { from: AonArt; to: AonArt; at: number; done: boolean } | null = null;

  constructor(
    public mood: AonMood,
    private seed: number,
  ) {
    this.art = MOODS[mood].art;
  }

  private random() {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  set(mood: AonMood) {
    if (mood === this.mood) return;
    this.mood = mood;
    this.since = this.time;
    this.restFor = 0;
    const to = MOODS[mood].art;
    if (to !== (this.swap?.to ?? this.art))
      this.swap = { from: this.art, to, at: this.time, done: false };
    else {
      this.speed.squash += 0.9;
      this.blink = 1;
    }
    if (mood === 'touch') {
      this.speed.squash -= 1.8;
      this.speed.crest += 6;
      this.speed.tail -= 3;
    }
  }

  /** Tapped: he hops. */
  hop() {
    this.speed.squash -= 2.6;
    this.speed.crest += 7;
    this.speed.y -= 170;
    this.blink = 1;
  }

  /** Something is asked of him: he moves again, also while someone is billing. */
  stir() {
    this.restFor = 0;
  }

  /** Turns around the way birds do, with a tiny jump. */
  turn() {
    this.stir();
    this.speed.y -= 130;
    this.speed.squash -= 1.2;
    this.blink = 1;
  }

  /** Comes down on something: he dips, his crest springs up and his tail balances him. */
  land() {
    this.speed.squash -= 2.2;
    this.speed.crest += 5;
    this.speed.tail -= 5;
    this.blink = 1;
  }

  /**
   * Moves him on by `dt` seconds. `rest`: someone is billing, so he comes to rest and only blinks. `calm`: small
   * movements only. Returns whether he looks any different, so a bird at rest costs nothing.
   */
  step(dt: number, { rest = false, calm = false } = {}): boolean {
    const L = this.life;
    this.clock += dt;
    if (this.clock > this.nextBlink) {
      this.blink = 1;
      this.nextBlink = this.clock + (this.random() < 0.22 ? 0.28 : 2.2 + this.random() * 3.6);
    }
    const blinking = this.blink > 0;
    this.blink = Math.max(0, this.blink - dt * 6.2);
    if (rest && this.restFor > SETTLE) return blinking;
    this.restFor = rest ? this.restFor + dt : 0;

    this.time += dt;
    const t = this.time;
    const toward = Math.min(1, dt * 9);
    this.look.x += (this.aim[0] - this.look.x) * toward;
    this.look.y += (this.aim[1] - this.look.y) * toward;
    this.voice *= Math.max(0, 1 - dt * 3.5);
    this.stroke *= Math.max(0, 1 - dt * 1.8);
    if (rest) L.look = L.lookY = L.tail = L.wing = L.head = L.crest = 0;
    else if (t > this.nextAct) {
      const a = this.random();
      L.look = L.lookY = L.tail = L.wing = L.head = L.crest = 0;
      if (a < 0.3) {
        L.look = this.random() * 2 - 1;
        L.lookY = this.random() * 1.4 - 0.7;
      } else if (a < 0.5) {
        L.head = this.random() < 0.5 ? -0.11 : 0.1;
        L.look = 0.4;
      } else if (a < 0.62) {
        L.crest = 0.34;
        L.look = 0.7;
      } else if (a < 0.74) L.tail = -0.2;
      else if (a < 0.84) {
        L.wing = 0.1;
        if (!calm) this.speed.squash += 0.5;
      }
      this.nextAct = t + 1.2 + this.random() * 2.6;
    }

    const goal = MOODS[this.mood].f(t - this.since, this);
    let squeeze = 0;
    if (this.swap) {
      const u = t - this.swap.at;
      if (u < 0.13) squeeze = -0.2;
      else if (!this.swap.done) {
        this.swap.done = true;
        this.art = this.swap.to;
        this.now.squash = -0.16;
        this.speed.squash = 2.1;
        this.speed.crest += 3;
      }
      if (u > 0.24) this.swap = null;
    }
    const n = Math.max(1, Math.ceil(dt / 0.009));
    const h = dt / n;
    for (const k of KEYS) {
      const [atRest, hz, damping] = PARAMS[k];
      let g =
        k === 'sit'
          ? Number(this.sitting)
          : k === 'face'
            ? this.flip
              ? -1
              : 1
            : (goal[k] ?? atRest);
      if (calm && BIG.has(k)) g = atRest + (g - atRest) * 0.3;
      if (k === 'squash') g += squeeze;
      if (k === 'crest') g += Math.max(-0.12, Math.min(0.12, -this.speed.headRot * 0.12));
      if (k === 'tail') g += this.speed.y * 0.0006;
      const w = hz * 6.2832;
      for (let i = 0; i < n; i++) {
        this.speed[k] += (w * w * (g - this.now[k]) - 2 * damping * w * this.speed[k]) * h;
        this.now[k] += this.speed[k] * h;
      }
    }
    return true;
  }

  get breath() {
    return MOODS[this.mood].slow
      ? wave(this.time, 0.2) * 0.035 + 0.02
      : wave(this.time, 0.33) * 0.016;
  }

  /** The picture he is leaving and how far the change is, 0..1. */
  get fade(): [AonArt, number] {
    const S = this.swap;
    return S?.done
      ? [S.from, Math.max(0, Math.min(1, (this.time - S.at - 0.13) / 0.09))]
      : [this.art, 1];
  }

  /** Height above the ground, 0..1, for the soft shadow under his feet. */
  get lift() {
    return Math.min(1, Math.max(0, -this.now.y / 60 + (POSES[this.art].air ? 0.35 : 0)));
  }
}
