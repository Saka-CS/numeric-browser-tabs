// Background service worker (glue): the authority on shortcut positions.
// Every decision lives in core.js; this file only talks to browser APIs.
//
// It keeps no memory of what it sent: after every tab event it sends each
// affected tab its position, and the content script ignores a resend of the
// position it already has. So a failed send, a sleeping worker or a tab
// restored from the back/forward cache never leaves a stale mark behind.
importScripts('core.js');

const {
  shortcutPositionsByTabId, isSleeping, tabUpdateNeedsPosition, newBookmarkDecision,
  bookmarkRenameDecision,
} = self.NumericTabsCore;

// The window's tabs and their shortcut positions (by tab id) from one
// snapshot. Tabs inside a collapsed group are hidden from Ctrl+digit, so they
// are not counted.
async function positionsOfWindow(windowId) {
  const [tabs, collapsedGroups] = await Promise.all([
    chrome.tabs.query({ windowId }),
    chrome.tabGroups.query({ windowId, collapsed: true }),
  ]);
  return { tabs, positions: shortcutPositionsByTabId(tabs, collapsedGroups.map((group) => group.id)) };
}

function sendShortcutPosition(tab, positions) {
  const position = positions.get(tab.id) ?? null;
  // Unmarkable tabs (and tabs still loading) have no listener: ignore silently.
  chrome.tabs.sendMessage(tab.id, { type: 'shortcutPosition', position }).catch(() => {});
}

// A content script asks on start and on a back/forward-cache restore.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'getShortcutPosition' || !sender.tab) return false;
  positionsOfWindow(sender.tab.windowId).then(
    ({ positions }) => sendResponse({ position: positions.get(sender.tab.id) ?? null }),
    () => sendResponse({ position: null }),
  );
  return true; // respond asynchronously
});

// Bookmarks are saved without a mark (ADR-0001). Stateless, so it works
// however often the service worker is suspended. Folders have no URL and are
// ignored.
//
// Every new bookmark loses a leading mark, whether or not an open tab matches,
// so synced and imported ones are cleaned up too. The strip fires onChanged
// with an unmarked name, which the rename rule below leaves alone.
async function stripMarkFromNewBookmark(id, { title, url }) {
  if (!url) return;
  const newTitle = newBookmarkDecision(title);
  if (newTitle !== null) await chrome.bookmarks.update(id, { title: newTitle });
}

// A rename is cleaned up only when it gives an open tab's marked title: the
// Ctrl+D / star bubble creates the bookmark, then writes its Name field
// (filled with the marked title when it opened) back when it closes. Our own
// rename fires onChanged too, but with the own title, so it ends there.
async function renameBookmarkToOwnTitle(id, { title, url }) {
  // A change event that doesn't touch the name has no title.
  if (!url || title === undefined) return;
  const openTabs = await chrome.tabs.query({});
  const newTitle = bookmarkRenameDecision(
    { title, url },
    openTabs.map((tab) => ({ url: tab.url, title: tab.title ?? '' })),
  );
  if (newTitle !== null) await chrome.bookmarks.update(id, { title: newTitle });
}

chrome.bookmarks.onCreated.addListener(stripMarkFromNewBookmark);
chrome.bookmarks.onChanged.addListener(renameBookmarkToOwnTitle);

// Send every tab of the window its shortcut position.
async function refreshShortcutPositions(windowId) {
  let snapshot;
  try {
    snapshot = await positionsOfWindow(windowId);
  } catch {
    return; // window already gone
  }
  for (const tab of snapshot.tabs) sendShortcutPosition(tab, snapshot.positions);
}

chrome.tabs.onCreated.addListener((tab) => refreshShortcutPositions(tab.windowId));
chrome.tabs.onRemoved.addListener((tabId, { windowId, isWindowClosing }) => {
  if (!isWindowClosing) refreshShortcutPositions(windowId);
});
chrome.tabs.onMoved.addListener((tabId, { windowId }) => refreshShortcutPositions(windowId));
chrome.tabs.onDetached.addListener((tabId, { oldWindowId }) => refreshShortcutPositions(oldWindowId));
chrome.tabs.onAttached.addListener((tabId, { newWindowId }) => refreshShortcutPositions(newWindowId));
// Finished loading, or woke from sleep: only that tab needs its position.
// Grouping or ungrouping a tab changes whether it counts, so it moves everyone.
chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if ('groupId' in change) {
    refreshShortcutPositions(tab.windowId);
  } else if (tabUpdateNeedsPosition(change)) {
    positionsOfWindow(tab.windowId).then(
      ({ positions }) => sendShortcutPosition(tab, positions), () => {});
  }
});
// Collapsing or expanding a group hides or reveals its tabs, shifting everyone.
chrome.tabGroups.onUpdated.addListener((group) => refreshShortcutPositions(group.windowId));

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
