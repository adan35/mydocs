import { useEffect } from 'react';
import { matches, OLD_SHORTCUTS, SHORTCUTS } from '@/app/shortcuts';
import { useUi } from '@/app/ui-store';
import { useRouter, navigate, goBack, goForward } from '@/app/router';
import { editorActions, useEditor } from '@/app/editor-store';
import * as A from '@/app/actions';
import { quickNote, useNotesUi } from '@/app/notes';
import { toggleAon, toggleAonFull } from '@/app/aon/chat';
import { isMac } from '../hooks';
import { reopenClosedTab, sendDocCommand, toggleSidePanel } from '../doc-commands';
import { dialogs } from '@/app/dialog-store';
import { closeMenu } from '../components/Menu';

function inTextField(target: EventTarget | null) {
  const el = target as HTMLElement | null;
  if (!el) return false;
  if (el.closest('.cm-editor')) return true;
  return (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'SELECT' ||
    el.isContentEditable
  );
}

/** Focus is in the left panel, or the pointer is over it and no text field has focus. */
function inSidebar(target: EventTarget | null) {
  const nav = document.querySelector('nav[aria-label="Workspace"]');
  return !!nav && (nav.contains(target as Node) || (!inTextField(target) && nav.matches(':hover')));
}

/** The key is on its way to an open dialog or menu, which handles its own keys. */
function inOverlay(target: EventTarget | null) {
  return target instanceof Element && !!target.closest('[role="dialog"], [role="menu"]');
}

/** The pane Select all works in: the nearest marked pane, else the sidebar, side panel or main area. */
const scopeOf = (n: EventTarget | null) =>
  (n instanceof Element ? n : document.body).closest<HTMLElement>(
    '[data-select-scope], nav, aside, main',
  );
let lastScope: HTMLElement | null = null;

