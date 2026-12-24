import { describe, expect, it } from 'vitest';
import {
  EditorState,
  StateEffect,
  type Transaction,
  type TransactionSpec,
} from '@codemirror/state';
import { docModel, remoteChange, type DocView } from './doc-model';

describe('shared documents in the document model', () => {
  it('mirrors local edits, never remote ones, and refuses edits while locked', () => {
    const sent: string[] = [];
    docModel.state('d1', 'hello');
    const stop = docModel.setSync('d1', {
      local: (trs) => trs.forEach((tr) => !tr.annotation(remoteChange) && sent.push('local')),
    });

    expect(docModel.dispatch('d1', { changes: { from: 5, insert: '!' } })).toBe(true);
    expect(sent).toEqual(['local']);

    // A collaborator's change is applied but not echoed back.
    docModel.dispatchRemote('d1', { changes: { from: 0, insert: '>> ' } });
    expect(docModel.text('d1')).toBe('>> hello!');
    expect(sent).toEqual(['local']);

    // Locked (viewer, or offline): the app can't edit, but collaborators' changes still arrive.
    docModel.setLocked('d1', true);
    expect(docModel.dispatch('d1', { changes: { from: 0, insert: 'x' } })).toBe(false);
    expect(docModel.undo('d1')).toBe(false);
    docModel.dispatchRemote('d1', { changes: { from: 0, insert: 'R' } });
    expect(docModel.text('d1')).toBe('R>> hello!');
    expect(docModel.isLocked('d1')).toBe(true);

    stop();
    docModel.drop('d1');
  });

  it("keeps remote changes out of the user's undo history", () => {
    docModel.state('d2', 'a');
    docModel.dispatch('d2', { changes: { from: 1, insert: 'b' } });
    docModel.dispatchRemote('d2', { changes: { from: 0, insert: 'X' } });
    expect(docModel.undo('d2')).toBe(true);
    // Only the user's own "b" is undone; the collaborator's "X" stays.
    expect(docModel.text('d2')).toBe('Xa');
    docModel.drop('d2');
  });
});

/** An editor without a screen: applies transactions and reports them like `Editor` does. */
function fakeView(id: string): DocView {
  const view = {
    state: docModel.state(id, ''),
    dispatch(...specs: (Transaction | TransactionSpec)[]) {
      const tr = view.state.update(...(specs as TransactionSpec[]));
      view.state = tr.state;
      docModel.viewUpdated(id, [tr], view);
    },
    setState(state: EditorState) {
      view.state = state;
    },
    scrollSnapshot: () => StateEffect.define<null>().of(null),
  };
  docModel.attach(id, view);
  return view;
}

describe('one document in two editors', () => {
  it('keeps both the same, reports each change once and shares one undo history', () => {
    docModel.state('p1', 'abc');
    const seen: string[] = [];
    const off = docModel.onChange((_, text) => seen.push(text));
    const left = fakeView('p1');
    const right = fakeView('p1');

    left.dispatch({ changes: { from: 0, insert: 'L' }, userEvent: 'input' });
    right.dispatch({ changes: { from: 4, insert: 'R' }, userEvent: 'input' });
    expect(left.state.doc.toString()).toBe('LabcR');
    expect(right.state.doc.toString()).toBe('LabcR');
    expect(seen).toEqual(['Labc', 'LabcR']);

    // Undo reaches the change made on either side.
    docModel.undo('p1');
    docModel.undo('p1');
    expect(left.state.doc.toString()).toBe('abc');
    expect(right.state.doc.toString()).toBe('abc');
    docModel.redo('p1');
    docModel.redo('p1');

    // Closing the first editor leaves the second in charge, history included.
    right.dispatch({ selection: { anchor: 2 } });
    docModel.detach('p1', left);
    expect(right.state.selection.main.head).toBe(2);
    right.dispatch({ changes: { from: 0, insert: '!' }, userEvent: 'input' });
    expect(seen.at(-1)).toBe('!LabcR');
    docModel.undo('p1');
    docModel.undo('p1');
    docModel.undo('p1');
    expect(docModel.text('p1')).toBe('abc');
    off();
    docModel.drop('p1');
  });

  it('does not let an editor removed late bring a closed document back', () => {
    docModel.state('p2', 'old');
    const view = fakeView('p2');
    docModel.drop('p2');
    docModel.detach('p2', view);
    expect(docModel.has('p2')).toBe(false);
  });
});
