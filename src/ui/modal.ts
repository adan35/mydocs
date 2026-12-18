/** Portaled modal layers may nest; only the last closing layer unlocks the app. */
let layers = 0;
let originallyInert = false;

export function lockBackground(): () => void {
  const root = document.getElementById('root');
  if (layers === 0) originallyInert = root?.inert ?? false;
  layers++;
  if (root) root.inert = true;
  // Calling it twice (released early, then again on unmount) must not unlock another layer.
  let released = false;
  return () => {
    if (released) return;
    released = true;
    layers--;
    if (layers === 0 && root) root.inert = originallyInert;
  };
}
