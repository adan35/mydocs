import { create } from 'zustand';
import { prefs } from './prefs';
import type { ViewMode } from './settings-store';

export type Overlay = 'palette' | 'quickopen' | 'ai-provider' | null;
export type RightPanel = 'outline' | 'backlinks' | 'comments' | 'info';

interface UiState {
  sidebarOpen: boolean;
  /** Mobile/tablet drawer. */
  drawerOpen: boolean;
  rightPanelOpen: boolean;
  rightPanel: RightPanel;
  overlay: Overlay;
  focusMode: boolean;
  readingMode: boolean;
  /** Per-document view mode overrides. */
  viewModes: Record<string, ViewMode>;
  /** Share of the width the source pane gets in split view. */
  splitRatio: number;
  /** Share of the width the left of two documents gets side by side. */
  paneRatio: number;
  rightPanelWidth: number;
  setSplitRatio(r: number): void;
  setPaneRatio(r: number): void;
  setRightPanelWidth(w: number): void;
  /** Asks the Files tree to scroll to and highlight an entry. `n` makes repeat requests distinct. */
  revealRequest: { id: string; n: number; at: number } | null;
  requestReveal(id: string): void;
  /** Bumped to open the file search at the top of the Files list. */
  sidebarFind: number;
  requestSidebarFind(): void;
  /** Asks the Files tree to open the next (1) or previous (-1) visible file. `n` makes repeats distinct. */
  treeStep: { dir: 1 | -1; n: number } | null;
  requestTreeStep(dir: 1 | -1): void;
  setSidebar(open: boolean): void;
  setDrawer(open: boolean): void;
  setRightPanel(open: boolean, panel?: RightPanel): void;
  setOverlay(o: Overlay): void;
  setFocusMode(on: boolean): void;
  setReadingMode(on: boolean): void;
  setViewMode(id: string, mode: ViewMode): void;
}

const KEY = 'mydoc:layout';
const MODES_KEY = 'mydoc:view-modes';
const MAX_MODES = 300;
const saved = prefs.get<{
  sidebarOpen?: boolean;
  rightPanelOpen?: boolean;
  rightPanel?: RightPanel;
  splitRatio?: number;
  paneRatio?: number;
  rightPanelWidth?: number;
}>(KEY, {});

const persist = () => {
  const { sidebarOpen, rightPanelOpen, rightPanel, splitRatio, paneRatio, rightPanelWidth } =
    useUi.getState();
  prefs.set(KEY, {
    sidebarOpen,
    rightPanelOpen,
    rightPanel,
    splitRatio,
    paneRatio,
    rightPanelWidth,
  });
};

export const useUi = create<UiState>((set) => ({
  sidebarOpen: saved.sidebarOpen ?? true,
  drawerOpen: false,
  rightPanelOpen: saved.rightPanelOpen ?? true,
  rightPanel: saved.rightPanel ?? 'outline',
  overlay: null,
  focusMode: false,
  readingMode: false,
  viewModes: prefs.get<Record<string, ViewMode>>(MODES_KEY, {}),
  splitRatio: saved.splitRatio ?? 0.5,
  paneRatio: saved.paneRatio ?? 0.5,
  rightPanelWidth: saved.rightPanelWidth ?? 272,
  setSplitRatio(splitRatio) {
    set({ splitRatio });
    persist();
  },
  setPaneRatio(paneRatio) {
    set({ paneRatio });
    persist();
  },
  setRightPanelWidth(rightPanelWidth) {
    set({ rightPanelWidth });
    persist();
  },
  revealRequest: null,
  requestReveal(id) {
    set((s) => ({ revealRequest: { id, n: (s.revealRequest?.n ?? 0) + 1, at: Date.now() } }));
  },
  sidebarFind: 0,
  requestSidebarFind() {
    set((s) => ({ sidebarFind: s.sidebarFind + 1 }));
  },
  treeStep: null,
  requestTreeStep(dir) {
    set((s) => ({ treeStep: { dir, n: (s.treeStep?.n ?? 0) + 1 } }));
  },
  setSidebar(open) {
    set({ sidebarOpen: open });
    persist();
  },
  setDrawer(open) {
    set({ drawerOpen: open });
  },
  setRightPanel(open, panel) {
    set((s) => ({ rightPanelOpen: open, rightPanel: panel ?? s.rightPanel }));
    persist();
  },
  setOverlay(overlay) {
    set({ overlay });
  },
  setFocusMode(focusMode) {
    set({ focusMode, readingMode: false });
  },
  setReadingMode(readingMode) {
    set({ readingMode, focusMode: false });
  },
  setViewMode(id, mode) {
    set((s) => {
      const { [id]: _old, ...rest } = s.viewModes;
      // Most recent last; keep the map bounded.
      const entries = Object.entries({ ...rest, [id]: mode }).slice(-MAX_MODES);
      const viewModes = Object.fromEntries(entries);
      prefs.set(MODES_KEY, viewModes);
      return { viewModes };
    });
  },
}));
