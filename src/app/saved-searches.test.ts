import { beforeEach, describe, expect, it } from 'vitest';
import { prefs } from './prefs';
import { getSavedSearches, saveSearch, toggleSavedSearch, unsaveSearch } from './saved-searches';

const KEY = 'mydoc:saved-searches';

describe('saved searches', () => {
  beforeEach(() => prefs.remove(KEY));

  it('ignores a saved list that is not a list of strings', () => {
    prefs.set(KEY, { broken: true });
    expect(getSavedSearches()).toEqual([]);
    prefs.set(KEY, ['tag:idea', 7, null]);
    expect(getSavedSearches()).toEqual(['tag:idea']);
  });

  it('saves a query once, newest first, and ignores blanks', () => {
    expect(saveSearch('  tag:idea ')).toEqual(['tag:idea']);
    expect(saveSearch('modified:week')).toEqual(['modified:week', 'tag:idea']);
    expect(saveSearch('tag:idea')).toEqual(['modified:week', 'tag:idea']);
    expect(saveSearch('   ')).toEqual(['modified:week', 'tag:idea']);
  });

  it('keeps at most 30', () => {
    for (let i = 0; i < 35; i++) saveSearch(`q${i}`);
    const list = getSavedSearches();
    expect(list).toHaveLength(30);
    expect(list.at(-1)).toBe('q5');
  });

  it('toggles and removes', () => {
    expect(toggleSavedSearch('tag:idea')).toEqual(['tag:idea']);
    expect(toggleSavedSearch('tag:idea')).toEqual([]);
    saveSearch('a');
    saveSearch('b');
    expect(unsaveSearch('a')).toEqual(['b']);
    expect(unsaveSearch('missing')).toEqual(['b']);
  });
});
