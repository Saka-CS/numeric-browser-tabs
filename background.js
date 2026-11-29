// Background service worker (glue): the authority on shortcut positions.
// Every decision lives in core.js; this file only talks to browser APIs.
importScripts('core.js');

const { shortcutPositionsForWindow, bookmarkRenameDecision } = self.NumericTabsCore;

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

// Bookmarks are saved under the own title (ADR-0001). Only new bookmarks are
// considered; later renames (onChanged) are never touched. Stateless, so it
// works however often the service worker is suspended.
chrome.bookmarks.onCreated.addListener(async (id, bookmark) => {
  if (!bookmark.url) return; // folders
  const openTabs = await chrome.tabs.query({});
  const newTitle = bookmarkRenameDecision(
    { title: bookmark.title, url: bookmark.url },
    openTabs.map((tab) => ({ url: tab.url, title: tab.title ?? '' })),
  );
  if (newTitle !== null) await chrome.bookmarks.update(id, { title: newTitle });
});
