import { useCallback, useEffect, useState } from 'react';
import { Folder } from 'lucide-react';
import { cloudAvailable, signOut, useAccount } from '@/app/cloud';
import { navigate } from '@/app/router';
import {
  fetchInfo,
  listInvites,
  openShared,
  useShares,
  type Invite,
  type ShareInfo,
} from '@/app/share';
import { toastError } from '@/app/toast-store';
import { filterShared, SHARED_KINDS, type SharedFilter } from '@/domain/shared-filter';
import { Filter } from '../components/Filter';
import { Page } from '../components/Page';
import { SignIn } from './SignIn';

/** What a share link opens: who shared what, with a button to open it here. */
export function ShareLanding({ id, secret }: { id: string; secret?: string }) {
  const user = useAccount((s) => s.user);
  const bound = useShares((s) => Object.values(s.bindings).some((b) => b.id === id));
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [error, setError] = useState<{ text: string; status: number } | null>(null);
  const [opening, setOpening] = useState(false);

  const open = useCallback(async () => {
    setOpening(true);
    try {
      await openShared(id, secret);
    } catch (e) {
      toastError('Could not open the shared document.', e);
      setOpening(false);
    }
  }, [id, secret]);

  useEffect(() => {
    if (!cloudAvailable) return;
    let live = true;
    setError(null);
    fetchInfo({ id, key: secret, role: 'view' }).then(
      (i) => {
        if (!live) return;
        setInfo(i);
        // An invited person opens it at once: the owner already knows them. A link anyone can
        // pass on asks first, because opening it shows the owner who came.
        if (!secret) void open();
      },
      (e: { message: string; status?: number }) =>
        live && setError({ text: e.message, status: e.status ?? 0 }),
    );
    return () => {
      live = false;
    };
    // Signing in can turn "no access" into access.
  }, [id, secret, user?.email, open]);

  // Already here: go straight to it.
  useEffect(() => {
    if (bound) void openShared(id, secret).catch(() => {});
  }, [bound, id, secret]);

  return (
    <Page title="Shared document">
      <div className="max-w-md rounded-lg border border-hairline p-5">
        {!cloudAvailable ? (
          <p className="text-[14px] text-steel">
            Sharing is not available in this app. Open the link in your browser.
          </p>
        ) : info && opening ? (
          <p role="status" className="text-[14px] text-steel">
            Opening {info.name}…
          </p>
        ) : info ? (
          <>
            <h2 className="text-[16px] font-semibold text-ink">{info.name}</h2>
            <p className="mt-1 text-[14px] text-steel">
              Shared by {info.owner.name}. You can {info.role === 'view' ? 'view' : 'edit'} it.
            </p>
            {info.role === 'view' && !user && (
              <div className="mt-3">
                <p className="mb-2 text-caption text-steel">
                  Sign in with Google if this link lets you edit.
                </p>
                <SignIn />
              </div>
            )}
            <button type="button" className="btn btn-primary mt-4" onClick={() => void open()}>
              Open in My Doc
            </button>
            <p className="mt-2 text-caption text-steel">
              {info.file
                ? 'A copy is added to the "Shared" folder here.'
                : 'A copy is added to the "Shared" folder here and stays in sync while you are online.'}
            </p>
          </>
        ) : error ? (
          <>
            <p role="alert" className="text-[14px] text-danger">
              {error.status === 401
                ? 'Sign in with the Google account this was shared with.'
                : error.status === 403 || error.status === 404
                  ? 'This link does not work. It may have been turned off, or this account has no access.'
                  : error.text}
            </p>
            {error.status === 403 && user && (
              <>
                <p className="mt-2 text-[14px] text-steel">You are signed in as {user.email}.</p>
                <button type="button" className="btn btn-secondary mt-4 mr-2" onClick={signOut}>
                  Use another account
                </button>
              </>
            )}
            {error.status === 401 && !user && (
              <div className="mt-3">
                <SignIn />
              </div>
            )}
            <button
              type="button"
              className="btn btn-secondary mt-4"
              onClick={() => navigate({ name: 'home' })}
            >
              Go home
            </button>
          </>
        ) : (
          <p className="text-[14px] text-steel">Loading…</p>
        )}
      </div>
    </Page>
  );
}

/** Documents shared as one folder by one person stay together; the newest group comes first. */
function groupByFolder(items: Invite[]) {
  const groups = new Map<string, { key: string; folder: string; items: Invite[] }>();
  for (const i of items) {
    const folder = i.folder?.split('/')[0] ?? '';
    const key = folder ? `${i.ownerName}/${folder}` : '';
    if (!groups.has(key)) groups.set(key, { key, folder, items: [] });
    groups.get(key)!.items.push(i);
  }
  return [...groups.values()];
}

