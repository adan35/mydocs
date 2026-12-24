import { createContext, useContext } from 'react';
import { useLayout } from '../hooks';

/** Where a document view sits when two documents are open side by side. */
export interface PaneInfo {
  side: 0 | 1;
  /** Two documents are on screen. */
  split: boolean;
  /** This is the document in use: it answers menus, shortcuts and focus requests. */
  active: boolean;
}

export const PaneContext = createContext<PaneInfo>({ side: 0, split: false, active: true });
export const usePane = () => useContext(PaneContext);

/** `useLayout` for one side: half a window is never wide enough for the docked details panel. */
export function usePaneLayout() {
  const layout = useLayout();
  const { split } = usePane();
  return { ...layout, wide: layout.wide && !split };
}
