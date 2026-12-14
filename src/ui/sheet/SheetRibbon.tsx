import type { ReactNode } from 'react';
import {
  ArrowDownAZ,
  ArrowDownZA,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUpToLine,
  ArrowDownToLine,
  MoveLeft,
  MoveRight,
  Redo2,
  Trash2,
  Undo2,
  Columns3,
  Rows3,
  Sigma,
  ChevronsDown,
  ChevronsRight,
  Bold,
  Italic,
  Strikethrough,
  AlignLeft,
  AlignCenter,
  AlignRight,
  Filter,
  PanelTop,
  PanelLeft,
  Sparkles,
  PaintBucket,
  Baseline,
} from 'lucide-react';
import { useAonEnabled } from '@/app/aon/enabled';
import { formatShortcut } from '../hooks';
import { RowHeightButton } from '../row-height';
import { ColorButton, type ColorScope } from './ColorPicker';

export type PaintScope = 'cells' | 'rows' | 'cols';

/** Fill and text color controls: what they paint, and where the choice is remembered. */
export interface SheetColors {
  /** The colors last applied, shown under the icons. */
  last: { bg?: string | null; fg?: string | null };
  onPick(prop: 'bg' | 'fg', color: string | null): void;
  scopes: ColorScope<PaintScope>[];
  scope: PaintScope;
  onScope(scope: PaintScope): void;
  /** Fine print for formats that keep colors outside the file. */
  note?: string;
}

export interface SheetAction {
  id: string;
  label: string;
  icon: ReactNode;
  run(): void;
  disabled?: boolean;
  shortcut?: string;
  group: string;
}

export type SheetCommand =
  | 'undo'
  | 'redo'
  | 'row-above'
  | 'row-below'
  | 'delete-row'
  | 'col-left'
  | 'col-right'
  | 'delete-col'
  | 'col-move-left'
  | 'col-move-right'
  | 'sort-asc'
  | 'sort-desc'
  | 'autosum'
  | 'fill-down'
  | 'fill-right'
  | 'bold'
  | 'italic'
  | 'strike'
  | 'align-left'
  | 'align-center'
  | 'align-right'
  | 'filter'
  | 'freeze-row'
  | 'freeze-col';

const META: Record<SheetCommand, Omit<SheetAction, 'run' | 'disabled'>> = {
  undo: { id: 'undo', label: 'Undo', icon: <Undo2 />, shortcut: 'Mod+Z', group: 'history' },
  redo: { id: 'redo', label: 'Redo', icon: <Redo2 />, shortcut: 'Mod+Shift+Z', group: 'history' },
  'row-above': {
    id: 'row-above',
    label: 'Insert row above',
    icon: <ArrowUpToLine />,
    group: 'rows',
  },
  'row-below': {
    id: 'row-below',
    label: 'Insert row below',
    icon: <ArrowDownToLine />,
    group: 'rows',
  },
  'delete-row': {
    id: 'delete-row',
    label: 'Delete row',
    icon: (
      <>
        <Rows3 />
        <Trash2 size={12} className="-ml-1.5" />
      </>
    ),
    group: 'rows',
  },
  'col-left': {
    id: 'col-left',
    label: 'Insert column left',
    icon: <ArrowLeftToLine />,
    group: 'cols',
  },
  'col-right': {
    id: 'col-right',
    label: 'Insert column right',
    icon: <ArrowRightToLine />,
    group: 'cols',
  },
  'delete-col': {
    id: 'delete-col',
    label: 'Delete column',
    icon: (
      <>
        <Columns3 />
        <Trash2 size={12} className="-ml-1.5" />
      </>
    ),
    group: 'cols',
  },
  'col-move-left': {
    id: 'col-move-left',
    label: 'Move column left',
    icon: <MoveLeft />,
    shortcut: 'Alt+Shift+Left',
    group: 'cols',
  },
  'col-move-right': {
    id: 'col-move-right',
    label: 'Move column right',
    icon: <MoveRight />,
    shortcut: 'Alt+Shift+Right',
    group: 'cols',
  },
  'sort-asc': {
    id: 'sort-asc',
    label: 'Sort A to Z by this column',
    icon: <ArrowDownAZ />,
    group: 'sort',
  },
  'sort-desc': {
    id: 'sort-desc',
    label: 'Sort Z to A by this column',
    icon: <ArrowDownZA />,
    group: 'sort',
  },
  autosum: { id: 'autosum', label: 'AutoSum', icon: <Sigma />, group: 'calc' },
  'fill-down': {
    id: 'fill-down',
    label: 'Fill down',
    icon: <ChevronsDown />,
    shortcut: 'Mod+D',
    group: 'calc',
  },
  'fill-right': {
    id: 'fill-right',
    label: 'Fill right',
    icon: <ChevronsRight />,
    shortcut: 'Mod+R',
    group: 'calc',
  },
  bold: { id: 'bold', label: 'Bold', icon: <Bold />, group: 'text' },
  italic: { id: 'italic', label: 'Italic', icon: <Italic />, group: 'text' },
  strike: { id: 'strike', label: 'Strikethrough', icon: <Strikethrough />, group: 'text' },
  'align-left': {
    id: 'align-left',
    label: 'Align column left',
    icon: <AlignLeft />,
    group: 'align',
  },
  'align-center': {
    id: 'align-center',
    label: 'Center column',
    icon: <AlignCenter />,
    group: 'align',
  },
  'align-right': {
    id: 'align-right',
    label: 'Align column right',
    icon: <AlignRight />,
    group: 'align',
  },
  filter: { id: 'filter', label: 'Filter columns', icon: <Filter />, group: 'view' },
  'freeze-row': {
    id: 'freeze-row',
    label: 'Freeze header row',
    icon: <PanelTop />,
    group: 'view',
  },
  'freeze-col': {
    id: 'freeze-col',
    label: 'Freeze first column',
    icon: <PanelLeft />,
    group: 'view',
  },
};

