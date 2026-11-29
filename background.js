// Background service worker (glue): the authority on shortcut positions.
// Every decision lives in core.js; this file only talks to browser APIs.
//
// It keeps no memory of what it sent: after every tab event it sends each
// affected tab its position, and the content script ignores a resend of the
// position it already has. So a failed send, a sleeping worker or a tab
// restored from the back/forward cache never leaves a stale mark behind.
importScripts('core.js');

const {
  shortcutPositionOf, isSleeping, tabUpdateNeedsPosition, bookmarkRenameDecision,
} = self.NumericTabsCore;

async function tabCountOf(windowId) {
  return (await chrome.tabs.query({ windowId })).length;
}

function sendShortcutPosition(tab, tabCount) {
  const position = shortcutPositionOf(tab, tabCount);
  // Unmarkable tabs (and tabs still loading) have no listener: ignore silently.
  chrome.tabs.sendMessage(tab.id, { type: 'shortcutPosition', position }).catch(() => {});
}

// A content script asks on start and on a back/forward-cache restore.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'getShortcutPosition' || !sender.tab) return false;
  tabCountOf(sender.tab.windowId).then(
    (tabCount) => sendResponse({ position: shortcutPositionOf(sender.tab, tabCount) }),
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

// Send every tab of the window its shortcut position.
async function refreshShortcutPositions(windowId) {
  let tabs;
  try {
    tabs = await chrome.tabs.query({ windowId });
  } catch {
    return; // window already gone
  }
  for (const tab of tabs) sendShortcutPosition(tab, tabs.length);
}

chrome.tabs.onCreated.addListener((tab) => refreshShortcutPositions(tab.windowId));
chrome.tabs.onRemoved.addListener((tabId, { windowId, isWindowClosing }) => {
  if (!isWindowClosing) refreshShortcutPositions(windowId);
});
chrome.tabs.onMoved.addListener((tabId, { windowId }) => refreshShortcutPositions(windowId));
chrome.tabs.onDetached.addListener((tabId, { oldWindowId }) => refreshShortcutPositions(oldWindowId));
chrome.tabs.onAttached.addListener((tabId, { newWindowId }) => refreshShortcutPositions(newWindowId));
// Finished loading, or woke from sleep: only that tab needs its position.
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (!tabUpdateNeedsPosition(change)) return;
  tabCountOf(tab.windowId).then((tabCount) => sendShortcutPosition(tab, tabCount), () => {});
});

// Tabs open before the extension could reach them (install, extension reload,
// browser start-up) have no content script yet, so inject it. Sleeping tabs
// are skipped so they are never woken; they ask for their position on wake.
// Unmarkable tabs refuse injection; those failures are expected and ignored.
async function injectIntoOpenTabs() {
  const tabs = await chrome.tabs.query({});
  await Promise.all(
    tabs
      .filter((tab) => tab.id !== chrome.tabs.TAB_ID_NONE && !isSleeping(tab))
      .map((tab) =>
        chrome.scripting
          .executeScript({ target: { tabId: tab.id }, files: ['core.js', 'content.js'] })
          .catch(() => {}),
      ),
  );
}

chrome.runtime.onInstalled.addListener(() => { injectIntoOpenTabs().catch(() => {}); });
chrome.runtime.onStartup.addListener(() => { injectIntoOpenTabs().catch(() => {}); });
