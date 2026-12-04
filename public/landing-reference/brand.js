document.addEventListener('click', event => {
  const link = event.target.closest?.('a');
  if (!link || link.origin !== location.origin || !/^\/workspace\/?$/.test(link.pathname)) return;
  // Let the browser open the existing workspace outside the landing page router.
  link.pathname = '/workspace';
  event.stopPropagation();
}, {capture: true});

if (new URLSearchParams(location.search).get('hero') !== 'coin') {
  const template = document.getElementById('agent-hero-template');
  const insertHero = () => {
    const holder = document.querySelector('main h1 + div:has(.rive-wrapper)');
    if (!holder || holder.classList.contains('agent-hero-holder')) return;
    holder.classList.add('agent-hero-holder');
    holder.append(template.content.cloneNode(true));
  };
  // The landing page renderer replaces the initial markup as it mounts.
  const main = document.getElementById('__next');
  if (template && main) {
    const observer = new MutationObserver(insertHero);
    observer.observe(main, {childList: true, subtree: true});
    insertHero();
    window.addEventListener('pagehide', () => observer.disconnect(), {once: true});
  }
}

function mountThemeControls() {
  const desktop = document.querySelector('header div.max-lg\\:hidden:has(> a[href^="/workspace"])');
  const menu = document.querySelector('header button[aria-controls="mobile-navigation"]');
  for (const [anchor, mobile] of [[desktop, false], [menu, true]]) {
    if (!anchor || (mobile ? anchor.previousElementSibling : anchor.firstElementChild)?.hasAttribute('data-theme-toggle')) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = mobile ? 'theme-toggle theme-toggle-mobile' : 'theme-toggle';
    button.setAttribute('data-theme-toggle', '');
    button.setAttribute('aria-label', 'Dark mode');
    const icon = document.createElement('span');
    icon.setAttribute('aria-hidden', 'true');
    button.append(icon);
    if (mobile) anchor.before(button);
    else anchor.prepend(button);
    document.dispatchEvent(new Event('letronna:theme-control-ready'));
  }
}
const landingRoot = document.getElementById('__next');
if (landingRoot) {
  const observer = new MutationObserver(mountThemeControls);
  observer.observe(landingRoot, {childList: true, subtree: true});
  mountThemeControls();
}