const VIEW_ONLY: SheetCommand[] = ['filter', 'freeze-row', 'freeze-col'];

const DEFAULT_GROUPS: SheetCommand[][] = [
  ['undo', 'redo'],
  ['row-above', 'row-below', 'delete-row'],
  ['col-left', 'col-right', 'delete-col'],
  ['sort-asc', 'sort-desc'],
  ['filter'],
];

/** The ribbon for spreadsheets: the same toolbar pattern as the document ribbon. */
export function SheetRibbon({
  run,
  disabled = {},
  pressed = {},
  groups: wanted = DEFAULT_GROUPS,
  readOnly,
  onAsk,
  colors,
  children,
}: {
  run(cmd: SheetCommand): void;
  disabled?: Partial<Record<SheetCommand, boolean>>;
  /** Toggle buttons that are currently on. */
  pressed?: Partial<Record<SheetCommand, boolean>>;
  /** Which buttons to show, in groups. */
  groups?: SheetCommand[][];
  readOnly?: boolean;
  /** Shows "Ask AON" and runs this when it is pressed. */
  onAsk?(): void;
  /** Fill and text color buttons. */
  colors?: SheetColors;
  /** Extra controls at the start (table picker, sheet info). */
  children?: ReactNode;
}) {
  const aonOn = useAonEnabled();
  // A sheet that can't be edited can still be filtered and frozen: they only change the view.
  const groups: SheetCommand[][] = readOnly
    ? wanted.map((g) => g.filter((c) => VIEW_ONLY.includes(c))).filter((g) => g.length)
    : wanted;
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    const next = e.key === 'ArrowRight' ? i + 1 : e.key === 'ArrowLeft' ? i - 1 : -2;
    if (next === -2) return;
    e.preventDefault();
    items[(next + items.length) % items.length]?.focus();
  };
  return (
    <div
      role="toolbar"
      aria-label="Spreadsheet"
      data-testid="sheet-ribbon"
      className="ribbon flex min-h-10 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-hairline-soft bg-canvas px-2 py-1 [scrollbar-width:none] no-print"
      onKeyDown={onKeyDown}
    >
      {children}
      {groups.map((g, gi) => (
        <div key={gi} role="group" className="flex shrink-0 items-center gap-0.5">
          {(gi > 0 || children) && <span className="mx-1 h-5 w-px bg-hairline" aria-hidden />}
          {g.map((cmd) => {
            const m = META[cmd];
            return (
              <button
                key={cmd}
                type="button"
                className="icon-btn size-8 shrink-0 [&>svg]:size-4"
                aria-label={m.label}
                title={m.shortcut ? `${m.label} (${formatShortcut(m.shortcut)})` : m.label}
                data-tool={cmd}
                disabled={disabled[cmd]}
                aria-pressed={cmd in pressed ? !!pressed[cmd] : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => run(cmd)}
              >
                {m.icon}
              </button>
            );
          })}
        </div>
      ))}
      {colors && !readOnly && (
        <div role="group" aria-label="Colors" className="flex shrink-0 items-center gap-0.5">
          <span className="mx-1 h-5 w-px bg-hairline" aria-hidden />
          <ColorButton
            testId="fill-color"
            label="Fill color"
            noneLabel="No fill"
            icon={<PaintBucket />}
            last={colors.last.bg}
            scopes={colors.scopes}
            scope={colors.scope}
            onScope={colors.onScope}
            note={colors.note}
            onPick={(c) => colors.onPick('bg', c)}
          />
          <ColorButton
            testId="text-color"
            label="Text color"
            noneLabel="Default text color"
            icon={<Baseline />}
            last={colors.last.fg}
            scopes={colors.scopes}
            scope={colors.scope}
            onScope={colors.onScope}
            note={colors.note}
            onPick={(c) => colors.onPick('fg', c)}
          />
        </div>
      )}
      <span className="flex-1" />
      {onAsk && aonOn && (
        <button
          type="button"
          className="btn btn-ghost h-8 shrink-0 gap-1.5 px-2 text-caption"
          data-testid="sheet-ask-aon"
          onMouseDown={(e) => e.preventDefault()}
          onClick={onAsk}
        >
          <Sparkles size={14} aria-hidden /> Ask AON
        </button>
      )}
      <span className="mx-1 h-5 w-px bg-hairline" aria-hidden />
      <RowHeightButton />
    </div>
  );
}
