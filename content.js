// Content script (glue): wires page and browser events to one title module
// (core.js), which owns all title state, timers, decisions and writes. Top
// frame only.
//
// This script may run more than once in a tab (the background injects it into
// open tabs on install, reload, startup and being turned on). The newest copy
// always takes over: it stops the copy before it (found through a handle on the
// global) and does the work itself. That holds whether the earlier copy is a
// live duplicate or an orphan left behind when the extension was reloaded or
// turned off, which reuses the same global but can no longer reach the
// extension.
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

  const { createTabTitle } = globalThis.NumericTabsCore;
  const tabTitle = createTabTitle({
    readTitle: () => document.title,
    writeTitle: (title) => { document.title = title; },
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (id) => clearTimeout(id),
  });

  const domContentLoaded = () => tabTitle.domContentLoaded();
  const loaded = () => tabTitle.loaded();
  const currentEntryChanged = (event) => tabTitle.currentEntryChanged(event.navigationType, {
    urlChanged: event.from?.url !== globalThis.navigation.currentEntry?.url,
    userActivated: navigator.userActivation?.isActive ?? false,
  });
  if (document.readyState === 'complete') {
    tabTitle.restored();
  } else {
    tabTitle.loading();
    if (document.readyState === 'interactive') domContentLoaded();
    else document.addEventListener('DOMContentLoaded', domContentLoaded, { once: true });
    window.addEventListener('load', loaded, { once: true });
  }
  globalThis.navigation?.addEventListener('currententrychange', currentEntryChanged);

  function stop() {
    stopped = true;
    tabTitle.stop();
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
    tabTitle.titleChanged();
  });
  observer.observe(document, { subtree: true, childList: true, characterData: true });

  function askForPosition() {
    if (stopped || orphaned()) return;
    const answer = tabTitle.requestPosition();
    try {
      chrome.runtime.sendMessage({ type: 'getShortcutPosition' }, (response) => {
        if (chrome.runtime.lastError || !response || stopped) return;
        answer(response.position ?? null, response.mark ?? null);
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
    tabTitle.restored();
    askForPosition();
  });

  try {
    // The background pushes the shortcut position and its mark after every tab event.
    chrome.runtime.onMessage.addListener((message) => {
      if (stopped || orphaned() || message?.type !== 'shortcutPosition') return;
      tabTitle.setPosition(message.position ?? null, message.mark ?? null);
    });
  } catch {
    stop();
    return;
  }
  askForPosition();
})();
