import { useEffect, useId, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { Team } from '@/app/teams';
import { fuzzyScore } from '../components/fuzzy';

const people = (t: Team) => `${t.members.length} ${t.members.length === 1 ? 'person' : 'people'}`;

/** The chosen team. Clicking it lists the teams, and typing narrows the list. */
export function TeamField({
  teams,
  value,
  onPick,
}: {
  teams: Team[];
  /** Undefined until one is chosen. */
  value: Team | undefined;
  onPick(id: string): void;
}) {
  /** What is typed while the list is open; null when it is closed. */
  const [query, setQuery] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const open = query !== null;
  const found = teams
    .flatMap((team) => {
      const m = fuzzyScore((query ?? '').trim(), team.name);
      return m ? [{ team, score: m.score }] : [];
    })
    .sort((a, b) => b.score - a.score)
    .map((x) => x.team);

  const show = () => {
    if (open) return;
    setQuery('');
    setIndex(Math.max(0, value ? teams.indexOf(value) : 0));
  };
  const pick = (t: Team | undefined) => {
    if (!t) return;
    onPick(t.id);
    setQuery(null);
  };

  // The dialog closes on Escape with a listener of its own, which React's events run after.
  useEffect(() => {
    const el = input.current;
    if (!open || !el) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      setQuery(null);
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [open]);
  useEffect(() => {
    if (open) list.current?.children[index]?.scrollIntoView({ block: 'nearest' });
  }, [open, index]);

  return (
    <div className="w-full">
      <div className="relative">
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label="Team"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={open && found[index] ? `${id}-${index}` : undefined}
          className="input w-full cursor-pointer !pr-9"
          autoComplete="off"
          spellCheck={false}
          placeholder={open ? 'Type to search teams' : 'Choose a team'}
          value={query ?? (value ? `${value.name} · ${people(value)}` : '')}
          onClick={show}
          onBlur={() => setQuery(null)}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (!open) return show();
              const step = e.key === 'ArrowDown' ? 1 : -1;
              setIndex((i) => Math.max(0, Math.min(found.length - 1, i + step)));
            } else if (e.key === 'Enter') {
              e.preventDefault();
              if (open) pick(found[index]);
              else show();
            } else if (!open && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
              // Typing over the chosen team starts a search instead of editing its name.
              e.preventDefault();
              setQuery(e.key.trim());
              setIndex(0);
            }
          }}
        />
        <ChevronDown
          size={16}
          aria-hidden
          className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-steel"
        />
      </div>
      {open && (
        <ul
          ref={list}
          id={`${id}-list`}
          role="listbox"
          aria-label="Teams"
          className="mt-1 max-h-[180px] overflow-y-auto rounded-md border border-hairline bg-canvas p-1"
          // Keeps focus in the field, which would otherwise close the list before the click.
          onMouseDown={(e) => e.preventDefault()}
        >
          {found.map((t, i) => (
            <li
              key={t.id}
              id={`${id}-${i}`}
              role="option"
              aria-selected={i === index}
              data-active={i === index}
              className="menu-item cursor-pointer"
              onMouseMove={() => i !== index && setIndex(i)}
              onClick={() => pick(t)}
            >
              <span className="min-w-0 flex-1 truncate">{t.name}</span>
              <span className="text-caption">{people(t)}</span>
            </li>
          ))}
          {!found.length && (
            <li className="px-2 py-3 text-caption text-steel">No team matches “{query}”.</li>
          )}
        </ul>
      )}
    </div>
  );
}
