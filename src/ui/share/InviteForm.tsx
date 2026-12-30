import { useState } from 'react';

/** Addresses to invite, and what they may do. */
export function InviteForm({
  file,
  busy,
  email,
  onEmail,
  onInvite,
}: {
  /** Whole files are always view-only. */
  file?: boolean;
  busy: boolean;
  email: string;
  onEmail(text: string): void;
  onInvite(role: 'view' | 'edit'): void;
}) {
  const [role, setRole] = useState<'view' | 'edit'>('edit');
  return (
    <form
      className="flex flex-wrap gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (email.trim() && !busy) onInvite(file ? 'view' : role);
      }}
    >
      <input
        className="input w-auto min-w-0 flex-1"
        type="text"
        inputMode="email"
        autoCapitalize="none"
        spellCheck={false}
        aria-label="Email addresses"
        placeholder="ann@gmail.com, bob@gmail.com"
        value={email}
        onChange={(e) => onEmail(e.target.value)}
      />
      {!file && (
        <select
          className="input w-auto"
          aria-label="Role"
          value={role}
          onChange={(e) => setRole(e.target.value as 'view' | 'edit')}
        >
          <option value="edit">Can edit</option>
          <option value="view">Can view</option>
        </select>
      )}
      <button type="submit" className="btn btn-primary" disabled={busy}>
        Invite
      </button>
    </form>
  );
}
