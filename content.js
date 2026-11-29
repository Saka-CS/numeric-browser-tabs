// Content script (glue): asks the background for this tab's shortcut position
// on start, applies the mark to document.title, and watches the title so page
// rewrites are marked again. Top frame only. Every decision is in core.js.
//
// This script may run more than once in a tab (the background injects it into
// open tabs on install, reload and startup). Live copies agree because the
// marker is idempotent; an orphaned copy, left behind by an extension reload,
// disconnects its observer and stops.
(function () {
  'use strict';

  const { createTabMarker } = globalThis.NumericTabsCore;
  const marker = createTabMarker({
    readTitle: () => document.title,
    writeTitle: (title) => { document.title = title; },
  });

  function orphaned() {
    try {
      return !chrome.runtime?.id;
    } catch {
      return true;
    }
  }

  // Watches the whole document rather than just <title>, because a page may
  // have no <title> yet, add one later, or replace it outright.
  const observer = new MutationObserver(() => {
    if (orphaned()) {
      observer.disconnect();
      return;
    }
    marker.titleChanged();
  });
  observer.observe(document, { subtree: true, childList: true, characterData: true });

  // At document_start the page's <title> may not be parsed yet (and setting
  // document.title without a <head> is a no-op), so apply again once it is.
  const titleChanged = () => { if (!orphaned()) marker.titleChanged(); };
  document.addEventListener('DOMContentLoaded', titleChanged, { once: true });
  window.addEventListener('load', titleChanged, { once: true });

  try {
    chrome.runtime.sendMessage({ type: 'getShortcutPosition' }, (response) => {
      if (chrome.runtime.lastError || !response) return;
      marker.setPosition(response.position);
    });
  } catch {
    // Extension context invalidated (e.g. extension reloaded): stop watching.
    observer.disconnect();
  }
})();
