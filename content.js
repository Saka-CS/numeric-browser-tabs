// Content script (glue): wires page and browser events to one title module
// (core.js), which owns all title state, timers, decisions and writes. It also
// gives a marked page a clean name to be installed as an app under. Top frame
// only.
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

  const previous = globalThis.__numericTabsContent;
  previous?.stop();
  let stopped = false;

  const { createTabTitle, markOf, ownTitleOf } = globalThis.NumericTabsCore;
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
  }
  globalThis.__numericTabsContent = {
    stop() {
      stop();
      observer.disconnect();
    },
    addedAppName: () => added,
  };

  // Installing a page as an app names the app after its application-name tag,
  // or else after its title, mark included. So while a page shows a mark and
  // gives no such name itself, it carries a tag with its own title.
  const APP_NAME_SELECTOR = 'meta[name="application-name" i][content]:not([content=""])';
  // The tag this extension added and the name it wrote there, or null. A copy
  // that takes over takes it over too, or it would pass for the page's own.
  let added = previous?.addedAppName?.() ?? null;

  function updateAppName() {
    const { head, title } = document;
    if (!head) return;
    // The page wrote its own name into the tag, so the tag is the page's now.
    if (added && added.tag.content !== added.name) added = null;
    const isNamedByPage = [...head.querySelectorAll(APP_NAME_SELECTOR)]
      .some((tag) => tag !== added?.tag);
    if (isNamedByPage || markOf(title) === null) {
      added?.tag.remove();
      added = null;
      return;
    }
    const name = ownTitleOf(title);
    // Up to date, or removed by the page, which is not fought over it.
    if (added?.name === name) return;
    const tag = added?.tag ?? document.createElement('meta');
    tag.name = 'application-name';
    tag.content = name;
    if (!tag.isConnected) head.append(tag);
    added = { tag, name };
  }

  // Watches the whole document rather than just <title>, because a page may
  // have no <title> yet, add one later, or replace it outright.
  // A copy that lost the extension only keeps the app name right, until the page
  // sets a title without the mark.
  const observer = new MutationObserver(() => {
    if (!stopped && orphaned()) stop();
    if (!stopped) tabTitle.titleChanged();
    updateAppName();
    if (stopped && !added) observer.disconnect();
  });
  observer.observe(document, { subtree: true, childList: true, characterData: true });
  // A mark kept from an earlier copy was there before the observer.
  updateAppName();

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
