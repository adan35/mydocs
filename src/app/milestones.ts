import { prefs } from './prefs';

/**
 * First steps a new user has taken, so Home can show what to try next instead of a
 * static tour. Each is set by the code path that performs the action, so it can't
 * be ticked by something the user didn't do.
 */

const KEY = 'mydoc:milestones';

export type Milestone = 'wrote' | 'linked' | 'searched';

export function getMilestones(): Partial<Record<Milestone, boolean>> {
  const m = prefs.get<unknown>(KEY, {});
  return m && typeof m === 'object' ? (m as Partial<Record<Milestone, boolean>>) : {};
}

export function markMilestone(name: Milestone): void {
  prefs.set(KEY, { ...getMilestones(), [name]: true });
}

/** True when the app runs from the Home screen or Start menu rather than a browser tab. */
export function isInstalled(): boolean {
  return (
    matchMedia('(display-mode: standalone)').matches ||
    matchMedia('(display-mode: window-overlay)').matches
  );
}