const NO_FILTER: SharedFilter = { text: '', owner: '', kind: '', role: '' };

/** Documents shared with this account, by email or through a team. */
export function SharedWithMe() {
  const user = useAccount((s) => s.user);
  const [items, setItems] = useState<Invite[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!cloudAvailable || !user) return;
    listInvites().then(setItems, (e: Error) => setError(e.message));
  }, [user]);
  const [filter, setFilter] = useState(NO_FILTER);
  const set = (patch: Partial<SharedFilter>) => setFilter((f) => ({ ...f, ...patch }));
  const filtered = Object.values(filter).some(Boolean);
  const shown = filterShared(items ?? [], filter);
  const owners = [...new Set(items?.map((i) => i.ownerName))].sort((a, b) => a.localeCompare(b));
  return (
    <Page title="Shared">
      {!cloudAvailable ? (
        <p className="text-[14px] text-steel">Sharing is not set up on this site.</p>
      ) : !user ? (
        <div className="max-w-md">
          <p className="mb-3 text-[14px] text-steel">Sign in to see documents shared with you.</p>
          <SignIn />
        </div>
      ) : error ? (
        <p role="alert" className="text-[14px] text-danger">
          {error}
        </p>
      ) : !items ? (
        <p className="text-[14px] text-steel">Loading…</p>
      ) : !items.length ? (
        <p className="text-[14px] text-steel">Nothing has been shared with {user.email} yet.</p>
      ) : (
        <>
          <div className="mb-5 flex flex-wrap items-center gap-2">
            <Filter
              label="Search shared documents"
              placeholder="Search"
              value={filter.text}
              onChange={(text) => set({ text })}
            />
            {(owners.length > 1 || filter.owner) && (
              <select
                className="input w-auto max-w-[200px]"
                aria-label="Shared by"
                value={filter.owner}
                onChange={(e) => set({ owner: e.target.value })}
              >
                <option value="">Everyone</option>
                {owners.map((o) => (
                  <option key={o}>{o}</option>
                ))}
              </select>
            )}
            <select
              className="input w-auto"
              aria-label="Type"
              value={filter.kind}
              onChange={(e) => set({ kind: e.target.value as SharedFilter['kind'] })}
            >
              <option value="">All types</option>
              {SHARED_KINDS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
            <select
              className="input w-auto"
              aria-label="Access"
              value={filter.role}
              onChange={(e) => set({ role: e.target.value as SharedFilter['role'] })}
            >
              <option value="">Any access</option>
              <option value="edit">Can edit</option>
              <option value="view">Can view</option>
            </select>
            {filtered && (
              <button type="button" className="btn btn-ghost" onClick={() => setFilter(NO_FILTER)}>
                Clear
              </button>
            )}
            <span role="status" className="ml-auto text-caption text-steel">
              {filtered ? `${shown.length} of ${items.length}` : `${items.length} shared`}
            </span>
          </div>
          {!shown.length && (
            <p className="py-10 text-center text-[14px] text-steel">
              Nothing here matches your search or filters.
            </p>
          )}
          {groupByFolder(shown).map((g) => (
            <section key={g.key} className="mb-6">
              {g.folder && (
                <h2 className="mb-2 flex items-center gap-2 text-[14px] font-medium text-ink">
                  <Folder size={16} aria-hidden /> {g.folder}
                  <span className="font-normal text-steel">· {g.items[0]!.ownerName}</span>
                </h2>
              )}
              <ul className="divide-y divide-hairline-soft rounded-lg border border-hairline">
                {g.items.map((i) => (
                  <li key={i.id} className="flex items-center gap-3 px-4 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[14px] text-ink">{i.name}</div>
                      <div className="truncate text-caption text-steel">
                        {i.folder?.includes('/')
                          ? i.folder.slice(i.folder.indexOf('/') + 1) + ' · '
                          : ''}
                        {g.folder ? '' : `${i.ownerName} · `}can{' '}
                        {i.role === 'edit' ? 'edit' : 'view'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-secondary"
                      aria-label={`Open ${i.name}`}
                      onClick={() =>
                        void openShared(i.id).catch((e: unknown) =>
                          toastError('Could not open it.', e),
                        )
                      }
                    >
                      Open
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </Page>
  );
}
