import { useEffect, useRef, useState } from 'react';
import { PencilLine, Plus, Trash2 } from 'lucide-react';
import { dialogs } from '@/app/dialog-store';
import { parseEmails } from '@/app/share';
import { deleteTeam, loadTeams, saveTeam, useTeams, type Team } from '@/app/teams';
import { Dialog } from '../components/Dialog';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The user's teams: who is in each, and changing that for everything shared with it. */
export function TeamsDialog({ isNew, onClose }: { isNew: boolean; onClose(): void }) {
  const teams = useTeams((s) => s.teams);
  const [editing, setEditing] = useState<Team | 'new' | null>(isNew ? 'new' : null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    loadTeams().catch((e: Error) => setError(e.message));
  }, []);

  if (editing)
    return (
      <TeamForm
        key={editing === 'new' ? 'new' : editing.id}
        team={editing === 'new' ? null : editing}
        // Opened just to make a team: done when it is made.
        onClose={() => (isNew ? onClose() : setEditing(null))}
      />
    );

  const remove = async (t: Team) => {
    if (
      !(await dialogs.confirm({
        title: `Delete ${t.name}?`,
        message: t.documents
          ? `Its people lose access to ${count(t.documents, 'document', 'documents')} shared with this team, unless they were also invited another way.`
          : 'Nothing is shared with this team.',
        confirmLabel: 'Delete team',
        danger: true,
      }))
    )
      return;
    setBusy(true);
    setError('');
    await deleteTeam(t.id).catch((e: Error) => setError(e.message));
    setBusy(false);
  };

  return (
    <Dialog
      title="Teams"
      description="Share with a whole team in one step. A change here applies to everything already shared with it."
      onClose={onClose}
      size="md"
      footer={
        <button type="button" className="btn btn-primary" onClick={() => setEditing('new')}>
          <Plus size={16} aria-hidden /> New team
        </button>
      }
    >
      {teams?.length ? (
        <ul className="divide-y divide-hairline-soft">
          {teams.map((t) => (
            <li key={t.id} className="flex items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] text-ink">{t.name}</div>
                <div className="text-caption text-steel">
                  {count(t.members.length, 'person', 'people')} ·{' '}
                  {count(t.documents, 'document', 'documents')}
                </div>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Edit ${t.name}`}
                title="Edit"
                onClick={() => setEditing(t)}
              >
                <PencilLine size={16} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Delete ${t.name}`}
                title="Delete"
                disabled={busy}
                onClick={() => void remove(t)}
              >
                <Trash2 size={16} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-[14px] text-steel">
          {teams ? 'No teams yet.' : error ? '' : 'Loading…'}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 text-caption text-danger">
          {error}
        </p>
      )}
    </Dialog>
  );
}

function TeamForm({ team, onClose }: { team: Team | null; onClose(): void }) {
  const [id] = useState(() => team?.id ?? crypto.randomUUID());
  const [name, setName] = useState(team?.name ?? '');
  const [people, setPeople] = useState(team?.members.join('\n') ?? '');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const save = async () => {
    const { emails, bad } = parseEmails(people);
    if (!name.trim()) return setError('Give the team a name.');
    if (bad.length) return setError(`Not an email address: ${bad.join(', ')}.`);
    if (!emails.length) return setError('Add at least one email address.');
    setBusy(true);
    setError('');
    try {
      await saveTeam({ id, name: name.trim(), members: emails, isNew: !team });
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={team ? 'Edit team' : 'New team'}
      onClose={onClose}
      initialFocus={input}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="team-form" className="btn btn-primary" disabled={busy}>
            {team ? 'Save' : 'Create team'}
          </button>
        </>
      }
    >
      <form
        id="team-form"
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div>
          <label className="mb-1.5 block text-caption font-medium text-slate" htmlFor="team-name">
            Name
          </label>
          <input
            id="team-name"
            ref={input}
            className="input"
            maxLength={80}
            autoComplete="off"
            placeholder="Marketing"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div>
          <label className="mb-1.5 block text-caption font-medium text-slate" htmlFor="team-people">
            People
          </label>
          <textarea
            id="team-people"
            className="input h-32 resize-y py-2"
            autoCapitalize="none"
            spellCheck={false}
            aria-describedby="team-hint"
            placeholder={'ann@gmail.com\nbob@gmail.com'}
            value={people}
            onChange={(e) => setPeople(e.target.value)}
          />
          <p id="team-hint" className="mt-1 text-caption text-steel">
            Type or paste Google account emails.
            {team && team.documents > 0
              ? ` Anyone you remove loses access to ${count(team.documents, 'document', 'documents')} shared with this team.`
              : ''}
          </p>
        </div>
        {error && (
          <p role="alert" className="text-caption text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
