import type { ReactNode } from 'react';
import {
  FileOutput,
  Sheet,
  BookOpen,
  Columns2,
  Download,
  Globe,
  Timer,
  Image as ImageIcon,
  Eye,
  FilePlus2,
  FolderInput,
  FolderPlus,
  Focus,
  History,
  Home,
  Keyboard,
  LayoutTemplate,
  Moon,
  PanelLeft,
  PanelRight,
  PencilLine,
  Search,
  Settings,
  Star,
  Sun,
  SunMoon,
  Trash2,
  Upload,
  Clock,
  Hash,
  FileArchive,
  Library,
  RotateCcw,
  Copy,
  Tag,
  Table,
  Pin,
  X,
  AlignVerticalJustifyCenter,
  CalendarDays,
  Network,
  Type,
  Palette,
  Printer,
  Users,
  StickyNote,
  Table2,
  ListChecks,
  Sparkles,
  LocateFixed,
  FolderOpen,
  Link2,
  ArrowLeft,
  ArrowRight,
  SquareSplitHorizontal,
  Phone,
  Blocks,
  Bookmark,
  Dices,
  GitCompare,
  MessageSquarePlus,
  Presentation,
  Smile,
  Layers,
  SquareKanban,
  Volume2,
} from 'lucide-react';
import * as A from '@/app/actions';
import { toast } from '@/app/toast-store';
import { changeIcon, compareWith, nameVersion, openRandom } from '@/app/doc-tools';
import { canReadAloud } from '@/app/read-aloud';
import { useSprint } from '@/app/sprint';
import { openAonFile, toggleAon, useAon } from '@/app/aon/chat';
import { openCapture, openMeeting, openTidy } from '@/app/aon/dialog';
import { aonEnabled } from '@/app/aon/enabled';
import { meetingsAvailable } from '@/app/meeting/settings';
import { ws } from '@/app/app-store';
import { editorActions, useEditor } from '@/app/editor-store';
import { goBack, goForward, navigate, useRouter } from '@/app/router';
import { isNativeApp } from '@/platform';
import { useSettings } from '@/app/settings-store';
import { PALETTES } from '@/app/themes';
import { useUi } from '@/app/ui-store';
import { dialogs } from '@/app/dialog-store';
import { quickNote } from '@/app/notes';
import { SHORTCUTS } from '@/app/shortcuts';
import { isMarkdownName } from '@/domain/names';
import { conversionsFrom, formatOf } from '@/lib/convert/capabilities';
import { canPrint } from '@/platform';
import { cloudAvailable } from '@/app/cloud';
import { useShares } from '@/app/share';

const convertible = (name: string) => {
  const f = formatOf(name)?.id;
  return !!f && conversionsFrom(f).length > 0;
};
import { pickImport, pickVault } from './import-pickers';
import { reopenClosedTab, sendDocCommand, toggleSidePanel } from './doc-commands';
import { canInstall, installApp } from '@/pwa/register';
import { BLOCK_STYLES, TOOLS } from './editor/tools';

export interface Command {
  id: string;
  title: string;
  group: 'Create' | 'Document' | 'Format' | 'Navigate' | 'View' | 'Workspace';
  icon: ReactNode;
  shortcut?: string;
  keywords?: string;
  run(): void;
}

