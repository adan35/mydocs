import { ArchiveRestore, ClipboardPaste, Copy, Download, Keyboard } from 'lucide-react';
import { useSettings, type Settings } from '@/app/settings-store';
import { canWatchFolders } from '@/app/folder-sync';
import { useApp } from '@/app/app-store';
import { stopAon, useAon } from '@/app/aon/chat';
import { dialogs } from '@/app/dialog-store';
import * as A from '@/app/actions';
import { formatBytes } from '@/domain/names';
import { Page } from '../components/Page';
import { PaletteGrid } from '../components/ThemePicker';
import { Row, Section, SettingsQuery, useSettingMark } from '../components/Section';
import { Filter } from '../components/Filter';
import { PALETTES } from '@/app/themes';
import { AccountSection, AiSection } from '../share/AccountSettings';
import { MeetingSection } from '../aon/MeetingSettings';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { bookmarklet } from '@/app/clipper';
import { toast } from '@/app/toast-store';
import { installedVersion, isNativeApp, updateMode } from '@/platform';
import { checkNow, installUpdate, useUpdates } from '@/app/updates';
import { navigate } from '@/app/router';
import { backup, canBackUpAutomatically, useBackup } from '@/app/backup';
import { BackupStatus } from '../components/WorkspaceSafety';

function Segmented<T extends string | number>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: [T, string][];
  onChange(v: T): void;
  label: string;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="segmented w-full max-w-full">
      {options.map(([v, l]) => (
        <button
          key={String(v)}
          type="button"
          role="radio"
          aria-checked={value === v}
          tabIndex={value === v ? 0 : -1}
          onKeyDown={(e) => {
            const step =
              e.key === 'ArrowRight' || e.key === 'ArrowDown'
                ? 1
                : e.key === 'ArrowLeft' || e.key === 'ArrowUp'
                  ? -1
                  : 0;
            if (!step && e.key !== 'Home' && e.key !== 'End') return;
            e.preventDefault();
            const index = options.findIndex(([option]) => option === v);
            const next =
              e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? options.length - 1
                  : (index + step + options.length) % options.length;
            onChange(options[next]![0]);
            const radios =
              e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="radio"]');
            radios?.[next]?.focus();
          }}
          className="tap segment min-w-0 flex-1 px-1 sm:px-2.5"
          onClick={() => onChange(v)}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

/** Installs the clipper bookmarklet. It has no use inside the desktop and mobile apps. */
function ClipperSection() {
  const link = useRef<HTMLAnchorElement>(null);
  const appUrl = `${location.origin}${location.pathname}`;
  useEffect(() => {
    // Set as an attribute: a javascript: address isn't something JSX should carry.
    link.current?.setAttribute('href', bookmarklet(appUrl));
  }, [appUrl]);
  if (isNativeApp) return null;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(bookmarklet(appUrl));
      toast({
        message: 'Bookmarklet copied. Paste it into a new bookmark’s address.',
        tone: 'success',
      });
    } catch {
      toast({
        message: 'Copying was blocked. Drag the button to your bookmarks bar instead.',
        tone: 'error',
      });
    }
  };
  return (
    <Section
      title="Web clipper"
      description="Keep a page from any website as a note in your Inbox folder."
    >
      <Row
        label="Clip to My Doc"
        keywords="bookmarklet bookmark save web page copy"
        hint="Drag this button to your bookmarks bar, or right-click it and choose Bookmark link. On a page, select what matters and click the bookmark."
      >
        <div className="flex flex-wrap gap-2">
          <a
            ref={link}
            className="btn btn-secondary cursor-grab"
            onClick={(e) => e.preventDefault()}
            title="Drag me to the bookmarks bar"
          >
            <ClipboardPaste size={16} aria-hidden /> Clip to My Doc
          </a>
          <button type="button" className="btn btn-secondary" onClick={() => void copy()}>
            <Copy size={16} aria-hidden /> Copy
          </button>
        </div>
      </Row>
    </Section>
  );
}

