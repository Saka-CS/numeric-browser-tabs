// Background service worker (glue): the authority on shortcut positions.
// Every decision lives in core.js; this file only talks to browser APIs.
importScripts('core.js');

const { shortcutPositionsForWindow, shortcutPositionPushes } = self.NumericTabsCore;

// Position last pushed (or answered) per tab id. Lost when the worker sleeps;
// the next renumber then simply pushes every tab of the window again.
const pushed = new Map();

async function shortcutPositionOf(tab) {
  const tabsInWindow = await chrome.tabs.query({ windowId: tab.windowId });
  return shortcutPositionsForWindow(tabsInWindow.length)[tab.index] ?? null;
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'getShortcutPosition' || !sender.tab) return false;
  shortcutPositionOf(sender.tab).then(
    (position) => {
      pushed.set(sender.tab.id, position);
      sendResponse({ position });
    },
    () => sendResponse({ position: null }),
  );
  return true; // respond asynchronously
});

// Push the new shortcut position to every tab of the window whose position changed.
async function renumberWindow(windowId) {
  let tabs;
  try {
    tabs = await chrome.tabs.query({ windowId });
  } catch {
    return; // window already gone
  }
  tabs.sort((a, b) => a.index - b.index);
  for (const [tabId, position] of shortcutPositionPushes(tabs.map((t) => t.id), pushed)) {
    pushed.set(tabId, position);
    // Unmarkable tabs (and tabs still loading) have no listener: ignore silently.
    chrome.tabs.sendMessage(tabId, { type: 'shortcutPosition', position }).catch(() => {});
  }
}

chrome.tabs.onCreated.addListener((tab) => renumberWindow(tab.windowId));
chrome.tabs.onRemoved.addListener((tabId, { windowId, isWindowClosing }) => {
  pushed.delete(tabId);
  if (!isWindowClosing) renumberWindow(windowId);
});
chrome.tabs.onMoved.addListener((tabId, { windowId }) => renumberWindow(windowId));
chrome.tabs.onDetached.addListener((tabId, { oldWindowId }) => renumberWindow(oldWindowId));
chrome.tabs.onAttached.addListener((tabId, { newWindowId }) => renumberWindow(newWindowId));
