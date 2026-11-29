// Content script (glue): asks the background for this tab's shortcut position
// on start and on a back/forward-cache restore, applies the mark to
// document.title, re-marks whenever the background pushes a new position, and
// watches the title so page rewrites are marked again. Top frame only. Every
// decision is in core.js.
//
// This script may run more than once in a tab (the background injects it into
// open tabs on install, reload and startup). The newest copy always takes
// over: it stops the copy before it (found through a handle on the global)
// and does the work itself. That holds whether the earlier copy is a live
// duplicate or an orphan left behind by an extension reload, which reuses the
// same global but can no longer reach the extension.
(function () {
  'use strict';

  function orphaned() {
    try {
      return !chrome.runtime?.id;
    } catch {
      return true;
    }
  }

  globalThis.__numericTabsContent?.stop();

  const { createTabMarker } = globalThis.NumericTabsCore;
  const marker = createTabMarker({
    readTitle: () => document.title,
    writeTitle: (title) => { document.title = title; },
  });

  let stopped = false;
  function stop() {
    stopped = true;
    observer.disconnect();
  }
  globalThis.__numericTabsContent = { stop };

  // Watches the whole document rather than just <title>, because a page may
  // have no <title> yet, add one later, or replace it outright.
  const observer = new MutationObserver(() => {
    if (orphaned()) {
      stop();
      return;
    }
    marker.titleChanged();
  });
  observer.observe(document, { subtree: true, childList: true, characterData: true });

  // At document_start the page's <title> may not be parsed yet (and setting
  // document.title without a <head> is a no-op), so apply again once it is.
  const reportTitle = () => { if (!stopped && !orphaned()) marker.titleChanged(); };
  document.addEventListener('DOMContentLoaded', reportTitle, { once: true });
  window.addEventListener('load', reportTitle, { once: true });

  function askForPosition() {
    if (stopped || orphaned()) return;
    const answer = marker.requestPosition();
    try {
      chrome.runtime.sendMessage({ type: 'getShortcutPosition' }, (response) => {
        if (chrome.runtime.lastError || !response || stopped) return;
        answer(response.position ?? null);
      });
    } catch {
      stop(); // extension context invalidated (e.g. extension reloaded)
    }
  }

  // A page restored from the back/forward cache missed any pushes sent while
  // it was cached, so it asks again.
  window.addEventListener('pageshow', (event) => { if (event.persisted) askForPosition(); });

  try {
    // The background pushes the shortcut position after every tab event.
    chrome.runtime.onMessage.addListener((message) => {
      if (stopped || orphaned() || message?.type !== 'shortcutPosition') return;
      marker.setPosition(message.position ?? null);
    });
  } catch {
    stop();
    return;
  }
  askForPosition();
})();
