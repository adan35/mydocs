import { useEffect, useRef, useState } from 'react';
import { showBird, STAGE, useAonMotion, type AonHandle } from './bird-engine';
import type { AonMood } from './bird-rig';
import './bird.css';

const SPARKS = [
  [84, 190],
  [452, 138],
  [492, 286],
  [168, 92],
];
const HEARTS = [
  [150, 150],
  [420, 118],
  [96, 236],
];

/** The bird drawn live, with an expression for what AON is doing. A hand on him strokes him. */
export function LiveHudhud({ mood }: { mood: AonMood }) {
  const motion = useAonMotion();
  const [touched, setTouched] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const bird = useRef<AonHandle | null>(null);
  const now = touched ? 'touch' : mood;
  const first = useRef(now);
  first.current = now;
  useEffect(() => {
    const at = { root: root.current!, canvas: canvas.current!, motion };
    const handle = showBird(at, first.current);
    bird.current = handle;
    return () => handle?.remove();
  }, [motion]);
  useEffect(() => bird.current?.mood(now), [now]);
  const place = { width: `${STAGE * 100}%`, left: `${((1 - STAGE) / 2) * 100}%` };
  return (
    <span
      ref={root}
      className="aon-bird"
      onPointerEnter={() => setTouched(true)}
      onPointerLeave={() => setTouched(false)}
      onPointerDown={() => bird.current?.hop()}
    >
      <canvas ref={canvas} style={place} />
      <svg viewBox="0 0 560 560" className="aon-fx" style={place}>
        <g className="aon-listen">
          <path d="M452 252q14 18 0 38" />
          <path d="M474 236q26 34 0 70" />
          <path d="M497 220q38 50 0 102" />
        </g>
        <g className="aon-think">
          <circle cx="386" cy="176" r="8" />
          <circle cx="412" cy="146" r="13" />
          <circle cx="452" cy="104" r="22" />
        </g>
        <g className="aon-sleep">
          <g>
            <text x="180" y="250">
              z
            </text>
          </g>
          <g>
            <text x="150" y="215">
              z
            </text>
          </g>
          <g>
            <text x="185" y="180">
              Z
            </text>
          </g>
        </g>
        <g className="aon-spark">
          {SPARKS.map(([x, y]) => (
            <path key={x} d={`M${x} ${y! - 24}l6 18 18 6-18 6-6 18-6-18-18-6 18-6z`} />
          ))}
        </g>
        <g className="aon-touch">
          {HEARTS.map(([x, y]) => (
            <path
              key={x}
              d={`M${x} ${y}c-9-22-38-14-30 9 5 14 22 22 30 31 8-9 25-17 30-31 8-23-21-31-30-9z`}
            />
          ))}
        </g>
      </svg>
    </span>
  );
}