/** Every important action, discoverable from the command palette. Context-aware. */
export function getCommands(): Command[] {
  const route = useRouter.getState().route;
  const activeId = useEditor.getState().activeId;
  const doc = route.name === 'doc' && activeId ? ws().get(activeId) : undefined;
  const ui = useUi.getState();
  const settings = useSettings.getState();
  const cmds: Command[] = [
    {
      id: 'ask-aon',
      title: useAon.getState().open ? 'Close AON' : 'Ask AON',
      group: 'Navigate',
      icon: <Sparkles />,
      shortcut: SHORTCUTS.aon,
      keywords: 'ai assistant chatbot chat help find remind',
      run: toggleAon,
    },
    {
      id: 'aon-capture',
      title: 'Capture with AON',
      group: 'Create',
      icon: <Sparkles />,
      keywords: 'ai paste email meeting notes organize file inbox',
      run: () => openCapture(),
    },
    ...(meetingsAvailable
      ? [
          {
            id: 'aon-meeting',
            title: 'Take notes on a call',
            group: 'Create' as const,
            icon: <Phone />,
            keywords:
              'ai aon meeting agent join teams google meet zoom record transcript minutes summary',
            run: openMeeting,
          },
        ]
      : []),
    {
      id: 'aon-tidy',
      title: 'Tidy up with AON',
      group: 'Workspace',
      icon: <Sparkles />,
      keywords: 'ai organize rename move tag folders clean',
      run: openTidy,
    },
    {
      id: 'aon-file',
      title: 'Edit what AON remembers (AON.md)',
      group: 'Workspace',
      icon: <Sparkles />,
      keywords: 'ai assistant memory instructions private',
      run: () => void openAonFile(),
    },
    {
      id: 'new-doc',
      title: 'New document',
      group: 'Create',
      icon: <FilePlus2 />,
      shortcut: SHORTCUTS.newDoc,
      keywords: 'create file note page',
      run: () => void A.chooseNewDocument(),
    },
    {
      id: 'new-markdown',
      title: 'New Markdown document (without asking)',
      group: 'Create',
      icon: <FilePlus2 />,
      keywords: 'create file md quick blank',
      run: () => void A.newDocument(),
    },
    {
      id: 'quick-note',
      title: 'Quick note',
      group: 'Create',
      icon: <StickyNote />,
      shortcut: SHORTCUTS.quickNote,
      keywords: 'keep sticky memo jot capture idea',
      run: () => quickNote('note'),
    },
    {
      id: 'quick-list',
      title: 'Quick checklist',
      group: 'Create',
      icon: <ListChecks />,
      shortcut: SHORTCUTS.quickList,
      keywords: 'keep todo shopping list tasks capture',
      run: () => quickNote('list'),
    },
    {
      id: 'new-sheet',
      title: 'New spreadsheet',
      group: 'Create',
      icon: <Sheet />,
      keywords: 'excel xlsx table grid workbook',
      run: () => void A.newSpreadsheet(),
    },
    {
      id: 'formats',
      title: 'Supported formats and conversions',
      group: 'Workspace',
      icon: <FileOutput />,
      keywords: 'docx word xlsx excel csv tsv pdf html export import capability matrix',
      run: () => void dialogs.formats(),
    },
    {
      id: 'new-template',
      title: 'New document from template',
      group: 'Create',
      icon: <LayoutTemplate />,
      shortcut: SHORTCUTS.templates,
      keywords: 'readme meeting notes lecture class daily todo api research',
      run: () => void A.newFromTemplate(),
    },
    {
      id: 'daily-note',
      title: "Open today's daily note",
      group: 'Create',
      icon: <CalendarDays />,
      shortcut: SHORTCUTS.dailyNote,
      keywords: 'journal diary today date',
      run: () => void A.openDailyNote(),
    },
    {
      id: 'new-folder',
      title: 'New folder',
      group: 'Create',
      icon: <FolderPlus />,
      shortcut: SHORTCUTS.newFolder,
      keywords: 'directory create',
      run: () => void A.newFolder(),
    },
    {
      id: 'import-files',
      title: 'Import files…',
      group: 'Create',
      icon: <Upload />,
      keywords: 'upload add markdown',
      run: () => pickImport('files'),
    },
    {
      id: 'import-folder',
      title: 'Import folder…',
      group: 'Create',
      icon: <Upload />,
      keywords: 'upload directory project',
      run: () => pickImport('folder'),
    },
    {
      id: 'import-zip',
      title: 'Import zip archive…',
      group: 'Create',
      icon: <FileArchive />,
      keywords: 'upload archive',
      run: () => pickImport('zip'),
    },
    {
      id: 'import-obsidian',
      title: 'Import Obsidian vault…',
      group: 'Create',
      icon: <Library />,
      keywords: 'switch move migrate notes',
      run: () => pickVault(),
    },
    {
      id: 'quick-open',
      title: 'Open document…',
      group: 'Navigate',
      icon: <Search />,
      shortcut: SHORTCUTS.quickOpen,
      keywords: 'quick open go to file',
      run: () => ui.setOverlay('quickopen'),
    },
    {
      id: 'search',
      title: 'Search everything',
      group: 'Navigate',
      icon: <Search />,
      shortcut: SHORTCUTS.search,
      keywords: 'find global full text',
      run: () => navigate({ name: 'search', q: '' }),
    },
    {
      id: 'home',
      title: 'Go to Home',
      group: 'Navigate',
      icon: <Home />,
      run: () => navigate({ name: 'home' }),
    },
    {
      id: 'all-files',
      title: 'Go to All files',
      group: 'Navigate',
      icon: <FolderInput />,
      keywords: 'explorer browse',
      run: () => navigate({ name: 'folder', id: null }),
    },
    {
      id: 'recent',
      title: 'Go to Recent',
      group: 'Navigate',
      icon: <Clock />,
      run: () => navigate({ name: 'recent' }),
    },
    {
      id: 'favorites',
      title: 'Go to Favorites',
      group: 'Navigate',
      icon: <Star />,
      run: () => navigate({ name: 'favorites' }),
    },
    {
      id: 'tags',
      title: 'Go to Tags',
      group: 'Navigate',
      icon: <Hash />,
      run: () => navigate({ name: 'tags' }),
    },
    {
      id: 'notes',
      title: 'Go to Notes',
      group: 'Navigate',
      icon: <StickyNote />,
      keywords: 'keep sticky memo reminders archive labels',
      run: () => navigate({ name: 'notes' }),
    },
    {
      id: 'table-view',
      title: 'Go to Table',
      group: 'Navigate',
      icon: <Table2 />,
      keywords: 'documents status properties database columns due',
      run: () => navigate({ name: 'table' }),
    },
    {
      id: 'board-view',
      title: 'Go to Board',
      group: 'Navigate',
      icon: <SquareKanban />,
      keywords: 'kanban sprint status columns cards jira',
      run: () => navigate({ name: 'board' }),
    },
    {
      id: 'backlog-view',
      title: 'Go to Backlog',
      group: 'Navigate',
      icon: <Layers />,
      keywords: 'sprint plan tasks board jira',
      run: () => navigate({ name: 'board', view: 'backlog' }),
    },
    {
      id: 'calendar-view',
      title: 'Go to Calendar',
      group: 'Navigate',
      icon: <CalendarDays />,
      keywords: 'month due dates agenda daily notes',
      run: () => navigate({ name: 'calendar' }),
    },
    {
      id: 'tasks-view',
      title: 'Go to Tasks',
      group: 'Navigate',
      icon: <ListChecks />,
      keywords: 'todo checklist due today overdue',
      run: () => navigate({ name: 'tasks' }),
    },
    {
      id: 'random',
      title: 'Open a random document',
      group: 'Navigate',
      icon: <Dices />,
      keywords: 'surprise shuffle rediscover',
      run: openRandom,
    },
    {
      id: 'graph',
      title: 'Open graph view',
      group: 'Navigate',
      icon: <Network />,
      keywords: 'links map connections knowledge',
      run: () => navigate({ name: 'graph' }),
    },
    {
      id: 'trash',
      title: 'Go to Trash',
      group: 'Navigate',
      icon: <Trash2 />,
      keywords: 'deleted restore',
      run: () => navigate({ name: 'trash' }),
    },
    {
      id: 'go-back',
      title: 'Go back',
      group: 'Navigate',
      icon: <ArrowLeft />,
      keywords: 'previous history',
      shortcut: SHORTCUTS.back,
      run: () => void goBack(),
    },
    {
      id: 'go-forward',
      title: 'Go forward',
      group: 'Navigate',
      icon: <ArrowRight />,
      keywords: 'next history',
      shortcut: SHORTCUTS.forward,
      run: goForward,
    },
    {
      id: 'reopen',
      title: 'Reopen closed tab',
      group: 'Navigate',
      icon: <RotateCcw />,
      shortcut: SHORTCUTS.reopenTab,
      run: () => void reopenClosedTab(),
    },
    {
      id: 'toggle-sidebar',
      title: ui.sidebarOpen ? 'Hide sidebar' : 'Show sidebar',
      group: 'View',
      icon: <PanelLeft />,
      shortcut: SHORTCUTS.toggleSidebar,
      run: () => ui.setSidebar(!ui.sidebarOpen),
    },
    {
      id: 'theme-light',
      title: 'Theme: Light',
      group: 'View',
      icon: <Sun />,
      keywords: 'appearance color mode',
      run: () => settings.update({ theme: 'light' }),
    },
    {
      id: 'theme-dark',
      title: 'Theme: Dark',
      group: 'View',
      icon: <Moon />,
      keywords: 'appearance color mode night',
      run: () => settings.update({ theme: 'dark' }),
    },
    {
      id: 'theme-system',
      title: 'Theme: Match system',
      group: 'View',
      icon: <SunMoon />,
      keywords: 'appearance color mode auto',
      run: () => settings.update({ theme: 'system' }),
    },
    ...PALETTES.map((p) => ({
      id: `palette-${p.id}`,
      title: `Color palette: ${p.label}`,
      group: 'View' as const,
      icon: <Palette />,
      keywords: `appearance theme colors ${p.hint}`,
      run: () => settings.update({ palette: p.id }),
    })),
    {
      id: 'settings',
      title: 'Open settings',
      group: 'Workspace',
      icon: <Settings />,
      keywords: 'preferences options',
      run: () => navigate({ name: 'settings' }),
    },
    ...(isNativeApp
      ? []
      : [
          {
            id: 'download-apps',
            title: 'Download the desktop and mobile apps',
            group: 'Workspace' as const,
            icon: <Download />,
            keywords: 'install windows mac linux android app',
            run: () => navigate({ name: 'download' }),
          },
        ]),
    {
      id: 'shortcuts',
      title: 'Keyboard shortcuts',
      group: 'Workspace',
      icon: <Keyboard />,
      keywords: 'keys help hotkeys',
      shortcut: SHORTCUTS.shortcuts,
      run: () => void dialogs.shortcuts(),
    },
    {
      id: 'sprint',
      title: 'Start or end a writing sprint',
      group: 'Workspace',
      icon: <Timer />,
      keywords: 'focus pomodoro timer words writing session stop finish',
      run: () => {
        const sprint = useSprint.getState();
        if (sprint.active) {
          const r = sprint.finish();
          toast({
            message: r?.words
              ? `Sprint: ${r.words.toLocaleString()} word${r.words === 1 ? '' : 's'} in ${r.elapsedMin} min.`
              : 'Sprint ended.',
            tone: 'success',
          });
        } else sprint.start(25);
      },
    },
    {
      id: 'export-workspace',
      title: 'Export workspace as .zip',
      group: 'Workspace',
      icon: <Download />,
      keywords: 'backup download',
      run: () => void A.exportEntry(null, 'zip'),
    },
    {
      id: 'publish-site',
      title: 'Publish workspace as a website',
      group: 'Workspace',
      icon: <Globe />,
      keywords: 'export html site pages blog share static',
      run: () => void A.exportEntry(null, 'site'),
    },
    {
      id: 'new-workspace',
      title: 'New workspace…',
      group: 'Workspace',
      icon: <FolderPlus />,
      run: () => void A.newWorkspace(),
    },
    {
      id: 'empty-trash',
      title: 'Empty Trash…',
      group: 'Workspace',
      icon: <Trash2 />,
      run: () => void A.emptyTrash(),
    },
  ];
  if (canInstall()) {
    cmds.push({
      id: 'install',
      title: 'Install My Doc as an app',
      group: 'Workspace',
      icon: <Download />,
      keywords: 'pwa desktop offline home screen',
      run: () => void installApp(),
    });
  }
  if (doc) {
    const md = isMarkdownName(doc.name);
    cmds.unshift(
      {
        id: 'rename',
        title: `Rename "${doc.name}"…`,
        group: 'Document',
        icon: <PencilLine />,
        run: () => void A.renameEntry(doc.id),
      },
      {
        id: 'reveal',
        title: 'Reveal in Files',
        group: 'Document',
        icon: <LocateFixed />,
        keywords: 'locate show tree sidebar explorer folder',
        run: () => A.revealInFiles(doc.id),
      },
      {
        id: 'show-in-explorer',
        title: 'Show in File Explorer',
        group: 'Document',
        icon: <FolderOpen />,
        keywords: 'reveal open folder finder disk location',
        run: () => void A.showInFileExplorer(doc.id),
      },
      {
        id: 'copy-path',
        title: 'Copy path',
        group: 'Document',
        icon: <Link2 />,
        keywords: 'file path location clipboard absolute full',
        run: () => void A.copyPath(doc.id, 'workspace'),
      },
      {
        id: 'copy-wiki-link',
        title: 'Copy wiki link',
        group: 'Document',
        icon: <Link2 />,
        keywords: 'reference link clipboard',
        run: () => void A.copyPath(doc.id, 'wiki'),
      },
      {
        id: 'move',
        title: 'Move document…',
        group: 'Document',
        icon: <FolderInput />,
        run: () => void A.moveEntries([doc.id]),
      },
      {
        id: 'duplicate',
        title: 'Duplicate document',
        group: 'Document',
        icon: <Copy />,
        run: () => void A.duplicateEntry(doc.id),
      },
      {
        id: 'local-graph',
        title: 'Show local graph',
        group: 'Document',
        icon: <Network />,
        keywords: 'links connections map',
        run: () => navigate({ name: 'graph', id: doc.id }),
      },
      {
        id: 'pin-tab',
        title: useEditor.getState().pinned.includes(doc.id) ? 'Unpin tab' : 'Pin tab',
        group: 'Document',
        icon: <Pin />,
        keywords: 'keep tab',
        run: () => useEditor.getState().tabs.includes(doc.id) && editorActions.togglePin(doc.id),
      },
      {
        id: 'close-others',
        title: 'Close other tabs',
        group: 'Document',
        icon: <X />,
        run: () => void A.closeOtherTabs(doc.id),
      },
      {
        id: 'close-right',
        title: 'Close tabs to the right',
        group: 'Document',
        icon: <X />,
        run: () => void A.closeTabsToRight(doc.id),
      },
      {
        id: 'favorite',
        title: doc.favorite ? 'Remove from favorites' : 'Add to favorites',
        group: 'Document',
        icon: <Star />,
        run: () => void A.toggleFavorite(doc.id),
      },
      {
        id: 'find',
        title: 'Find and replace in document',
        group: 'Document',
        icon: <Search />,
        shortcut: SHORTCUTS.find,
        run: () => sendDocCommand('find'),
      },
      ...(isMarkdownName(doc.name)
        ? [
            {
              id: 'insert-table',
              title: 'Insert or edit table',
              group: 'Document' as const,
              icon: <Table />,
              keywords: 'grid columns rows visual editor',
              run: () => sendDocCommand('insert-table'),
            },
          ]
        : []),
      ...(convertible(doc.name)
        ? [
            {
              id: 'convert',
              title: 'Convert or export…',
              group: 'Document' as const,
              icon: <FileOutput />,
              keywords: 'docx word xlsx excel csv tsv html pdf markdown save as',
              run: () => void dialogs.convert(doc.id),
            },
          ]
        : []),
      ...(ws().isEditable(doc)
        ? [
            {
              id: 'compare',
              title: 'Compare with another document…',
              group: 'Document' as const,
              icon: <GitCompare />,
              keywords: 'diff difference changes',
              run: () => void compareWith(doc.id),
            },
            ...(canReadAloud
              ? [
                  {
                    id: 'read-aloud',
                    title: 'Read aloud',
                    group: 'Document' as const,
                    icon: <Volume2 />,
                    keywords: 'listen speak voice audio',
                    run: () => sendDocCommand('read-aloud'),
                  },
                ]
              : []),
          ]
        : []),
      {
        id: 'share-image',
        title: 'Share as image',
        group: 'Document',
        icon: <ImageIcon />,
        keywords: 'card picture quote png copy social instagram',
        run: () => sendDocCommand('share-image'),
      },
      {
        id: 'export-doc',
        title: 'Export document',
        group: 'Document',
        icon: <Download />,
        keywords: 'download markdown',
        run: () => void A.exportEntry(doc.id, 'file'),
      },
      {
        id: 'delete',
        title: 'Move document to Trash',
        group: 'Document',
        icon: <Trash2 />,
        keywords: 'delete remove',
        run: () => void A.trashEntries([doc.id]),
      },
      {
        id: 'typewriter',
        title: settings.typewriter ? 'Turn off typewriter scrolling' : 'Typewriter scrolling',
        group: 'View',
        icon: <AlignVerticalJustifyCenter />,
        keywords: 'center line writing focus',
        run: () => settings.update({ typewriter: !settings.typewriter }),
      },
      ...(A.roomForTwo()
        ? [
            {
              id: 'side-by-side',
              title: useEditor.getState().panes
                ? 'Close side by side'
                : 'Two documents side by side',
              group: 'View' as const,
              icon: <SquareSplitHorizontal />,
              shortcut: SHORTCUTS.sideBySide,
              keywords: 'split pane two compare beside window',
              run: A.toggleSideBySide,
            },
          ]
        : []),
      {
        id: 'focus',
        title: ui.focusMode ? 'Exit focus mode' : 'Focus mode',
        group: 'View',
        icon: <Focus />,
        shortcut: SHORTCUTS.focusMode,
        keywords: 'zen distraction free',
        run: () => ui.setFocusMode(!ui.focusMode),
      },
    );
    for (const tool of TOOLS) {
      const forMd = ![
        'find',
        'replace',
        'wrap',
        'goto-line',
        'sort-lines',
        'case',
        'trim',
      ].includes(tool.id);
      if (tool.group === 'history' || forMd !== md || tool.id === 'find') continue;
      // It has its own command, which also works while reading.
      if (tool.id === 'comment') continue;
      cmds.push({
        id: `tool-${tool.id}`,
        title: `${tool.group === 'insert' ? 'Insert' : 'Format'}: ${tool.label}`,
        group: 'Format',
        icon: tool.icon,
        shortcut: tool.shortcut,
        run: () => sendDocCommand(`tool:${tool.id}`),
      });
    }
    if (md) {
      cmds.unshift(
        {
          id: 'toggle-preview',
          title: 'Switch between source and reading',
          group: 'View',
          icon: <Eye />,
          shortcut: SHORTCUTS.toggleMode,
          keywords: 'edit render preview markdown',
          run: () => sendDocCommand('toggle-mode'),
        },
        {
          id: 'toggle-rich',
          title: 'Rich editing (edit the formatted document)',
          group: 'View',
          icon: <PencilLine />,
          shortcut: SHORTCUTS.richMode,
          keywords: 'wysiwyg visual live preview word',
          run: () => sendDocCommand('rich'),
        },
        {
          id: 'sync-scroll',
          title: settings.syncScroll
            ? 'Turn off scroll sync in split view'
            : 'Sync scrolling in split view',
          group: 'View',
          icon: <Columns2 />,
          keywords: 'split scroll lock',
          run: () => settings.update({ syncScroll: !settings.syncScroll }),
        },
        ...BLOCK_STYLES.slice(0, 4).map((st): Command => ({
          id: `style-${st.type}`,
          title: `Format: ${st.label}`,
          group: 'Format',
          icon: <Type />,
          shortcut: st.shortcut,
          keywords: 'heading paragraph style',
          run: () => sendDocCommand(`style:${st.type}`),
        })),
        {
          id: 'toggle-split',
          title: 'Toggle split view',
          group: 'View',
          icon: <Columns2 />,
          shortcut: SHORTCUTS.splitView,
          keywords: 'side by side',
          run: () => sendDocCommand('split'),
        },
        {
          id: 'reading',
          title: ui.readingMode ? 'Exit reading mode' : 'Reading mode',
          group: 'View',
          icon: <BookOpen />,
          shortcut: SHORTCUTS.readingMode,
          run: () => ui.setReadingMode(!ui.readingMode),
        },
        {
          id: 'panel',
          title: ui.rightPanelOpen ? 'Hide side panel' : 'Show side panel (outline, links, info)',
          group: 'View',
          icon: <PanelRight />,
          shortcut: SHORTCUTS.togglePanel,
          keywords: 'outline backlinks',
          run: toggleSidePanel,
        },
        ...(cloudAvailable
          ? [
              {
                id: 'share',
                title: 'Share…',
                group: 'Document' as const,
                icon: <Users />,
                keywords: 'collaborate invite link google live edit',
                run: () => void dialogs.share(doc.id),
              },
              ...(useShares.getState().bindings[doc.id] &&
              !useShares.getState().bindings[doc.id]!.file
                ? [
                    {
                      id: 'share-history',
                      title: 'Shared history: who changed what',
                      group: 'Document' as const,
                      icon: <History />,
                      keywords: 'blame authors changes collaborators line',
                      run: () => void dialogs.shareHistory(doc.id),
                    },
                  ]
                : []),
            ]
          : []),
        {
          id: 'history',
          title: 'Version history',
          group: 'Document',
          icon: <History />,
          keywords: 'versions restore compare',
          run: () => void dialogs.history(doc.id),
        },
        {
          id: 'comment',
          title: 'Comment on selection…',
          group: 'Document',
          icon: <MessageSquarePlus />,
          shortcut: SHORTCUTS.comment,
          keywords: 'note annotate review remark add',
          run: () => sendDocCommand('comment'),
        },
        {
          id: 'move-out',
          title: 'Move selection to a new document…',
          group: 'Document',
          icon: <FileOutput />,
          keywords: 'extract split note refactor',
          run: () => sendDocCommand('move-out'),
        },
        {
          id: 'save-block',
          title: 'Save selection as a reusable block…',
          group: 'Document',
          icon: <Blocks />,
          keywords: 'template snippet building block',
          run: () => sendDocCommand('save-block'),
        },
        {
          id: 'name-version',
          title: 'Save a named version…',
          group: 'Document',
          icon: <Bookmark />,
          keywords: 'history snapshot checkpoint keep',
          run: () => void nameVersion(doc.id),
        },
        {
          id: 'slideshow',
          title: 'Start slideshow',
          group: 'Document',
          icon: <Presentation />,
          keywords: 'slides present presentation full screen',
          run: () => void dialogs.slides(doc.id),
        },
        {
          id: 'icon',
          title: 'Change document icon…',
          group: 'Document',
          icon: <Smile />,
          keywords: 'emoji',
          run: () => void changeIcon(doc.id),
        },
        {
          id: 'save-template',
          title: 'Save as template',
          group: 'Document',
          icon: <LayoutTemplate />,
          keywords: 'reuse copy',
          run: () => void A.saveAsTemplate(doc.id),
        },
        {
          id: 'tag',
          title: 'Add tag…',
          group: 'Document',
          icon: <Tag />,
          run: () => void A.addTagTo(doc.id),
        },
        {
          id: 'export-html',
          title: 'Export as HTML',
          group: 'Document',
          icon: <Download />,
          run: () => void A.exportEntry(doc.id, 'html'),
        },
        {
          id: 'export-txt',
          title: 'Export as plain text',
          group: 'Document',
          icon: <Download />,
          keywords: 'txt',
          run: () => void A.exportEntry(doc.id, 'txt'),
        },
        {
          id: 'export-pdf',
          title: 'Export as PDF',
          group: 'Document',
          icon: <Download />,
          keywords: 'save pdf',
          run: () => void A.exportEntry(doc.id, 'pdf'),
        },
        ...(canPrint
          ? [
              {
                id: 'print',
                title: 'Print or save as PDF with the system dialog',
                group: 'Document' as const,
                icon: <Printer />,
                keywords: 'print pdf',
                run: () => void A.exportEntry(doc.id, 'print'),
              },
            ]
          : []),
      );
    }
  }
  return aonEnabled() ? cmds : cmds.filter((c) => !/aon/i.test(c.id));
}
