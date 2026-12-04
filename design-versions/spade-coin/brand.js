document.addEventListener('click', event => {
  const link = event.target.closest?.('a');
  if (!link || link.origin !== location.origin || !/^\/workspace\/?$/.test(link.pathname)) return;
  // Let the browser open the existing workspace outside the landing page router.
  link.pathname = '/workspace';
  event.stopPropagation();
}, {capture: true});
