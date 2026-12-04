(() => {
  const key = 'letronna-theme';
  const system = matchMedia('(prefers-color-scheme: dark)');
  const root = document.documentElement;
  const readPreference = () => {
    try {
      const value = localStorage.getItem(key);
      return value === 'dark' || value === 'light' ? value : null;
    } catch {
      return null;
    }
  };
  let preference = readPreference();

  function applyTheme() {
    const dark = (preference ?? (system.matches ? 'dark' : 'light')) === 'dark';
    root.dataset.theme = dark ? 'dark' : 'light';
    document.querySelectorAll('[data-theme-toggle]').forEach(button => {
      button.setAttribute('aria-pressed', String(dark));
      button.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
    });
  }

  applyTheme();
  document.addEventListener('DOMContentLoaded', applyTheme);
  system.addEventListener('change', applyTheme);
  window.addEventListener('pageshow', () => {
    preference = readPreference() ?? preference;
    applyTheme();
  });
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) {
      preference = readPreference();
      applyTheme();
    }
  });
  document.addEventListener('click', event => {
    if (!event.target.closest('[data-theme-toggle]')) return;
    preference = root.dataset.theme === 'dark' ? 'light' : 'dark';
    try {
      localStorage.setItem(key, preference);
    } catch {
      // The switch still works for the current page when storage is unavailable.
    }
    applyTheme();
  });
  document.addEventListener('letronna:theme-control-ready', applyTheme);
})();