/** App-wide keyboard shortcuts. Editor-specific ones live in the editor keymap. */
export function useGlobalShortcuts() {
  useEffect(() => {
    const onPointer = (e: PointerEvent) => (lastScope = scopeOf(e.target));
    const onKey = (e: KeyboardEvent) => {
      // Modal controls own their keys. A save/rename prompt must not create files,
      // change documents or open another overlay behind itself.
      const m = (s: string) => matches(e, s, isMac);
      /** The shortcut, or one of its older keys. */
      const k = (name: keyof typeof SHORTCUTS) =>
        m(SHORTCUTS[name]) || !!OLD_SHORTCUTS[name]?.some(m);
      const run = (fn: () => void) => {
        e.preventDefault();
        e.stopPropagation();
        fn();
      };
      if (document.querySelector('[role="dialog"], [role="menu"]')) {
        // Still keep browser-owned keys (print, downloads, address bar) from firing behind a dialog.
        if (k('quickOpen') || k('aon') || k('palette') || k('shortcuts')) e.preventDefault();
        // Focus can be lost while an overlay is open, and then no key reaches it. Escape closes
        // the top-most one from here, so there is always a way out without the pointer.
        if (e.key === 'Escape' && !inOverlay(e.target)) {
          if (document.querySelector('[role="menu"]')) return run(closeMenu);
          const ui = useUi.getState();
          if (ui.overlay) return run(() => ui.setOverlay(null));
          if (ui.drawerOpen) return run(() => ui.setDrawer(false));
        }
        return;
      }
      const ui = useUi.getState();
      const route = useRouter.getState().route;
      const onDoc = route.name === 'doc';
      if (m(SHORTCUTS.palette) || m(SHORTCUTS.paletteAlt))
        return run(() => ui.setOverlay(ui.overlay === 'palette' ? null : 'palette'));
      if (m(SHORTCUTS.shortcuts) || (m('Shift+?') && !inTextField(e.target)))
        return run(() => void dialogs.shortcuts());
      if (k('quickOpen'))
        return run(() => ui.setOverlay(ui.overlay === 'quickopen' ? null : 'quickopen'));
      if (m(SHORTCUTS.search)) return run(() => navigate({ name: 'search', q: '' }));
      // Mod+N also works where the browser doesn't reserve it (the installed and desktop apps).
      // On the Notes page it starts a note instead.
      if (m('Mod+N') && route.name === 'notes')
        return run(() => useNotesUi.getState().setComposer('note'));
      if (m(SHORTCUTS.newDoc) || m('Mod+N')) return run(() => void A.chooseNewDocument());
      if (k('templates')) return run(() => void A.newFromTemplate());
      if (m(SHORTCUTS.newFolder)) return run(() => void A.newFolder());
      if (k('dailyNote')) return run(() => void A.openDailyNote());
      if (m(SHORTCUTS.quickNote)) return run(() => quickNote('note'));
      if (m(SHORTCUTS.quickList)) return run(() => quickNote('list'));
      if (m(SHORTCUTS.toggleSidebar))
        return run(() =>
          matchMedia('(max-width: 1099px)').matches
            ? ui.setDrawer(!ui.drawerOpen)
            : ui.setSidebar(!ui.sidebarOpen),
        );
      if (m(SHORTCUTS.togglePanel)) return run(toggleSidePanel);
      if (k('aon')) return run(toggleAon);
      if (k('aonFull')) return run(toggleAonFull);
      if (m(SHORTCUTS.back)) return run(() => void goBack());
      if (m(SHORTCUTS.forward)) return run(goForward);
      if (k('nextFile')) return run(() => ui.requestTreeStep(1));
      if (k('prevFile')) return run(() => ui.requestTreeStep(-1));
      if (k('reopenTab')) return run(() => void reopenClosedTab());
      // Editors, inputs and the sheet grid select their own content. Anywhere else the browser would
      // select the whole page (sidebar included): select the focused pane's content instead.
      if (
        m('Mod+A') &&
        !inTextField(e.target) &&
        !(e.target as Element).closest?.('[role="grid"]')
      ) {
        // Focus on the page itself or on <main> (after a click on plain text): use the last pane clicked.
        const t = scopeOf(e.target);
        const scope = t && !t.matches('main') ? t : lastScope?.isConnected ? lastScope : t;
        return run(() => {
          if (scope) getSelection()?.selectAllChildren(scope);
        });
      }
      if (m(SHORTCUTS.save)) {
        const id = useEditor.getState().activeId;
        return run(() => void (id ? editorActions.flush(id) : editorActions.flushAll()));
      }
      if (m(SHORTCUTS.find) && inSidebar(e.target))
        return run(() => useUi.getState().requestSidebarFind());
      if (onDoc) {
        if (k('toggleMode')) return run(() => sendDocCommand('toggle-mode'));
        if (m(SHORTCUTS.comment)) return run(() => sendDocCommand('comment'));
        if (m(SHORTCUTS.splitView)) return run(() => sendDocCommand('split'));
        if (m(SHORTCUTS.richMode)) return run(() => sendDocCommand('rich'));
        if (m(SHORTCUTS.focusMode)) return run(() => ui.setFocusMode(!ui.focusMode));
        if (k('readingMode')) return run(() => ui.setReadingMode(!ui.readingMode));
        if (m(SHORTCUTS.sideBySide) && A.roomForTwo()) return run(A.toggleSideBySide);
        if (m(SHORTCUTS.otherSide) && useEditor.getState().panes)
          return run(() => {
            editorActions.focusPane(useEditor.getState().pane === 0 ? 1 : 0);
          });
        if (m(SHORTCUTS.closeTab)) {
          const id = useEditor.getState().activeId;
          if (id) return run(() => void A.closeTab(id));
        }
        const step = k('nextTab') ? 1 : k('prevTab') ? -1 : 0;
        if (step) {
          const { tabs, activeId } = useEditor.getState();
          if (tabs.length > 1 && activeId) {
            const i = tabs.indexOf(activeId);
            const next = tabs[(i + step + tabs.length) % tabs.length]!;
            return run(() => void A.openEntry(next));
          }
        }
        if (m(SHORTCUTS.find) && !inTextField(e.target)) return run(() => sendDocCommand('find'));
      }
      if (e.key === 'Escape' && !e.defaultPrevented) {
        if (ui.overlay) return run(() => ui.setOverlay(null));
        if (ui.focusMode || ui.readingMode) {
          if (!inTextField(e.target) || ui.readingMode)
            return run(() => (ui.setFocusMode(false), ui.setReadingMode(false)));
        }
      }
    };
    addEventListener('keydown', onKey, true);
    addEventListener('pointerdown', onPointer, true);
    return () => {
      removeEventListener('keydown', onKey, true);
      removeEventListener('pointerdown', onPointer, true);
    };
  }, []);
}
