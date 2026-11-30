// Light theme by default (white command center). Dark = navy money desk, only when chosen; remembered.
(() => {
  const KEY = 'cobroflow-theme';
  let theme = 'light';
  try { if (localStorage.getItem(KEY) === 'dark') theme = 'dark'; } catch { /* storage blocked */ }
  const root = document.documentElement;
  root.dataset.theme = theme;
  const paint = () => {
    root.dataset.theme = theme;
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.content = theme === 'dark' ? '#0b1b33' : '#ffffff'; });
    document.querySelectorAll('[data-theme-toggle]').forEach((b) => {
      const dark = theme === 'dark';
      b.setAttribute('aria-pressed', String(dark));
      let es = false;
      try { es = (new URLSearchParams(location.search).get('lang') || localStorage.getItem('cobroflow-lang')) === 'es'; } catch { /* English */ }
      b.setAttribute('aria-label', es ? (dark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro') : (dark ? 'Switch to light theme' : 'Switch to dark theme'));
      b.title = b.getAttribute('aria-label');
    });
  };
  addEventListener('DOMContentLoaded', () => {
    paint();
    document.querySelectorAll('[data-theme-toggle]').forEach((b) => b.addEventListener('click', () => {
      theme = theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem(KEY, theme); } catch { /* not remembered */ }
      paint();
    }));
  });
})();