/** Automatic backup (or a reminder where the browser can't write files), and restoring one. */
function BackupRows() {
  const { folder, state, encrypted } = useBackup();
  const reminders = useSettings((s) => s.backupReminders);
  const update = useSettings((s) => s.update);
  const picker = useRef<HTMLInputElement>(null);
  const auto = canBackUpAutomatically();
  return (
    <>
      {auto && (
        <Row
          label="Daily backup"
          keywords="automatic folder password encrypted encryption OneDrive Google Drive back up now turn off"
          hint={
            <>
              <BackupStatus />{' '}
              {folder
                ? `Saved to “${folder}” on each day something changed. Keeps the last 7 days, and one a month for a year. ${encrypted ? 'Encrypted with your password.' : 'Not encrypted: choose Change to add a password.'}`
                : 'Pick a folder and a password once. Every day you use My Doc and something changed, it saves an encrypted copy there. A folder synced by OneDrive or Google Drive also protects you if this computer breaks.'}
            </>
          }
        >
          <div className="flex flex-wrap gap-2 sm:justify-end">
            {folder ? (
              <>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={state === 'running'}
                  onClick={() => void backup.now()}
                >
                  {state === 'needs-permission' ? 'Allow' : 'Back up now'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={state === 'running'}
                  onClick={() => void backup.setUp()}
                >
                  Change…
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={state === 'running'}
                  onClick={() => void backup.turnOff()}
                >
                  Turn off
                </button>
              </>
            ) : (
              <button type="button" className="btn btn-primary" onClick={() => void backup.setUp()}>
                Set up…
              </button>
            )}
          </div>
        </Row>
      )}
      {!folder && (
        <Row
          label="Backup reminders"
          keywords="remind weekly notification"
          hint={
            <>
              {!auto && (
                <>
                  <BackupStatus /> {isNativeApp ? 'This app' : 'This browser'} can’t save backups by
                  itself{isNativeApp ? '' : ' (Chrome, Edge and the desktop app can)'}.{' '}
                </>
              )}
              Reminds you once a week, only if something changed since your last backup.
            </>
          }
          htmlFor="backup-reminders"
        >
          <Toggle
            id="backup-reminders"
            checked={reminders}
            onChange={(backupReminders) => update({ backupReminders })}
          />
        </Row>
      )}
      <Row
        label="Restore a backup"
        keywords="import recover"
        hint="Opens a backup as a new workspace, with its password if it is encrypted. Nothing you have now is changed. Trash, version history and favorites are not part of a backup."
      >
        <input
          ref={picker}
          type="file"
          accept=".zip,.enc,application/zip"
          aria-label="Backup file"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void A.restoreBackup(file);
          }}
        />
        <button type="button" className="btn btn-secondary" onClick={() => picker.current?.click()}>
          <ArchiveRestore size={16} aria-hidden /> Restore…
        </button>
      </Row>
    </>
  );
}

function UpdatesSection() {
  const status = useUpdates((u) => u.status);
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    void installedVersion().then(setVersion, () => setVersion(null));
  }, []);
  const busy = status.phase === 'checking' || status.phase === 'installing';
  const message = {
    idle: 'My Doc checks for updates in the background.',
    checking: 'Checking…',
    current: 'You have the latest version.',
    available: status.phase === 'available' ? `Version ${status.version} is available.` : '',
    installing: 'Installing the update…',
    ready: 'Restarting…',
    error: status.phase === 'error' ? `Could not check: ${status.message}` : '',
  }[status.phase];
  return (
    <Section title="Updates" description="Updates are signed and verified before they install.">
      <Row label="Version" keywords="check for updates upgrade signed verified" hint={message}>
        <div className="flex items-center gap-3">
          {version && <span className="text-[14px] text-charcoal">{version}</span>}
          {status.phase === 'available' ? (
            <button type="button" className="btn btn-primary" onClick={() => void installUpdate()}>
              {status.download ? 'Download update' : 'Install and restart'}
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-secondary"
              disabled={busy}
              onClick={() => void checkNow()}
            >
              Check for updates
            </button>
          )}
        </div>
      </Row>
    </Section>
  );
}

