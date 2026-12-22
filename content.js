// Content script (glue): asks the background for this tab's shortcut position
// on start and on a back/forward-cache restore, applies the mark to
// document.title, re-marks whenever the background pushes a new position, and
// watches the title so page rewrites are marked again, and reports page
// events to the history padding controller. Top frame only. Every decision is
// in core.js.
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
  let stopped = false;

  const { createTabMarker, createHistoryPaddingController, shortcutPositionOf } =
    globalThis.NumericTabsCore;
  const marker = createTabMarker({
    readTitle: () => document.title,
    writeTitle: (title) => { document.title = title; },
  });
  // A tab that already shows a mark (a takeover, or a session-restored title)
  // keeps it while its position is refreshed. The mark displayed in the title
  // is the only hint available synchronously, so the marker takes its position
  // from it before any padding; a title already showing that mark is not
  // rewritten. The background's answer or push stays authoritative.
  const displayedPosition = shortcutPositionOf(document.title);
  if (displayedPosition !== null) marker.setPosition(displayedPosition);
  // Keeps the mark out of history (see core.js): told about every navigation
  // and title change, it holds the mark back and pads history as needed.
  const historyPadding = createHistoryPaddingController({
    marker,
    readTitle: () => document.title,
    writeTitle: (title) => { document.title = title; },
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (id) => clearTimeout(id),
  });

  const domContentLoaded = () => historyPadding.domContentLoaded();
  const loaded = () => historyPadding.loaded();
  const currentEntryChanged = (event) => historyPadding.currentEntryChanged(event.navigationType, {
    urlChanged: event.from?.url !== globalThis.navigation.currentEntry?.url,
    userActivated: navigator.userActivation?.isActive ?? false,
  });
  if (document.readyState === 'complete') {
    historyPadding.restored();
  } else {
    historyPadding.loading();
    if (document.readyState === 'interactive') domContentLoaded();
    else document.addEventListener('DOMContentLoaded', domContentLoaded, { once: true });
    window.addEventListener('load', loaded, { once: true });
  }
  globalThis.navigation?.addEventListener('currententrychange', currentEntryChanged);

  function stop() {
    stopped = true;
    historyPadding.stop();
    document.removeEventListener('DOMContentLoaded', domContentLoaded);
    window.removeEventListener('load', loaded);
    globalThis.navigation?.removeEventListener('currententrychange', currentEntryChanged);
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
    historyPadding.titleChanged();
  });
  observer.observe(document, { subtree: true, childList: true, characterData: true });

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
  // it was cached, so it asks again. The restore is a new navigation to
  // history, so it is padded again too.
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted || stopped) return;
    historyPadding.restored();
    askForPosition();
  });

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
