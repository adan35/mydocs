import { useEffect, useState } from 'react';
import { dialogs } from '@/app/dialog-store';
import { loadTeams, useTeams, type Team } from '@/app/teams';
import { TeamField } from './TeamField';

/** Picks one of the user's teams and what it may do. */
export function AddTeam({
  file,
  busy,
  label = 'Add',
  onAdd,
  onManaged,
}: {
  /** Whole files are always view-only. */
  file?: boolean;
  busy: boolean;
  label?: string;
  onAdd(team: Team, role: 'view' | 'edit'): void;
  onManaged?(): void;
}) {
  const teams = useTeams((s) => s.teams);
  const [picked, setPicked] = useState('');
  const [role, setRole] = useState<'view' | 'edit'>('edit');
  const [error, setError] = useState('');
  useEffect(() => {
    loadTeams().catch((e: Error) => setError(e.message));
  }, []);
  const manage = async (isNew: boolean) => {
    const before = new Set(teams?.map((t) => t.id));
    await dialogs.teams(isNew);
    // A team made just now is the one they want.
    const made = useTeams.getState().teams?.filter((t) => !before.has(t.id)) ?? [];
    if (made.length === 1) setPicked(made[0]!.id);
    setError('');
    onManaged?.();
  };

  if (!teams)
    return error ? (
      <p role="alert" className="text-caption text-danger">
        {error}
      </p>
    ) : (
      <p className="text-[14px] text-steel">Loading…</p>
    );
  if (!teams.length)
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="min-w-0 flex-1 text-[14px] text-steel">
          Add people to a team once, then share with all of them in one step.
        </p>
        <button type="button" className="btn btn-secondary" onClick={() => void manage(true)}>
          New team
        </button>
      </div>
    );
  // Never guessed among several: the wrong team would get private documents.
  const team = teams.find((t) => t.id === picked) ?? (teams.length === 1 ? teams[0] : undefined);
  return (
    <div className="flex flex-wrap gap-2">
      <TeamField teams={teams} value={team} onPick={setPicked} />
      {!file && (
        <select
          className="input w-auto"
          aria-label="Team role"
          value={role}
          onChange={(e) => setRole(e.target.value as 'view' | 'edit')}
        >
          <option value="edit">Can edit</option>
          <option value="view">Can view</option>
        </select>
      )}
      <button
        type="button"
        className="btn btn-secondary"
        disabled={busy || !team}
        onClick={() => team && onAdd(team, role)}
      >
        {label}
      </button>
      <button type="button" className="btn btn-ghost" onClick={() => void manage(false)}>
        Edit teams
      </button>
    </div>
  );
}
