// Background service worker (glue): the authority on shortcut positions.
// Every decision lives in core.js; this file only talks to browser APIs.
importScripts('core.js');

const {
  shortcutPositionsForWindow, shortcutPositionPushes, bookmarkRenameDecision,
} = self.NumericTabsCore;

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

// Tabs open before the extension could reach them (install, extension reload,
// browser start-up) have no content script yet, so inject it. Sleeping tabs
// are skipped so they are never woken; they ask for their position on wake.
// Unmarkable tabs refuse injection; those failures are expected and ignored.
async function injectIntoOpenTabs() {
  const tabs = await chrome.tabs.query({});
  await Promise.all(
    tabs
      .filter((tab) => tab.id !== chrome.tabs.TAB_ID_NONE && !tab.discarded && tab.status !== 'unloaded')
      .map((tab) =>
        chrome.scripting
          .executeScript({ target: { tabId: tab.id }, files: ['core.js', 'content.js'] })
          .catch(() => {}),
      ),
  );
}

chrome.runtime.onInstalled.addListener(() => { injectIntoOpenTabs().catch(() => {}); });
chrome.runtime.onStartup.addListener(() => { injectIntoOpenTabs().catch(() => {}); });