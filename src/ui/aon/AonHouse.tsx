import { useState } from 'react';
import {
  Bell,
  CalendarClock,
  FileText,
  ListChecks,
  ListPlus,
  Search,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import type { HudhudState } from '@/app/aon/hudhud';
import { useSettings } from '@/app/settings-store';
import branch from './art/branch.webp';
import house from './art/house.webp';
import { Hudhud } from './Hudhud';
import './house.css';

const ICONS: [RegExp, LucideIcon][] = [
  [/^add /i, ListPlus],
  [/remind/i, Bell],
  [/find/i, Search],
  [/today|first|next|left/i, ListChecks],
  [/due|overdue|plan|week/i, CalendarClock],
  [/summar|document/i, FileText],
];

/** An empty chat: the bird by his house, with the first questions hanging from the branch. */
export function AonHouse({
  mood,
  ideas,
  onIdea,
  children,
}: {
  mood: HudhudState;
  ideas: string[];
  onIdea: (idea: string) => void;
  children?: React.ReactNode;
}) {
  const art = useSettings((s) => s.showHudhud);
  const [hour] = useState(() => new Date().getHours());
  const hello =
    hour < 5 || hour >= 18 ? 'Good evening' : hour < 12 ? 'Good morning' : 'Good afternoon';
  return (
    <div className="aon-home">
      {art && (
        <div className="aon-branch" aria-hidden>
          <div className="aon-house" data-lamp={hour >= 17 || hour < 5 || undefined}>
            <img src={house} alt="" draggable={false} width={505} height={579} />
          </div>
          <img src={branch} alt="" draggable={false} width={1600} height={330} />
          <Hudhud state={mood} className="aon-branch-bird" live />
        </div>
      )}
      {ideas.length > 0 && (
        <ul
          className={art ? 'aon-tags' : 'aon-tags aon-tags-plain'}
          aria-label="Questions to start with"
        >
          {ideas.map((idea) => {
            const Icon = ICONS.find(([re]) => re.test(idea))?.[1] ?? Sparkles;
            return (
              <li key={idea}>
                <button type="button" onClick={() => onIdea(idea)}>
                  <Icon size={16} className="shrink-0 text-primary" aria-hidden />
                  <span>{idea}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="aon-hello">
        <p className="aon-hello-title">{hello}</p>
        {children}
      </div>
    </div>
  );
}
