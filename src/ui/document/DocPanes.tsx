import { Fragment, useEffect, useRef } from 'react';
import type { EntryId } from '@/domain/types';
import { canPair, editorActions, useEditor } from '@/app/editor-store';
import { useUi } from '@/app/ui-store';
import { focusActivePane } from '../focus';
import { useLayout, useTree } from '../hooks';
import { DocumentView, SplitHandle } from './DocumentView';
import { PaneContext } from './pane';

/** The open document, or two of them side by side. Phones and focus/reading mode show one. */
export function DocPanes({ id, anchor }: { id: EntryId; anchor?: string }) {
  const tree = useTree()!;
  const panes = useEditor((s) => s.panes);
  const pane = useEditor((s) => s.pane);
  const ratio = useUi((s) => s.paneRatio);
  const solo = useUi((s) => s.focusMode || s.readingMode);
  const { phone } = useLayout();
  const box = useRef<HTMLDivElement>(null);
  const split = !!panes && !phone && !solo && canPair(panes);

  // Keys must reach the document in use, however it became the one in use (Back, a tab, a link).
  useEffect(() => {
    if (document.activeElement?.closest('[data-pane="inactive"]')) focusActivePane();
  }, [pane, id, split]);

  return (
    <div ref={box} className="flex h-full min-h-0">
      {([0, 1] as const).map((side) => {
        const active = side === pane;
        if (!split && !active) return null;
        const docId = active ? id : panes![side];
        return (
          <Fragment key={side}>
            {split && side === 1 && (
              <SplitHandle
                label="Resize the two documents"
                ratio={ratio}
                containerRef={box}
                onChange={(r) => useUi.getState().setPaneRatio(r)}
              />
            )}
            <div
              data-pane={active ? 'active' : 'inactive'}
              role={split ? 'region' : undefined}
              aria-label={
                split
                  ? `${side === 0 ? 'Left' : 'Right'} document: ${tree.get(docId)?.name ?? ''}`
                  : undefined
              }
              tabIndex={-1}
              className="min-w-0 outline-none"
              style={{ flex: split && side === 0 ? `0 0 ${ratio * 100}%` : '1 1 0%' }}
              onPointerDownCapture={() => editorActions.focusPane(side)}
              onFocusCapture={() => editorActions.focusPane(side)}
            >
              <PaneContext value={{ side, split, active }}>
                <DocumentView id={docId} anchor={active ? anchor : undefined} />
              </PaneContext>
            </div>
          </Fragment>
        );
      })}
    </div>
  );
}
