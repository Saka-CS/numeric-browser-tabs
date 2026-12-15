// Content script (glue): asks the background for this tab's shortcut position
// on start and on a back/forward-cache restore, applies the mark to
// document.title, re-marks whenever the background pushes a new position, and
// watches the title so page rewrites are marked again. Holds the mark back
// after each navigation until history padding has kept it out of history.
// Top frame only. Every decision is in core.js.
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

  const { createTabMarker, createHistoryPadding } = globalThis.NumericTabsCore;
  const marker = createTabMarker({
    readTitle: () => document.title,
    writeTitle: (title) => { document.title = title; },
  });

  // Keeping the mark out of history. Chromium records at most 10 title changes
  // per navigation into history (kMaxTitleChanges): after a page load only
  // until 5 s past it, after a same-document navigation with no time limit.
  // So the tab is held unmarked from the start of each, history padding spends
  // those changes on the own title, and only then is the tab marked. A full load
  // is padded once it has loaded; a same-document navigation once the page's
  // new title has settled, so history records that title, not the previous one.
  const HISTORY_TITLE_CHANGES = 12; // above kMaxTitleChanges, for margin
  const TITLE_SETTLE_MS = 500;
  const TITLE_SETTLE_MAX_MS = 2000; // a title that never settles is padded anyway
  let padding = null; // the history padding in progress, if any
  let settleTimer = null;
  let settleDeadline = 0;
  let titleBeingSettled = null;
  let awaitingTitle = false; // held with no title yet: padded once it has one
  marker.hold();

  // Resolves in a new task, so each padding write is its own title change.
  // Unlike setTimeout, a message is not throttled in a background tab.
  const nextTask = () => new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => resolve();
    channel.port2.postMessage(null);
  });

  // Drops any padding in progress or waiting to start, putting the own title
  // back if the tab still shows a padding write.
  function cancelPadding() {
    if (padding) {
      const own = padding.abandon(document.title);
      if (own !== null) document.title = own;
      padding = null;
    }
    clearTimeout(settleTimer);
    settleTimer = null;
    awaitingTitle = false;
  }

  async function padHistoryThenMark() {
    if (document.title === '') {
      awaitingTitle = true;
      return;
    }
    const current = createHistoryPadding({ changes: HISTORY_TITLE_CHANGES });
    padding = current;
    for (let title; (title = current.next(document.title)) !== null;) {
      document.title = title;
      await nextTask();
      if (stopped || padding !== current) return;
    }
    padding = null;
    marker.release();
  }

  function padOnceTitleSettles() {
    titleBeingSettled = document.title;
    clearTimeout(settleTimer);
    const wait = Math.min(TITLE_SETTLE_MS, Math.max(0, settleDeadline - Date.now()));
    settleTimer = setTimeout(() => {
      settleTimer = null;
      padHistoryThenMark();
    }, wait);
  }

  function startSettling() {
    settleDeadline = Date.now() + TITLE_SETTLE_MAX_MS;
    padOnceTitleSettles();
  }

  // A new history entry: hold the mark, then pad, at once or (after a
  // same-document navigation) once the page's new title settles.
  function navigated({ settle }) {
    if (stopped) return;
    cancelPadding();
    marker.hold();
    if (settle) startSettling();
    else padHistoryThenMark();
  }

  const loaded = () => navigated({ settle: false });
  const sameDocumentNavigated = () => navigated({ settle: true });
  if (document.readyState === 'complete') loaded();
  else window.addEventListener('load', loaded, { once: true });
  globalThis.navigation?.addEventListener('currententrychange', sameDocumentNavigated);

  function stop() {
    stopped = true;
    cancelPadding();
    window.removeEventListener('load', loaded);
    globalThis.navigation?.removeEventListener('currententrychange', sameDocumentNavigated);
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
    // A title still changing after a same-document navigation puts its
    // padding off until it settles; a page held with no title is padded once
    // its title has arrived and settled.
    if (settleTimer !== null && document.title !== titleBeingSettled) padOnceTitleSettles();
    else if (awaitingTitle && document.title !== '') {
      awaitingTitle = false;
      startSettling();
    }
    marker.titleChanged();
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
    navigated({ settle: false });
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
