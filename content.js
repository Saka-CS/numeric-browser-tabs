// Content script (glue): asks the background for this tab's shortcut position
// on start, applies the mark to document.title, and re-marks whenever the
// background pushes a new position. Top frame only.
(function () {
  'use strict';

  // May be injected again into the same isolated world (install, reload,
  // startup): the first copy already listens, so a second one does nothing.
  if (globalThis.__numericTabsContentStarted) return;
  globalThis.__numericTabsContentStarted = true;

  const { markTitle, ownTitleOf } = globalThis.NumericTabsCore;
  let position = null;
  let known = false;

  // An orphaned copy (left over from before an extension reload) has lost its
  // runtime; the fresh copy owns the tab, so the orphan stops quietly.
  function orphaned() {
    try {
      return !chrome.runtime?.id;
    } catch {
      return true;
    }
  }

  function applyMark() {
    if (!known || orphaned()) return;
    const wanted = markTitle(ownTitleOf(document.title), position);
    if (document.title !== wanted) document.title = wanted;
  }

  function receive(newPosition) {
    position = newPosition;
    known = true;
    applyMark();
  }

  // At document_start the page's <title> may not be parsed yet (and setting
  // document.title without a <head> is a no-op), so apply again once it is.
  document.addEventListener('DOMContentLoaded', applyMark, { once: true });
  window.addEventListener('load', applyMark, { once: true });

  try {
    chrome.runtime.onMessage.addListener((message) => {
      if (orphaned() || message?.type !== 'shortcutPosition') return;
      receive(message.position ?? null);
    });

    chrome.runtime.sendMessage({ type: 'getShortcutPosition' }, (response) => {
      if (chrome.runtime.lastError || !response) return;
      receive(response.position);
    });
  } catch {
    // Extension context invalidated (e.g. extension reloaded): nothing to do.
  }
})();
