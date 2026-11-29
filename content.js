// Content script (glue): asks the background for this tab's shortcut position
// on start and applies the mark to document.title. Top frame only.
(function () {
  'use strict';

  const { markTitle, ownTitleOf } = globalThis.NumericTabsCore;
  let position = null;
  let known = false;

  function applyMark() {
    if (!known) return;
    const wanted = markTitle(ownTitleOf(document.title), position);
    if (document.title !== wanted) document.title = wanted;
  }

  // At document_start the page's <title> may not be parsed yet (and setting
  // document.title without a <head> is a no-op), so apply again once it is.
  document.addEventListener('DOMContentLoaded', applyMark, { once: true });
  window.addEventListener('load', applyMark, { once: true });

  try {
    chrome.runtime.sendMessage({ type: 'getShortcutPosition' }, (response) => {
      if (chrome.runtime.lastError || !response) return;
      position = response.position;
      known = true;
      applyMark();
    });
  } catch {
    // Extension context invalidated (e.g. extension reloaded): nothing to do.
  }
})();
