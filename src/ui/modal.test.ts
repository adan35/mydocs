import { afterEach, describe, expect, it } from 'vitest';
import { lockBackground } from './modal';

describe('lockBackground', () => {
  afterEach(() => document.getElementById('root')?.remove());

  const appRoot = (inert = false) => {
    const el = document.createElement('div');
    el.id = 'root';
    el.inert = inert;
    document.body.append(el);
    return el;
  };

  it('makes the app inert until the last layer closes', () => {
    const root = appRoot();
    const unlockDialog = lockBackground();
    const unlockSheet = lockBackground();
    expect(root.inert).toBe(true);
    unlockDialog();
    expect(root.inert).toBe(true);
    unlockSheet();
    expect(root.inert).toBe(false);
  });

  it('lets a layer be released early and again on unmount without unlocking another layer', () => {
    const root = appRoot();
    const unlockPalette = lockBackground();
    const unlockDialog = lockBackground();
    unlockPalette();
    unlockPalette();
    expect(root.inert).toBe(true);
    unlockDialog();
    expect(root.inert).toBe(false);
  });

  it('gives the app back the inert state it had before', () => {
    const root = appRoot(true);
    lockBackground()();
    expect(root.inert).toBe(true);
  });
});