function PaletteSetting({ children }: { children: ReactNode }) {
  const mark = useSettingMark(
    `Color palette colour theme ${PALETTES.map((p) => p.label).join(' ')}`,
  );
  return (
    <div {...mark} className="px-1 pt-2">
      {children}
    </div>
  );
}

function ResetSettings() {
  const reset = useSettings((s) => s.reset);
  return (
    <div {...useSettingMark('Reset settings to defaults restore')} className="mt-2 text-center">
      <button type="button" className="tap text-xs text-steel hover:underline" onClick={reset}>
        Reset settings to defaults
      </button>
    </div>
  );
}

function Toggle({
  checked,
  onChange,
  id,
}: {
  checked: boolean;
  onChange(v: boolean): void;
  id: string;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      className="tap switch"
      onClick={() => onChange(!checked)}
    >
      <span className="switch-track" aria-hidden>
        <span className="switch-knob" />
      </span>
    </button>
  );
}

function SettingsList({ searching }: { searching: boolean }) {
  const s = useSettings();
  const set = (patch: Partial<Settings>) => s.update(patch);
  const session = useApp((st) => st.session);
  const persistent = useApp((st) => st.persistentStorage);
  const provider = useApp((st) => st.provider);
  const [usage, setUsage] = useState<{ usage?: number; quota?: number } | null>(null);
  useEffect(() => {
    navigator.storage?.estimate?.().then(setUsage, () => setUsage(null));
  }, []);
  const tree = session?.workspace.tree;

  return (
    <>
      <AccountSection />
      <AiSection />
      <Section
        title="Storage & backups"
        description="Documents are stored on this device. A backup is a zip with a separate copy of them."
      >
        <BackupRows />
        <Row label="Provider" keywords="IndexedDB location">
          <span className="text-[14px] text-charcoal">
            {isNativeApp ? 'On-device storage (IndexedDB)' : provider.label}
          </span>
        </Row>
        <Row
          label="Workspace"
          keywords="rename export download zip"
          hint={
            tree
              ? `${tree.liveFiles().length} files · ${tree.liveEntries().filter((e) => e.kind === 'folder').length} folders`
              : undefined
          }
        >
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void A.renameWorkspace()}
            >
              Rename
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void A.exportEntry(null, 'zip')}
            >
              <Download size={16} aria-hidden /> Export backup .zip
            </button>
          </div>
        </Row>
        <Row
          label="Storage used"
          keywords="disk space size quota"
          hint={
            isNativeApp
              ? 'Stored in app data. Keep a separate backup before clearing app data or uninstalling.'
              : persistent
                ? 'Persistent storage is enabled. Clearing app or site data still removes documents; keep a separate backup.'
                : 'The browser may clear this data under storage pressure. Export regularly to keep a backup.'
          }
        >
          <span className="text-[14px] text-charcoal">
            {usage?.usage !== undefined
              ? `${formatBytes(usage.usage)}${usage.quota ? ` of ${formatBytes(usage.quota)}` : ''}`
              : 'Unknown'}
          </span>
        </Row>
        <Row
          label="Delete workspace"
          keywords="remove erase"
          hint="Permanently removes this workspace from this device. Export a backup first."
        >
          <button
            type="button"
            className="btn btn-secondary text-danger"
            onClick={() => void A.deleteWorkspace()}
          >
            Delete…
          </button>
        </Row>
      </Section>

      <Section
        title="AON"
        description="AON is the built-in assistant. Hide it and it disappears from the sidebar, Home, the editor, spreadsheets and the command palette."
      >
        <Row
          label="Ask AON"
          keywords="AI assistant chat"
          hint="Turn this off to hide AON everywhere: sidebar, Home, editor and shortcuts."
          htmlFor="show-aon"
        >
          <Toggle
            id="show-aon"
            checked={s.showAon}
            onChange={(showAon) => {
              set({ showAon });
              if (!showAon) stopAon();
              if (!showAon) useAon.getState().setOpen(false);
            }}
          />
        </Row>
        {s.showAon && (
          <Row
            label="Button on pages"
            hint="A small button at the bottom of the page to ask about what you see. It appears once AI is set up, and steps aside while you type."
            htmlFor="show-ask-bar"
          >
            <Toggle
              id="show-ask-bar"
              checked={s.showAskBar}
              onChange={(showAskBar) => set({ showAskBar })}
            />
          </Row>
        )}
        {s.showAon && (
          <Row
            label="Brief every morning"
            keywords="automatic daily summary AI"
            hint="AON writes your daily brief by itself the first time you open Home each day. It uses your AI key once a day."
            htmlFor="auto-brief"
          >
            <Toggle
              id="auto-brief"
              checked={s.autoBrief}
              onChange={(autoBrief) => set({ autoBrief })}
            />
          </Row>
        )}
        {s.showAon && (
          <Row
            label="Show AON"
            keywords="Hudhud mascot bird AI"
            hint="The little hoopoe character that shows what AON is doing. Off keeps Ask AON but hides the character."
            htmlFor="show-hudhud"
          >
            <Toggle
              id="show-hudhud"
              checked={s.showHudhud}
              onChange={(showHudhud) => set({ showHudhud })}
            />
          </Row>
        )}
      </Section>
      <MeetingSection />
      <Section title="Appearance">
        <Row label="Theme" keywords="dark mode light system night colour">
          <Segmented
            label="Theme"
            value={s.theme}
            onChange={(theme) => set({ theme })}
            options={[
              ['light', 'Light'],
              ['dark', 'Dark'],
              ['system', 'System'],
            ]}
          />
        </Row>
        <PaletteSetting>
          <p className="px-3 text-[14px] text-ink">Color palette</p>
          <p className="px-3 text-caption text-steel">
            Each palette has a light and a dark version. Switch quickly from the palette button next
            to the sidebar's theme button.
          </p>
          <PaletteGrid />
        </PaletteSetting>
        <Row
          label="Density"
          keywords="comfortable compact"
          hint="Spacing in the sidebar and lists."
        >
          <Segmented
            label="Density"
            value={s.density}
            onChange={(density) => set({ density })}
            options={[
              ['comfortable', 'Comfortable'],
              ['compact', 'Compact'],
            ]}
          />
        </Row>
        <Row
          label="Text size"
          keywords="font size zoom bigger smaller"
          hint="Editor and reader."
          htmlFor="font-size"
        >
          <div className="flex w-full items-center gap-3">
            <input
              id="font-size"
              type="range"
              min={13}
              max={22}
              step={1}
              value={s.fontSize}
              onChange={(e) => set({ fontSize: Number(e.target.value) })}
              className="min-w-0 flex-1 accent-[var(--primary)]"
            />
            <span className="w-10 text-right text-caption text-steel">{s.fontSize}px</span>
          </div>
        </Row>
        <Row label="Reading width" keywords="narrow normal wide full page">
          <Segmented
            label="Reading width"
            value={s.readingWidth}
            onChange={(readingWidth) => set({ readingWidth })}
            options={[
              ['narrow', 'Narrow'],
              ['normal', 'Normal'],
              ['wide', 'Wide'],
              ['full', 'Full'],
            ]}
          />
        </Row>
        <Row
          label="Table row height"
          keywords="compact medium"
          hint="Tables in documents and spreadsheets. Full shows every row whole; Compact keeps each row to one line, like a spreadsheet."
        >
          <Segmented
            label="Table row height"
            value={s.tableRowHeight}
            onChange={(tableRowHeight) => set({ tableRowHeight })}
            options={[
              ['default', 'Compact'],
              ['normal', 'Normal'],
              ['medium', 'Medium'],
              ['full', 'Full'],
            ]}
          />
        </Row>
      </Section>

      <Section title="Editor">
        <Row label="Editor font" keywords="monospace sans serif typeface">
          <Segmented
            label="Editor font"
            value={s.editorFont}
            onChange={(editorFont) => set({ editorFont })}
            options={[
              ['mono', 'Monospace'],
              ['sans', 'Sans serif'],
            ]}
          />
        </Row>
        <Row label="Open Markdown in" keywords="default view mode source split rich read preview">
          <Segmented
            label="Default view"
            value={s.defaultViewMode}
            onChange={(defaultViewMode) => set({ defaultViewMode })}
            options={[
              ['edit', 'Source'],
              ['split', 'Split'],
              ['rich', 'Rich'],
              ['preview', 'Read'],
            ]}
          />
        </Row>
        <Row
          label="Keep single line breaks"
          keywords="newline"
          hint="Shows each line on its own, as Obsidian does. Off joins the lines of a paragraph, as standard Markdown does."
          htmlFor="line-breaks"
        >
          <Toggle
            id="line-breaks"
            checked={s.lineBreaks}
            onChange={(lineBreaks) => set({ lineBreaks })}
          />
        </Row>
        <Row label="Sync scrolling in split view" htmlFor="sync-scroll">
          <Toggle
            id="sync-scroll"
            checked={s.syncScroll}
            onChange={(syncScroll) => set({ syncScroll })}
          />
        </Row>
        <Row label="Formatting toolbar" keywords="ribbon show hide" htmlFor="toolbar">
          <Toggle
            id="toolbar"
            checked={s.formatToolbar}
            onChange={(formatToolbar) => set({ formatToolbar })}
          />
        </Row>
        <Row label="Names on toolbar buttons" keywords="labels ribbon" htmlFor="toolbar-labels">
          <Toggle
            id="toolbar-labels"
            checked={s.toolbarLabels}
            onChange={(toolbarLabels) => set({ toolbarLabels })}
          />
        </Row>
        <Row label="Word wrap" keywords="long lines" htmlFor="wrap">
          <Toggle id="wrap" checked={s.wordWrap} onChange={(wordWrap) => set({ wordWrap })} />
        </Row>
        <Row label="Line numbers" htmlFor="lines">
          <Toggle
            id="lines"
            checked={s.lineNumbers}
            onChange={(lineNumbers) => set({ lineNumbers })}
          />
        </Row>
        <Row label="Spellcheck" keywords="spell check spelling" htmlFor="spell">
          <Toggle
            id="spell"
            checked={s.spellcheck}
            onChange={(spellcheck) => set({ spellcheck })}
          />
        </Row>
        <Row
          label="Typewriter scrolling"
          hint="Keeps the line you're writing near the middle of the screen."
          htmlFor="typewriter"
        >
          <Toggle
            id="typewriter"
            checked={s.typewriter}
            onChange={(typewriter) => set({ typewriter })}
          />
        </Row>
        <Row label="Tab size" keywords="indent indentation spaces">
          <Segmented
            label="Tab size"
            value={s.tabSize}
            onChange={(tabSize) => set({ tabSize })}
            options={[
              [2, '2'],
              [4, '4'],
            ]}
          />
        </Row>
        <Row
          label="Autosave delay"
          keywords="auto save fast normal relaxed"
          hint="How long after you stop typing before saving. Check the document status to confirm your changes are saved."
        >
          <Segmented
            label="Autosave delay"
            value={s.autosaveDelay}
            onChange={(autosaveDelay) => set({ autosaveDelay })}
            options={[
              [300, 'Fast'],
              [700, 'Normal'],
              [2000, 'Relaxed'],
            ]}
          />
        </Row>
      </Section>

      {canWatchFolders() && (
        <Section
          title="Folders on disk"
          description="For folders you imported from your computer. You can also change this for one folder from its menu."
        >
          <Row
            label="Sync folders in real time"
            keywords="live linked"
            hint="Keeps each folder the same here and on your computer. Files you add, edit, rename, move or delete change on both sides."
            htmlFor="live-folders"
          >
            <Toggle
              id="live-folders"
              checked={s.liveFolderSync}
              onChange={(liveFolderSync) => set({ liveFolderSync })}
            />
          </Row>
          <Row
            label="When a file is deleted on disk"
            keywords="ask me move to trash"
            hint="In folders synced in real time. Removed files go to Trash, where you can restore them."
          >
            <Segmented
              label="When a file is deleted on disk"
              value={s.diskDeleteAction}
              onChange={(diskDeleteAction) => set({ diskDeleteAction })}
              options={[
                ['ask', 'Ask me'],
                ['remove', 'Move to Trash'],
              ]}
            />
          </Row>
        </Section>
      )}

      <Section title="Daily notes">
        <Row
          label="Daily notes folder"
          hint="Today's note opens with Ctrl/Cmd + Shift + D. Use / for subfolders."
          htmlFor="daily-folder"
        >
          <input
            id="daily-folder"
            className="input h-8"
            value={s.dailyFolder}
            onChange={(e) => set({ dailyFolder: e.target.value })}
            onBlur={(e) => set({ dailyFolder: e.target.value.trim() || 'Daily notes' })}
          />
        </Row>
      </Section>

      <Section title="Writing">
        <Row
          label="Daily goal"
          keywords="word count target"
          hint="Words to write a day, shown on Home with your streak. 0 turns the goal off."
          htmlFor="daily-words-goal"
        >
          <input
            id="daily-words-goal"
            type="number"
            min={0}
            max={100000}
            step={50}
            className="input h-8 w-28"
            value={s.dailyWordsGoal}
            onChange={(e) => set({ dailyWordsGoal: Math.max(0, Number(e.target.value) || 0) })}
          />
        </Row>
      </Section>

      <ClipperSection />

      <Section title="Keyboard">
        <Row
          label="Keyboard shortcuts"
          keywords="hotkeys keys"
          hint="Custom shortcuts are planned for a later version."
        >
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void dialogs.shortcuts()}
          >
            <Keyboard size={16} aria-hidden /> View shortcuts
          </button>
        </Row>
      </Section>

      {updateMode && <UpdatesSection />}

      {!isNativeApp && (
        <Section title="Apps" description="The same My Doc, installed on your computer or phone.">
          <Row
            label="Desktop and mobile apps"
            keywords="download install phone"
            hint="Windows, macOS, Linux and Android."
          >
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => navigate({ name: 'download' })}
            >
              <Download size={16} aria-hidden /> Download
            </button>
          </Row>
        </Section>
      )}

      {!searching && (
        <>
          <img
            src="/favicon.svg"
            alt=""
            width={32}
            height={32}
            className="mx-auto mb-2 rounded-lg"
          />
          <p className="text-center text-xs text-stone">
            My Doc · Local storage, portable documents · Your backups are yours to keep.
          </p>
        </>
      )}
      <ResetSettings />
    </>
  );
}

