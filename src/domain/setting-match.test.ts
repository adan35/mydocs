import { expect, test } from 'vitest';
import { settingMatches } from './setting-match';

test('finds a setting by any words, in any order and case', () => {
  expect(settingMatches('', 'Word wrap')).toBe(true);
  expect(settingMatches('  WRAP word ', 'Editor Word wrap')).toBe(true);
  expect(settingMatches('save', 'Autosave delay')).toBe(true);
  expect(settingMatches('storage & backups', 'Storage & backups Daily backup')).toBe(true);
  expect(settingMatches('spell-check', 'Spellcheck')).toBe(true);
  expect(settingMatches('wrap theme', 'Word wrap')).toBe(false);
});

test('short words only match the start of a word', () => {
  expect(settingMatches('ai', 'AI Provider')).toBe(true);
  expect(settingMatches('ai', 'Daily goal')).toBe(false);
});
