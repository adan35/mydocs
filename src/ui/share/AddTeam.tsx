import { useEffect, useState } from 'react';
import { dialogs } from '@/app/dialog-store';
import { loadTeams, useTeams, type Team } from '@/app/teams';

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
    await dialogs.teams(isNew);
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
  const team = teams.find((t) => t.id === picked) ?? teams[0]!;
  return (
    <div className="flex flex-wrap gap-2">
      <select
        className="input w-full"
        aria-label="Team"
        value={team.id}
        onChange={(e) => setPicked(e.target.value)}
      >
        {teams.map((t) => (
          <option key={t.id} value={t.id}>
            {t.name} · {t.members.length} {t.members.length === 1 ? 'person' : 'people'}
          </option>
        ))}
      </select>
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
        disabled={busy}
        onClick={() => onAdd(team, role)}
      >
        {label}
      </button>
      <button type="button" className="btn btn-ghost" onClick={() => void manage(false)}>
        Edit teams
      </button>
    </div>
  );
}
