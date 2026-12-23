// Applies the saved theme before first paint to avoid a flash of the wrong theme.
try {
  var s = JSON.parse(localStorage.getItem('mydoc:settings') || '{}');
  var t = s.theme || 'system';
  var dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  // Same default and upgrade rule as load() in src/app/settings-store.ts.
  var p = s.palette || 'chonkpop';
  if (p === 'classic' && (s.v || 1) < 5) p = 'chonkpop';
  if (p !== 'classic') document.documentElement.dataset.palette = p;
  if (s.density) document.documentElement.dataset.density = s.density;
} catch (e) {}
