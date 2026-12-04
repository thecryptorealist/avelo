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
