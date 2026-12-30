import type { HudhudState } from '@/app/aon/hudhud';
import { HUDHUD_ART } from '@/app/aon/hudhud-art';
import { useSettings } from '@/app/settings-store';
import { useAonLive, useAonMotion } from './bird-engine';
import type { AonMood } from './bird-rig';
import { LiveHudhud } from './LiveHudhud';

const MOOD: Record<HudhudState, AonMood> = {
  idle: 'calm',
  listening: 'listen',
  thinking: 'think',
  searching: 'search',
  success: 'found',
  sleeping: 'sleep',
};

/**
 * AON's mascot. Decorative: what AON is doing is always also said in words nearby.
 * With `live` he is drawn moving (bird-rig.ts) where the device can; else, and in the small
 * places, he is a picture animated in CSS (`.hudhud`). Both stop under reduced motion.
 */
export function Hudhud({
  state,
  size = 32,
  className = '',
  live = false,
}: {
  state: HudhudState;
  size?: number;
  className?: string;
  /** On the branch in the empty chat. */
  live?: boolean;
}) {
  const shown = useSettings((s) => s.showHudhud);
  const motion = useAonMotion();
  const drawn = useAonLive(live && shown && motion !== 'still');
  if (!shown) return null;
  return (
    <span
      className={`hudhud ${className}`}
      data-state={state}
      data-motion={motion}
      data-testid="hudhud"
      aria-hidden="true"
      style={{ '--hudhud-size': `${size}px` } as React.CSSProperties}
    >
      {drawn ? (
        <LiveHudhud mood={MOOD[state]} />
      ) : (
        <img key={state} src={HUDHUD_ART[state]} alt="" draggable={false} />
      )}
      {!drawn && state === 'thinking' && (
        <span className="hudhud-dots">
          <i />
          <i />
          <i />
        </span>
      )}
      {!drawn && state === 'sleeping' && <span className="hudhud-z">z</span>}
    </span>
  );
}
