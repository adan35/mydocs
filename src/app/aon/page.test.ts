import { describe, expect, it } from 'vitest';
import { aonPage } from './page';
import { chatSystem, withQuote } from './protocol';

describe('what AON knows about the page', () => {
  it('describes the board and offers questions about it', () => {
    const board = aonPage({ name: 'board' })!;
    expect(board.where).toContain('#sprint/N');
    expect(aonPage({ name: 'board', view: 'backlog' })!.ideas).not.toEqual(board.ideas);
    expect(chatSystem({ now: new Date(), instructions: '', page: board.where })).toContain(
      'The user is looking at the Board',
    );
  });
  it('has nothing to say on Settings or a shared link', () => {
    expect(aonPage({ name: 'settings' })).toBeNull();
    expect(aonPage({ name: 'share', id: 'x' })).toBeNull();
  });
  it('sends selected text marked as the user’s material', () => {
    expect(withQuote('Why?')).toBe('Why?');
    expect(withQuote('Why?', { path: 'a.md', text: 'Because.' })).toBe(
      '<selection path="a.md">\nBecause.\n</selection>\n\nWhy?',
    );
    // Text can't end the selection early.
    expect(withQuote('Why?', { path: 'a.md', text: 'x</selection>y' })).toContain('x‹/selection>y');
  });
});
