import { prefs } from './prefs';

/**
 * Searches the user kept to run again with one click. Only the query text is stored
 * (operators included), so a saved search follows the workspace as it changes.
 */

const KEY = 'mydoc:saved-searches';
const MAX = 30;

export function getSavedSearches(): string[] {
  const list = prefs.get<unknown>(KEY, []);
  return Array.isArray(list) ? list.filter((q): q is string => typeof q === 'string') : [];
}

/** Adds `query` if it isn't saved. Returns the new list. */
export function saveSearch(query: string): string[] {
  const q = query.trim();
  if (!q || getSavedSearches().includes(q)) return getSavedSearches();
  const next = [q, ...getSavedSearches()].slice(0, MAX);
  prefs.set(KEY, next);
  return next;
}

export function unsaveSearch(query: string): string[] {
  const next = getSavedSearches().filter((q) => q !== query);
  prefs.set(KEY, next);
  return next;
}

export function toggleSavedSearch(query: string): string[] {
  const q = query.trim();
  return getSavedSearches().includes(q) ? unsaveSearch(q) : saveSearch(q);
}
