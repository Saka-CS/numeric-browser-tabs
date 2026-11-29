// Background service worker (glue): the authority on shortcut positions.
// Every decision lives in core.js; this file only talks to browser APIs.
importScripts('core.js');

const { shortcutPositionsForWindow } = self.NumericTabsCore;

async function shortcutPositionOf(tab) {
  const tabsInWindow = await chrome.tabs.query({ windowId: tab.windowId });
  return shortcutPositionsForWindow(tabsInWindow.length)[tab.index] ?? null;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'getShortcutPosition' || !sender.tab) return false;
  shortcutPositionOf(sender.tab).then(
    (position) => sendResponse({ position }),
    () => sendResponse({ position: null }),
  );
  return true; // respond asynchronously
});
