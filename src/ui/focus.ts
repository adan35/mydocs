/**
 * Puts keyboard focus back after an overlay closes. When the element that had
 * focus is gone (it was inside the overlay, or focus was on the page body), focus
 * goes to the open document's editor, or else to the main content area, so it is
 * never lost.
 */
export function restoreFocus(previous: Element | null) {
  if (
    previous instanceof HTMLElement &&
    previous.isConnected &&
    previous !== document.body &&
    // The overlay's command moved to the other of two documents: stay with that one.
    !previous.closest('[data-pane="inactive"]')
  )
    previous.focus({ preventScroll: true });
  else focusActivePane();
}

/** Focuses the document in use (its editor if it has one), or else the main content area. */
export function focusActivePane() {
  const target =
    document.querySelector<HTMLElement>('#main [data-pane="active"] .cm-content') ??
    document.querySelector<HTMLElement>('#main [data-pane="active"]') ??
    document.querySelector<HTMLElement>('#main');
  target?.focus({ preventScroll: true });
}

/** Restores focus only if nothing else took it, e.g. after a palette command ran. */
export function restoreFocusIfLost(previous: Element | null) {
  requestAnimationFrame(() => {
    const active = document.activeElement;
    if (!active || active === document.body) restoreFocus(previous);
  });
}

/**
 * While a dropdown's list is open its keys are its own: Escape closes the list, not the window
 * around it. The browser moves focus to the options only where it draws the themed list.
 */
export const keepDropdownKeys = () =>
  addEventListener(
    'keydown',
    (e) => {
      if (e.target instanceof HTMLOptionElement) e.stopImmediatePropagation();
    },
    true,
  );
