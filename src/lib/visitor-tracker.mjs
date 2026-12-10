// No cookies, browser IDs, query strings, fragments, or page contents are sent.
export function startTracking(endpoint, browser = window) {
  const doc = browser.document;
  let lastPath = '';
  const count = () => {
    const path = browser.location.pathname;
    if (doc.visibilityState === 'prerender' || browser.navigator.doNotTrack === '1' || browser.navigator.globalPrivacyControl) return;
    if (/^\/time-machine(?:\/|$)/.test(path) || path === '/404.html') { lastPath = path; return; }
    if (lastPath === path) return;
    lastPath = path;
    browser.fetch(`${endpoint}/api/collect`, {
      method: 'POST', credentials: 'omit', keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: browser.crypto.randomUUID(), path }),
    }).catch(() => {});
  };
  count();
  doc.addEventListener('astro:page-load', count);
  const restore = event => { if (event.persisted) { lastPath = ''; count(); } };
  browser.addEventListener('pageshow', restore);
  return () => { doc.removeEventListener('astro:page-load', count); browser.removeEventListener('pageshow', restore); };
}
