import { create } from 'zustand';
import type { SortDir, SortKey } from '@/domain/tree';
import { prefs } from './prefs';
import { isPaletteId, type PaletteId } from './themes';

export type ThemePref = 'light' | 'dark' | 'system';
/** Source (`edit`), source and preview side by side, rich editing, and reading (`preview`). */
export type ViewMode = 'edit' | 'split' | 'rich' | 'preview' | 'sheet';
export type Density = 'comfortable' | 'compact';
export type ExplorerView = 'list' | 'compact' | 'grid';
/** How tall table rows are: one line like a spreadsheet, up to 3 or 6 lines, or everything. */
export type RowHeight = 'default' | 'normal' | 'medium' | 'full';

export interface Settings {
  theme: ThemePref;
  /** Color palette; each has a light and a dark variant. */
  palette: PaletteId;
  density: Density;
  /** Base font size of the editor and reader, in px. */
  fontSize: number;
  editorFont: 'mono' | 'sans';
  wordWrap: boolean;
  lineNumbers: boolean;
  tabSize: 2 | 4;
  autosaveDelay: number;
  defaultViewMode: ViewMode;
  /** Text column width. `full` uses the whole pane with a small margin. */
  readingWidth: 'narrow' | 'normal' | 'wide' | 'full';
  explorerSort: SortKey;
  explorerSortDir: SortDir;
  explorerView: ExplorerView;
  spellcheck: boolean;
  /** Formatting buttons above the Markdown editor. */
  formatToolbar: boolean;
  /** Show a text name beside each formatting button. */
  toolbarLabels: boolean;
  /** Keep the line being edited near the middle of the screen. */
  typewriter: boolean;
  /** Folder path for daily notes ("Daily notes", "Journal/Daily"…). */
  dailyFolder: string;
  /** Show single line breaks as written, as Obsidian does; standard Markdown joins the lines. */
  lineBreaks: boolean;
  /** Split view: scrolling one pane moves the other to the same content. */
  syncScroll: boolean;
  /** Row height of tables in documents and of spreadsheet grids. */
  tableRowHeight: RowHeight;
  /** New and unconfigured linked folders mirror the folder on disk in real time. */
  liveFolderSync: boolean;
  /** In a live-synced folder: ask before removing files deleted on disk, or move them to Trash. */
  diskDeleteAction: 'ask' | 'remove';
  /** AON, the AI assistant. Off hides it everywhere. */
  showAon: boolean;
  /** The "Ask AON" button at the bottom of the page. */
  showAskBar: boolean;
  /** Write the daily brief by itself the first time Home shows on a day. */
  autoBrief: boolean;
  /** Hudhud, AON's animated mascot. */
  showHudhud: boolean;
  /** How much Hudhud moves. */
  hudhudMotion: 'full' | 'calm' | 'still';
  /** Words to write a day; 0 turns the goal off (the streak and chart stay). */
  dailyWordsGoal: number;
  /** Remind about a backup when there is no automatic one and the last is over a week old. */
  backupReminders: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  palette: 'chonkpop',
  density: 'comfortable',
  fontSize: 16,
  editorFont: 'mono',
  wordWrap: true,
  lineNumbers: false,
  tabSize: 2,
  autosaveDelay: 700,
  defaultViewMode: 'edit',
  readingWidth: 'full',
  explorerSort: 'name',
  explorerSortDir: 'asc',
  explorerView: 'list',
  spellcheck: true,
  formatToolbar: true,
  toolbarLabels: false,
  typewriter: false,
  dailyFolder: 'Daily notes',
  lineBreaks: false,
  syncScroll: true,
  tableRowHeight: 'full',
  liveFolderSync: true,
  diskDeleteAction: 'remove',
  showAon: true,
  showAskBar: true,
  autoBrief: false,
  showHudhud: true,
  hudhudMotion: 'full',
  dailyWordsGoal: 500,
  backupReminders: true,
};

/** Most lines a cell shows at each row height. */
export const ROW_LINES: Record<RowHeight, number> = {
  default: 1,
  normal: 3,
  medium: 6,
  full: Infinity,
};

const KEY = 'mydoc:settings';

interface SettingsState extends Settings {
  update(patch: Partial<Settings>): void;
  reset(): void;
}

/** Saved settings, upgraded from earlier versions. */
function load(): Partial<Settings> {
  const saved = prefs.get<Partial<Settings> & { v?: number }>(KEY, {});
  // Version 2 made the full-width text column the default; earlier saves stored the old
  // default ("normal") whether or not it was picked, so they move to the new one.
  if ((saved.v ?? 1) < 2 && saved.readingWidth === 'normal') saved.readingWidth = 'full';
  // Version 3 shows whole table rows by default; earlier saves stored the old one-line
  // default ("default") whether or not it was picked.
  if ((saved.v ?? 1) < 3 && saved.tableRowHeight === 'default') saved.tableRowHeight = 'full';
  // Version 5 made Chonkpop the default palette; earlier saves stored the old default
  // ("classic") whether or not it was picked. Keep in step with public/theme-init.js.
  if ((saved.v ?? 1) < 5 && saved.palette === 'classic') saved.palette = 'chonkpop';
  // Version 6 syncs folders in real time by default; earlier saves stored the old "off"
  // whether or not it was picked. Folders linked before it ask first (`offerTwoWay`).
  if ((saved.v ?? 1) < 6) delete saved.liveFolderSync;
  delete saved.v;
  if (saved.palette !== undefined && !isPaletteId(saved.palette)) delete saved.palette;
  if (saved.tableRowHeight !== undefined && !(saved.tableRowHeight in ROW_LINES))
    delete saved.tableRowHeight;
  if (
    typeof saved.dailyWordsGoal !== 'number' ||
    !Number.isFinite(saved.dailyWordsGoal) ||
    saved.dailyWordsGoal < 0
  )
    saved.dailyWordsGoal = DEFAULT_SETTINGS.dailyWordsGoal;
  return saved;
}

export const useSettings = create<SettingsState>((set) => ({
  ...DEFAULT_SETTINGS,
  ...load(),
  update(patch) {
    set(patch);
    const { update: _u, reset: _r, ...rest } = useSettings.getState();
    prefs.set(KEY, { ...rest, v: 6 });
  },
  reset() {
    set(DEFAULT_SETTINGS);
    prefs.set(KEY, { ...DEFAULT_SETTINGS, v: 6 });
  },
}));
