import { useEffect, useState } from 'react';
import type { EntryId } from '@/domain/types';
import { fold, phrasePattern } from '@/domain/words';
import { editorActions, useEditor, type FocusRequest } from '@/app/editor-store';

/** The search result a file view was opened from, for views that show it themselves. */
export function useSearchTarget(id: EntryId): FocusRequest | null {
  const request = useEditor((s) => s.focusRequest);
  const [target, setTarget] = useState<FocusRequest | null>(null);
  useEffect(() => {
    // Taken right away: a large file may need longer to load than a request stays valid.
    if (request?.id !== id) return;
    const taken = editorActions.takeFocusRequest(id);
    if (taken?.match) setTarget(taken);
  }, [request, id]);
  return target;
}

const BLOCK = 'p, li, td, th, h1, h2, h3, h4, h5, h6, pre';

/** Scrolls to the first place `text` stands in rendered content and selects it. */
export function showText(root: HTMLElement | null, text: string) {
  const pattern = phrasePattern(text);
  if (!root || !pattern) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: { node: Node; from: number }[] = [];
  let all = '';
  let block: Element | null | undefined;
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const own = node.parentElement?.closest(BLOCK);
    if (own !== block) all += '\n';
    block = own;
    nodes.push({ node, from: all.length });
    all += node.textContent ?? '';
  }
  const m = pattern.exec(fold(all));
  if (!m) return;
  const at = (offset: number): [Node, number] => {
    const { node, from } = nodes.findLast((n) => n.from <= offset)!;
    return [node, Math.min(offset - from, node.textContent?.length ?? 0)];
  };
  const range = document.createRange();
  range.setStart(...at(m.index));
  range.setEnd(...at(m.index + m[0].length));
  range.startContainer.parentElement?.scrollIntoView({ block: 'center' });
  const selection = getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}
