// Reloads the page when one of its own scripts or styles no longer exists. That happens when the browser
// kept the page from before a deployment: each deployment has its own asset folder, see deploy.yml.
// Loads first on every page, without defer, so it notices every file that is missing.
"use strict";

(() => {
  const RELOADED_KEY = `chrono.reloadedAt:${location.pathname}`; // each page can be outdated on its own
  const RETRY_MS = 60_000; // a file that is still missing after reloading must not cause a loop

  function reloadOnce() {
    try {
      if (Date.now() - Number(sessionStorage.getItem(RELOADED_KEY)) < RETRY_MS) return;
      sessionStorage.setItem(RELOADED_KEY, String(Date.now()));
    } catch {
      return;
    }
    location.reload();
  }

  // Loading errors do not bubble, so listen in the capture phase.
  window.addEventListener('error', ({ target }) => {
    const url = target instanceof HTMLScriptElement ? target.src : target instanceof HTMLLinkElement ? target.href : '';
    if (url && new URL(url).origin === location.origin) reloadOnce();
  }, true);
})();
