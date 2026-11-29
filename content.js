// Content script (glue): asks the background for this tab's shortcut position
// on start, applies the mark to document.title, re-marks whenever the
// background pushes a new position, and watches the title so page rewrites are
// marked again. Top frame only. Every decision is in core.js.
//
// This script may run more than once in a tab (the background injects it into
// open tabs on install, reload and startup). A second copy in the same
// extension context does nothing, since the first already listens. An orphaned
// copy, left behind by an extension reload, ignores pushes, disconnects its
// observer and stops.
(function () {
  'use strict';

  if (globalThis.__numericTabsContentStarted) return;
  globalThis.__numericTabsContentStarted = true;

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
    // The background pushes a new shortcut position whenever tabs move.
    chrome.runtime.onMessage.addListener((message) => {
      if (orphaned() || message?.type !== 'shortcutPosition') return;
      marker.setPosition(message.position ?? null);
    });

    chrome.runtime.sendMessage({ type: 'getShortcutPosition' }, (response) => {
      if (chrome.runtime.lastError || !response) return;
      marker.setPosition(response.position);
    });
  } catch {
    // Extension context invalidated (e.g. extension reloaded): stop watching.
    observer.disconnect();
  }
})();