export function SettingsView() {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const searching = !!query.trim();
  // Watches the page itself: a row's text can also change with an AI key, a backup or a sign-in.
  useEffect(() => {
    const count = () =>
      setFound(list.current!.querySelectorAll('[data-setting]:not([data-miss])').length);
    count();
    const observer = new MutationObserver(count);
    observer.observe(list.current!, {
      subtree: true,
      childList: true,
      attributeFilter: ['data-miss'],
    });
    return () => observer.disconnect();
  }, []);

  return (
    <Page title="Settings">
      <div className="sticky top-0 z-10 -mx-1 mb-6 bg-canvas px-1 py-2">
        <Filter
          value={query}
          onChange={(q) => {
            setQuery(q);
            list.current?.closest('.scroll-area')?.scrollTo(0, 0);
          }}
          label="Search settings"
          placeholder="Search settings"
        />
      </div>
      <p role="status" className={searching && !found ? 'py-10 text-center text-steel' : 'sr-only'}>
        {!searching
          ? ''
          : found
            ? `${found} ${found === 1 ? 'setting' : 'settings'} found`
            : `No settings match “${query.trim()}”.`}
      </p>
      <div ref={list}>
        <SettingsQuery value={query}>
          <SettingsList searching={searching} />
        </SettingsQuery>
      </div>
    </Page>
  );
}
