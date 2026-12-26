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
  placementsByTabId, isSleeping, tabUpdateNeedsPosition, newBookmarkDecision,
  signedMarkDecision, isPaused,
} = self.NumericTabsCore;

// The settings the user chose, or none when they cannot be read,
// which gives the defaults. Marks must never depend on storage working.
async function savedSettings() {
  return chrome.storage.local.get().catch(() => ({}));
}

// The window's tabs and what to tell each one (by tab id): its shortcut
// position and the mark to show for it, always together, from one snapshot.
async function placementsOfWindow(windowId) {
  const [tabs, collapsedGroups, settings] = await Promise.all([
    chrome.tabs.query({ windowId }),
    chrome.tabGroups.query({ windowId, collapsed: true }),
    savedSettings(),
  ]);
  const collapsedGroupIds = collapsedGroups.map((group) => group.id);
  return { tabs, placements: placementsByTabId(tabs, collapsedGroupIds, settings) };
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
  const newTitle = signedMarkDecision(title);
  if (newTitle !== null) await chrome.bookmarks.update(id, { title: newTitle });
}

chrome.bookmarks.onCreated.addListener(stripMarkFromNewBookmark);
chrome.bookmarks.onChanged.addListener(stripMarkFromRenamedBookmark);

// The Reading list saves a tab's title as a bookmark does. Its entries lose only
// a signed mark, whenever they are added or changed, synced ones included. Not
// every browser has the API. An entry may be gone before it is cleaned.
async function stripMarkFromReadingListEntry({ url, title }) {
  const newTitle = signedMarkDecision(title);
  if (newTitle !== null) {
    await chrome.readingList.updateEntry({ url, title: newTitle }).catch(() => {});
  }
}

// Entries saved while nothing was watching: before an update, or while the
// extension was off.
async function stripMarksFromReadingList() {
  const entries = await chrome.readingList?.query({}) ?? [];
  await Promise.all(entries.map(stripMarkFromReadingListEntry));
}

chrome.readingList?.onEntryAdded.addListener(stripMarkFromReadingListEntry);
chrome.readingList?.onEntryUpdated.addListener(stripMarkFromReadingListEntry);
chrome.runtime.onInstalled.addListener(() => stripMarksFromReadingList().catch(() => {}));
chrome.runtime.onEnabled?.addListener(() => stripMarksFromReadingList().catch(() => {}));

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
// Switching tabs moves no one, but the active tab may go without a mark, so the
// one left and the one switched to can both change.
chrome.tabs.onActivated.addListener(({ windowId }) => refreshShortcutPositions(windowId));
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

// A setting was saved, by the popup or the keyboard shortcut: re-mark every tab in every window. Sleeping tabs
// are not woken by a message; they ask when they wake.
async function refreshAllWindows() {
  const tabs = await chrome.tabs.query({});
  await Promise.all([...new Set(tabs.map((tab) => tab.windowId))].map(refreshShortcutPositions));
}

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local') return Promise.all([refreshAllWindows(), showPauseOnToolbar()]);
});

// The toolbar button is grey and says so while paused, so a forgotten pause does
// not look like a broken extension. Icons take time to load, so changes are shown
// one at a time, or an older one could load last and stay.
let showing = Promise.resolve();

function showPauseOnToolbar() {
  showing = showing.then(updateToolbar);
  return showing;
}

async function updateToolbar() {
  const paused = isPaused(await savedSettings());
  const name = paused ? 'icon-paused' : 'icon';
  await Promise.all([
    chrome.action.setIcon({ path: { 16: `icons/${name}-16.png`, 32: `icons/${name}-32.png` } }),
    chrome.action.setTitle({ title: `Numeric Browser Tabs${paused ? ' (paused)' : ''}` }),
  ]).catch(() => {});
}

// The browser forgets the button's look when it restarts or the extension
// reloads, so it is set each time the worker starts.
showPauseOnToolbar();

// The keyboard shortcut does what the popup's switch does. Presses are taken one
// at a time, so two quick ones cancel out. If the settings cannot be read, it is
// unknown whether marks are paused, so nothing changes.
let toggling = Promise.resolve();

async function togglePause() {
  const settings = await chrome.storage.local.get();
  await chrome.storage.local.set({ paused: !isPaused(settings) });
}

chrome.commands.onCommand.addListener((command) => {
  if (command !== 'toggle-pause') return;
  toggling = toggling.then(togglePause).catch(() => {});
  return toggling;
});

// Closing the popup applies unapplied custom text, as leaving its field does. A
// closing popup may be gone before its own save gets out, so it reports that text
// over a connection, and the last report is saved when that ends. A report is the
// settings to save: customTexts, customList, both or neither.
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'popup') return;
  let typed = null;
  port.onMessage.addListener((message) => { typed = message; });
  port.onDisconnect.addListener(() => {
    if (typed) return chrome.storage.local.set(typed).catch(() => {});
  });
});

// Tabs open before the extension could reach them (install, extension reload,
// browser start-up, being turned on) have no working content script, so inject
// it. Sleeping tabs are skipped so they are never woken; they ask for their
// position on wake.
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
// Not every browser has this event; without it, tabs wait for a reload.
chrome.runtime.onEnabled?.addListener(() => { injectIntoOpenTabs().catch(() => {}); });
