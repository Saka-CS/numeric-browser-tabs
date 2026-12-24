// Background service worker (glue): the authority on shortcut positions and the
// marks shown for them.
// Every decision lives in core.js; this file only talks to browser APIs.
//
// It keeps no memory of what it sent: after every tab event it sends each
// affected tab its position and mark, and the content script ignores a resend
// of the ones it already has. So a failed send, a sleeping worker or a tab
// restored from the back/forward cache never leaves a stale mark behind.
importScripts('core.js');

const {
  shortcutPositionsByTabId, isSleeping, tabUpdateNeedsPosition, newBookmarkDecision,
  bookmarkRenameDecision, markStyleInUse, markFor,
} = self.NumericTabsCore;

// The mark style the user chose in the popup, or the default when the saved
// settings cannot be read. Marks must never depend on storage working.
async function savedMarkStyle() {
  return markStyleInUse(await chrome.storage.local.get().catch(() => ({})));
}

// The window's tabs and what to tell each one (by tab id): its shortcut
// position and the mark to show for it, always together, from one snapshot.
// Tabs inside a collapsed group are hidden from Ctrl+digit, so they are not
// counted.
async function placementsOfWindow(windowId) {
  const [tabs, collapsedGroups, markStyle] = await Promise.all([
    chrome.tabs.query({ windowId }),
    chrome.tabGroups.query({ windowId, collapsed: true }),
    savedMarkStyle(),
  ]);
  const positions = shortcutPositionsByTabId(tabs, collapsedGroups.map((group) => group.id));
  const placements = new Map();
  for (const [tabId, position] of positions) {
    placements.set(tabId, { position, mark: markFor(markStyle.texts, position) });
  }
  return { tabs, placements };
}

const NO_PLACEMENT = { position: null, mark: null };

function sendShortcutPosition(tab, placements) {
  const placement = placements.get(tab.id) ?? NO_PLACEMENT;
  // Unmarkable tabs (and tabs still loading) have no listener: ignore silently.
  chrome.tabs.sendMessage(tab.id, { type: 'shortcutPosition', ...placement }).catch(() => {});
}

// A content script asks on start and on a back/forward-cache restore.
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type !== 'getShortcutPosition' || !sender.tab) return false;
  placementsOfWindow(sender.tab.windowId).then(
    ({ placements }) => sendResponse(placements.get(sender.tab.id) ?? NO_PLACEMENT),
    () => sendResponse(NO_PLACEMENT),
  );
  return true; // respond asynchronously
});

// Bookmarks are saved without a mark (ADR-0001). Stateless, so it works
// however often the service worker is suspended. Folders have no URL and are
// ignored.
//
// Every new bookmark loses a leading mark, whether or not an open tab matches,
// so synced and imported ones are cleaned up too. The strip fires onChanged,
// so the rename rule below then sees the new name.
async function stripMarkFromNewBookmark(id, { title, url }) {
  if (!url) return;
  const newTitle = newBookmarkDecision(title);
  if (newTitle !== null) await chrome.bookmarks.update(id, { title: newTitle });
}

// A rename loses only a signed mark. The Ctrl+D / star bubble creates the
// bookmark, then writes its Name field (filled with the marked title when it
// opened, and possibly edited since) back when it closes.
async function stripMarkFromRenamedBookmark(id, { title, url }) {
  // A change event that doesn't touch the name has no title.
  if (!url || title === undefined) return;
  const newTitle = bookmarkRenameDecision(title);
  if (newTitle !== null) await chrome.bookmarks.update(id, { title: newTitle });
}

chrome.bookmarks.onCreated.addListener(stripMarkFromNewBookmark);
chrome.bookmarks.onChanged.addListener(stripMarkFromRenamedBookmark);

// Send every tab of the window its shortcut position and mark.
async function refreshShortcutPositions(windowId) {
  let snapshot;
  try {
    snapshot = await placementsOfWindow(windowId);
  } catch {
    return; // window already gone
  }
  for (const tab of snapshot.tabs) sendShortcutPosition(tab, snapshot.placements);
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
    placementsOfWindow(tab.windowId).then(
      ({ placements }) => sendShortcutPosition(tab, placements), () => {});
  }
});
// Collapsing or expanding a group hides or reveals its tabs, shifting everyone.
chrome.tabGroups.onUpdated.addListener((group) => refreshShortcutPositions(group.windowId));

// The popup saved a setting: re-mark every tab in every window. Sleeping tabs
// are not woken by a message; they ask when they wake.
async function refreshAllWindows() {
  const tabs = await chrome.tabs.query({});
  await Promise.all([...new Set(tabs.map((tab) => tab.windowId))].map(refreshShortcutPositions));
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') return refreshAllWindows();
});

// Closing the popup applies custom text still being typed, as leaving its field
// does. A closing popup may be gone before its own save gets out, so it reports
// what is typed over a connection, and the last report is saved when that ends.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'popup') return;
  let customTexts = null;
  port.onMessage.addListener((message) => { customTexts = message.customTexts; });
  port.onDisconnect.addListener(() => {
    if (customTexts) return chrome.storage.local.set({ customTexts }).catch(() => {});
  });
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
