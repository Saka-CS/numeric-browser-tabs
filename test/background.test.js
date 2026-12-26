'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { signed, marked } = require('./title-helpers.js');

// Runs background.js against a fake browser holding the given open tabs and a
// bookmark store. Like the real one, the store fires onCreated/onChanged for
// every write, the extension's own included. settle() waits for every
// listener the events started. `sent` records every message sent to a tab,
// `injected` every script injection, and tabReads() counts the times the open
// tabs were read.
// `settings` is what the extension's local storage holds at the start, and
// `groups` the tab groups, each { id, windowId, collapsed }. `hasOnEnabled` is
// false for a browser without the runtime.onEnabled event. `readingList` is what
// the Reading list, also a store with events, holds at the start, each
// { url, title, hasBeenRead }, or null for a browser without that API.
function loadBackground(openTabs, { settings = {}, groups = [], hasOnEnabled = true, readingList = [] } = {}) {
  const listeners = new Map();
  const running = [];
  const event = (name) => ({
    addListener: (fn) => listeners.set(name, [...(listeners.get(name) ?? []), fn]),
  });
  // Events these tests never fire: listeners are accepted and ignored.
  const unusedEvent = () => ({ addListener() {} });
  const fire = (name, ...args) => {
    for (const fn of listeners.get(name) ?? []) running.push(Promise.resolve(fn(...args)));
  };
  const sent = [];
  const injected = [];
  const toolbar = {}; // the toolbar button's icons and tooltip, once set
  let tabReads = 0;
  // Messages come from the worker's own context: copy them into the test's.
  const plain = (message) => JSON.parse(JSON.stringify(message));
  const bookmarks = new Map();
  let nextId = 1;
  // Every write to a bookmark's name, by the extension or anyone else.
  const writeTitle = (id, title) => {
    bookmarks.get(id).title = title;
    fire('bookmarks.onChanged', id, { title, url: bookmarks.get(id).url });
  };

  const entries = new Map((readingList ?? []).map((entry) => [entry.url, { ...entry }]));
  // Like the real one, writing the title an entry already has is no change.
  const updateEntry = (url, changes) => {
    if (!entries.has(url)) throw new Error('URL not found.');
    const before = entries.get(url);
    const after = { ...before, ...changes };
    if (after.title === before.title && after.hasBeenRead === before.hasBeenRead) return;
    entries.set(url, after);
    fire('readingList.onEntryUpdated', { ...after });
  };

  let storageFails = false;
  // Any write to storage, by the popup or the extension itself.
  const saveAll = (newSettings) => {
    const changes = Object.fromEntries(Object.entries(newSettings).map(
      ([key, newValue]) => [key, { oldValue: settings[key], newValue }]));
    settings = { ...settings, ...newSettings };
    fire('storage.onChanged', changes, 'local');
  };

  const chrome = {
    storage: {
      local: {
        get: async () => {
          if (storageFails) throw new Error('storage cannot be read');
          return plain(settings);
        },
        set: async (changes) => { saveAll(plain(changes)); },
      },
      onChanged: event('storage.onChanged'),
    },
    runtime: { onMessage: event('runtime.onMessage'), onConnect: event('runtime.onConnect'), onInstalled: event('runtime.onInstalled'), onStartup: unusedEvent(), onEnabled: hasOnEnabled ? event('runtime.onEnabled') : undefined },
    scripting: {
      executeScript: async ({ target, files }) => { injected.push({ tabId: target.tabId, files: plain(files) }); },
    },
    commands: { onCommand: event('commands.onCommand') },
    action: {
      // The browser loads the images first, and the grey ones here take longer.
      setIcon: async ({ path: paths }) => {
        for (let i = 0; i < (paths[16].includes('paused') ? 50 : 1); i++) await null;
        toolbar.icons = plain(paths);
      },
      setTitle: async ({ title }) => { toolbar.title = title; },
    },
    tabs: {
      TAB_ID_NONE: -1,
      query: async ({ windowId } = {}) => {
        tabReads++;
        return openTabs.filter((tab) => windowId === undefined || tab.windowId === windowId);
      },
      sendMessage: async (tabId, message) => { sent.push({ tabId, ...plain(message) }); },
      onCreated: event('tabs.onCreated'), onRemoved: event('tabs.onRemoved'), onMoved: event('tabs.onMoved'),
      onActivated: event('tabs.onActivated'),
      onDetached: unusedEvent(), onAttached: unusedEvent(), onUpdated: event('tabs.onUpdated'),
    },
    tabGroups: {
      query: async ({ windowId, collapsed }) => groups.filter(
        (group) => group.windowId === windowId && group.collapsed === collapsed),
      onUpdated: event('tabGroups.onUpdated'),
    },
    bookmarks: {
      onCreated: event('bookmarks.onCreated'),
      onChanged: event('bookmarks.onChanged'),
      update: async (id, { title }) => writeTitle(id, title),
    },
    readingList: readingList === null ? undefined : {
      onEntryAdded: event('readingList.onEntryAdded'),
      onEntryUpdated: event('readingList.onEntryUpdated'),
      query: async () => [...entries.values()].map((entry) => ({ ...entry })),
      updateEntry: async ({ url, ...changes }) => updateEntry(url, plain(changes)),
    },
  };

  const context = vm.createContext({ chrome });
  context.self = context;
  context.importScripts = (file) => {
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context);
  };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8'), context);

  return {
    // The browser saving a new bookmark (Ctrl+D, star, manager...), or a
    // folder when url is undefined.
    create(title, url) {
      const id = String(nextId++);
      bookmarks.set(id, { id, title, url });
      fire('bookmarks.onCreated', id, { id, title, url });
      return id;
    },
    // A later write to its name: the Ctrl+D bubble closing, or the user.
    rename: writeTitle,
    // The browser saving a page to the Reading list, or syncing one in.
    addToReadingList(title, url, hasBeenRead = false) {
      entries.set(url, { url, title, hasBeenRead });
      fire('readingList.onEntryAdded', { url, title, hasBeenRead });
    },
    updateReadingList: updateEntry,
    removeFromReadingList: (url) => entries.delete(url),
    readingList: () => [...entries.values()],
    fire,
    sent,
    injected,
    toolbar,
    // The user pressing the extension's keyboard shortcut.
    pressPauseKey: () => fire('commands.onCommand', 'toggle-pause'),
    // The popup saving a setting: storage changes, then says so.
    save: (key, newValue) => saveAll({ [key]: newValue }),
    saveAll,
    // Everything the extension's local storage holds.
    saved: () => plain(settings),
    // The popup opening its connection. type() reports the nine texts in its
    // fields and typeList() the custom list, with a last-tab text if given,
    // and close() is the popup going away, however it is dismissed.
    openPopup() {
      const on = { message: [], disconnect: [] };
      fire('runtime.onConnect', {
        name: 'popup',
        onMessage: { addListener: (fn) => on.message.push(fn) },
        onDisconnect: { addListener: (fn) => on.disconnect.push(fn) },
      });
      return {
        type: (customTexts) => on.message.forEach((fn) => running.push(Promise.resolve(fn({ customTexts })))),
        typeList: (texts, lastTab) => on.message.forEach((fn) => running.push(Promise.resolve(fn({ customList: { texts, lastTab } })))),
        close: () => on.disconnect.forEach((fn) => running.push(Promise.resolve(fn()))),
      };
    },
    // The user collapsing or expanding a tab group.
    setCollapsed(id, collapsed) {
      const group = groups.find((candidate) => candidate.id === id);
      group.collapsed = collapsed;
      fire('tabGroups.onUpdated', group);
    },
    // The user switching to a tab of a window.
    activate({ id, windowId }) {
      for (const tab of openTabs) if (tab.windowId === windowId) tab.active = tab.id === id;
      fire('tabs.onActivated', { tabId: id, windowId });
    },
    breakStorage() {
      storageFails = true;
    },
    tabReads: () => tabReads,
    // A tab's content script asking what to show.
    ask: (tab) => new Promise((resolve) => {
      fire('runtime.onMessage', { type: 'getShortcutPosition' }, { tab }, (reply) => resolve(plain(reply)));
    }),
    titleOf: (id) => bookmarks.get(id).title,
    async settle() {
      while (running.length) await running.shift();
    },
  };
}

// Ten tabs in window 1 and one in window 2, so every kind of position occurs.
const windowTabs = [
  ...Array.from({ length: 10 }, (_, index) => ({ id: 100 + index, index, windowId: 1, groupId: -1 })),
  { id: 200, index: 0, windowId: 2, groupId: -1 },
];

test('a tab that asks is answered with its shortcut position and mark together', async () => {
  const browser = loadBackground(windowTabs);
  assert.deepEqual(await browser.ask(windowTabs[1]), { position: 2, mark: '\u2063②\u2063 ' });
  assert.deepEqual(await browser.ask(windowTabs[9]), { position: 9, mark: '\u2063⑨\u2063 ' });
  assert.deepEqual(await browser.ask(windowTabs[8]), { position: null, mark: null });
});

test('moving a tab sends every tab of the window its shortcut position and mark together', async () => {
  const browser = loadBackground(windowTabs);
  browser.fire('tabs.onMoved', 100, { windowId: 1 });
  await browser.settle();
  const expected = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧'].map((text, i) => (
    { tabId: 100 + i, type: 'shortcutPosition', position: i + 1, mark: `\u2063${text}\u2063 ` }));
  expected.push(
    { tabId: 108, type: 'shortcutPosition', position: null, mark: null },
    { tabId: 109, type: 'shortcutPosition', position: 9, mark: '\u2063⑨\u2063 ' },
  );
  assert.deepEqual(browser.sent, expected);
});

test('a tab that finishes loading is alone sent its shortcut position and mark', async () => {
  const browser = loadBackground(windowTabs);
  browser.fire('tabs.onUpdated', 200, { status: 'complete' }, windowTabs[10]);
  await browser.settle();
  await new Promise(setImmediate); // the listener does not return its promise
  assert.deepEqual(
    browser.sent,
    [{ tabId: 200, type: 'shortcutPosition', position: 1, mark: '\u2063①\u2063 ' }],
  );
});

test('turning the extension on injects the content script into every open tab that is not sleeping', async () => {
  const browser = loadBackground([
    { id: 1, index: 0, windowId: 1, groupId: -1 },
    { id: 2, index: 1, windowId: 1, groupId: -1, discarded: true },
    { id: 3, index: 2, windowId: 1, groupId: -1, status: 'unloaded' },
    { id: 4, index: 0, windowId: 2, groupId: -1 },
  ]);
  browser.fire('runtime.onEnabled');
  await browser.settle();
  await new Promise(setImmediate); // the listener does not return its promise
  const files = ['core.js', 'content.js'];
  assert.deepEqual(browser.injected, [{ tabId: 1, files }, { tabId: 4, files }]);
});

test('a browser that cannot say the extension was turned on still gets marks', async () => {
  const browser = loadBackground(windowTabs, { hasOnEnabled: false });
  assert.deepEqual(await browser.ask(windowTabs[1]), { position: 2, mark: '\u2063②\u2063 ' });
});

// The saved mark style.

test('a tab that asks is given its mark in the saved style', async () => {
  for (const [markStyle, first, last] of [
    ['superscript', '¹', '⁹'], ['plain', '1', '9'], ['dotted', '1.', '9.'],
    ['bracketed', '[1]', '[9]'], ['circled', '①', '⑨'],
  ]) {
    const browser = loadBackground(windowTabs, { settings: { markStyle } });
    assert.deepEqual(await browser.ask(windowTabs[0]), { position: 1, mark: `\u2063${first}\u2063 ` });
    assert.deepEqual(await browser.ask(windowTabs[9]), { position: 9, mark: `\u2063${last}\u2063 ` });
  }
});

test('saving another style sends every tab of every window its mark in that style', async () => {
  const browser = loadBackground(windowTabs, { settings: { markStyle: 'plain' } });
  browser.save('markStyle', 'bracketed');
  await browser.settle();
  const expected = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
    { tabId: 99 + n, type: 'shortcutPosition', position: n, mark: `\u2063[${n}]\u2063 ` }));
  expected.push(
    { tabId: 108, type: 'shortcutPosition', position: null, mark: null },
    { tabId: 109, type: 'shortcutPosition', position: 9, mark: '\u2063[9]\u2063 ' },
    { tabId: 200, type: 'shortcutPosition', position: 1, mark: '\u2063[1]\u2063 ' },
  );
  assert.deepEqual(browser.sent.sort((a, b) => a.tabId - b.tabId), expected);
});

const CUSTOM_TEXTS = ['one', '', '🔥', '🔥', 'a b', '6', '[7]', '👩‍💻', 'last'];

test('choosing the custom style sends each tab its own text, and no mark for a blank one', async () => {
  const browser = loadBackground(windowTabs, { settings: { markStyle: 'plain' } });
  browser.saveAll({ markStyle: 'custom', customTexts: CUSTOM_TEXTS });
  await browser.settle();
  const window1 = browser.sent.filter(({ tabId }) => tabId < 200);
  assert.deepEqual(window1.map(({ position, mark }) => [position, mark]), [
    [1, '\u2063one\u2063 '], [2, null], [3, '\u2063🔥\u2063 '], [4, '\u2063🔥\u2063 '],
    [5, '\u2063a b\u2063 '], [6, '\u20636\u2063 '], [7, '\u2063[7]\u2063 '], [8, '\u2063👩‍💻\u2063 '],
    [null, null], [9, '\u2063last\u2063 '],
  ]);
  assert.deepEqual(await browser.ask(windowTabs[1]), { position: 2, mark: null });
});

test('changing a custom text sends every tab of every window its mark again', async () => {
  const browser = loadBackground(windowTabs, { settings: { markStyle: 'custom', customTexts: CUSTOM_TEXTS } });
  browser.save('customTexts', ['first', ...CUSTOM_TEXTS.slice(1)]);
  await browser.settle();
  assert.equal(browser.sent.length, windowTabs.length);
  for (const tabId of [100, 200]) {
    assert.equal(browser.sent.find((message) => message.tabId === tabId).mark, '\u2063first\u2063 ');
  }
});

test('text typed in the popup reaches the tabs only once the popup closes', async () => {
  const browser = loadBackground(windowTabs, { settings: { markStyle: 'custom', customTexts: CUSTOM_TEXTS } });
  const popup = browser.openPopup();
  popup.type(['f', ...CUSTOM_TEXTS.slice(1)]);
  popup.type(['first', ...CUSTOM_TEXTS.slice(1)]);
  await browser.settle();
  assert.deepEqual(browser.sent, [], 'half-typed text is held back');

  popup.close();
  await browser.settle();
  assert.equal(browser.sent.length, windowTabs.length);
  assert.equal(browser.sent.find(({ tabId }) => tabId === 200).mark, '\u2063first\u2063 ');
});

test('a popup that closes with nothing typed changes nothing', async () => {
  const browser = loadBackground(windowTabs, { settings: { markStyle: 'custom', customTexts: CUSTOM_TEXTS } });
  browser.openPopup().close();
  await browser.settle();
  assert.deepEqual(browser.sent, []);
});

test('a custom style whose saved texts are invalid gives circled marks', async () => {
  for (const customTexts of [undefined, null, ['one'], [...CUSTOM_TEXTS.slice(1), 9]]) {
    const browser = loadBackground(windowTabs, { settings: { markStyle: 'custom', customTexts } });
    assert.deepEqual(await browser.ask(windowTabs[1]), { position: 2, mark: '\u2063②\u2063 ' });
  }
});

test('an invalid saved style gives circled marks', async () => {
  for (const markStyle of ['fancy', 7, null]) {
    const browser = loadBackground(windowTabs, { settings: { markStyle } });
    assert.deepEqual(await browser.ask(windowTabs[1]), { position: 2, mark: '\u2063②\u2063 ' });
  }
});

test('saved settings that cannot be read give circled marks', async () => {
  const browser = loadBackground(windowTabs, { settings: { markStyle: 'plain' } });
  browser.breakStorage();
  assert.deepEqual(await browser.ask(windowTabs[1]), { position: 2, mark: '\u2063②\u2063 ' });
  browser.fire('tabs.onMoved', 200, { windowId: 2 });
  await browser.settle();
  assert.deepEqual(
    browser.sent,
    [{ tabId: 200, type: 'shortcutPosition', position: 1, mark: '\u2063①\u2063 ' }],
  );
});

// Mark every tab: preset styles mark tabs by their tab number.

const tabsOfWindow = (windowId, count) => Array.from(
  { length: count }, (_, index) => ({ id: windowId * 100 + index, index, windowId, groupId: -1 }));

// The [position, mark text] each tab of a window was last sent, in tab order.
function lastSent(browser, tabs) {
  return tabs.map(({ id }) => {
    const { position, mark } = browser.sent.findLast(({ tabId }) => tabId === id);
    return [position, mark && /^\u2063(.+)\u2063 $/.exec(mark)[1]];
  });
}

test('marking every tab gives each visible tab its tab number, the last included, and keeps shortcut positions', async () => {
  const first8 = [[1, '①'], [2, '②'], [3, '③'], [4, '④'], [5, '⑤'], [6, '⑥'], [7, '⑦'], [8, '⑧']];
  for (const [count, expected] of [
    [1, first8.slice(0, 1)],
    [3, first8.slice(0, 3)],
    [8, first8],
    [9, [...first8, [9, '⑨']]],
    [10, [...first8, [null, '⑨'], [9, '⑩']]],
    [12, [...first8, [null, '⑨'], [null, '⑩'], [null, '⑪'], [9, '⑫']]],
  ]) {
    const tabs = tabsOfWindow(1, count);
    const browser = loadBackground(tabs, { settings: { markEveryTab: true } });
    browser.fire('tabs.onMoved', 100, { windowId: 1 });
    await browser.settle();
    assert.deepEqual(lastSent(browser, tabs), expected, `${count} tabs`);
  }
});

test('with every tab marked, the custom style gives each tab its text in the custom list, and none if blank or not added', async () => {
  const settings = {
    markStyle: 'custom', customTexts: CUSTOM_TEXTS, markEveryTab: true,
    customList: { texts: ['a', 'b', '', 'd', 'e', 'f', 'g', 'h', 'i', '', 'k'] },
  };
  const first8 = [[1, 'a'], [2, 'b'], [3, null], [4, 'd'], [5, 'e'], [6, 'f'], [7, 'g'], [8, 'h']];
  for (const [count, expected] of [
    [2, first8.slice(0, 2)],
    [9, [...first8, [9, 'i']]],
    [11, [...first8, [null, 'i'], [null, null], [9, 'k']]],
    [13, [...first8, [null, 'i'], [null, null], [null, 'k'], [null, null], [9, null]]],
  ]) {
    const tabs = tabsOfWindow(1, count);
    const browser = loadBackground(tabs, { settings });
    browser.fire('tabs.onMoved', 100, { windowId: 1 });
    await browser.settle();
    assert.deepEqual(lastSent(browser, tabs), expected, `${count} tabs`);
  }
});

test('a last-tab text goes on the last visible tab, whatever its number, and wins over its numbered text', async () => {
  const texts = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
  const first8 = [[1, 'a'], [2, 'b'], [3, 'c'], [4, 'd'], [5, 'e'], [6, 'f'], [7, 'g'], [8, 'h']];
  for (const [lastTab, count, expected] of [
    // Not added: the last tab gets its numbered text.
    [undefined, 1, [[1, 'a']]],
    [undefined, 3, first8.slice(0, 3)],
    [undefined, 10, [...first8, [null, 'i'], [9, 'j']]],
    // Added but blank: the last tab gets no mark.
    ['', 1, [[1, null]]],
    ['', 3, [[1, 'a'], [2, 'b'], [3, null]]],
    ['', 10, [...first8, [null, 'i'], [9, null]]],
    // Filled.
    ['end', 1, [[1, 'end']]],
    ['end', 3, [[1, 'a'], [2, 'b'], [3, 'end']]],
    ['end', 9, [...first8, [9, 'end']]],
    ['end', 10, [...first8, [null, 'i'], [9, 'end']]],
    ['end', 12, [...first8, [null, 'i'], [null, 'j'], [null, null], [9, 'end']]],
  ]) {
    const tabs = tabsOfWindow(1, count);
    const settings = { markStyle: 'custom', customTexts: CUSTOM_TEXTS, markEveryTab: true, customList: { texts, lastTab } };
    const browser = loadBackground(tabs, { settings });
    browser.fire('tabs.onMoved', 100, { windowId: 1 });
    await browser.settle();
    assert.deepEqual(lastSent(browser, tabs), expected, `${JSON.stringify(lastTab)}, ${count} tabs`);
  }
});

test('a missing or invalid custom list counts as the starting list: the first of the nine texts, for tab 1', async () => {
  for (const customList of [undefined, null, 'one', [], ['a', 'b'], {}, { texts: 'one' }, { texts: [] },
    { texts: ['a', null] }, { texts: ['a', 2] }, { lastTab: 'end' }, { texts: [], lastTab: 'end' },
    { texts: ['a', 'b'], lastTab: null }, { texts: ['a', 'b'], lastTab: 9 }, { texts: ['a', 'b'], lastTab: ['end'] }]) {
    for (const [customTexts, first] of [[CUSTOM_TEXTS, 'one'], [undefined, '①'], [['bad'], '①']]) {
      const settings = { markStyle: 'custom', customTexts, markEveryTab: true, customList };
      const browser = loadBackground(windowTabs, { settings });
      const label = JSON.stringify({ customList, customTexts });
      assert.deepEqual(await browser.ask(windowTabs[0]), { position: 1, mark: signed(first) }, label);
      assert.deepEqual(await browser.ask(windowTabs[1]), { position: 2, mark: null }, label);
      assert.deepEqual(await browser.ask(windowTabs[9]), { position: 9, mark: null }, label);
    }
  }
});

const LIST_SETTINGS = {
  markStyle: 'custom', customTexts: CUSTOM_TEXTS, markEveryTab: true, customList: { texts: ['a', 'b'] },
};

test('changing the custom list re-marks every tab of every window, leaving hidden tabs out', async () => {
  // Tab 2 of window 1 is in a collapsed group.
  const window1 = tabsOfWindow(1, 4).map((tab) => ({ ...tab, groupId: tab.index === 1 ? 5 : -1 }));
  const window2 = tabsOfWindow(2, 2);
  const browser = loadBackground([...window1, ...window2], {
    settings: LIST_SETTINGS, groups: [{ id: 5, windowId: 1, collapsed: true }],
  });
  browser.save('customList', { texts: ['x', '', 'z'] });
  await browser.settle();
  assert.equal(browser.sent.length, 6);
  assert.deepEqual(lastSent(browser, window1), [[1, 'x'], [null, null], [2, null], [3, 'z']]);
  assert.deepEqual(lastSent(browser, window2), [[1, 'x'], [2, null]]);
});

test('switching the option or the style brings back the nine texts and the list unchanged', async () => {
  const tabs = tabsOfWindow(1, 3);
  const browser = loadBackground(tabs, { settings: LIST_SETTINGS });
  for (const [key, value, expected] of [
    ['markEveryTab', false, [[1, 'one'], [2, null], [3, '🔥']]],
    ['markEveryTab', true, [[1, 'a'], [2, 'b'], [3, null]]],
    ['markStyle', 'plain', [[1, '1'], [2, '2'], [3, '3']]],
    ['markStyle', 'custom', [[1, 'a'], [2, 'b'], [3, null]]],
  ]) {
    browser.save(key, value);
    await browser.settle();
    assert.deepEqual(lastSent(browser, tabs), expected, `${key} ${value}`);
  }
});

test('list text still being typed is saved when the popup closes, and the nine texts stay as they were', async () => {
  const tabs = tabsOfWindow(1, 3);
  const browser = loadBackground(tabs, { settings: LIST_SETTINGS });
  const popup = browser.openPopup();
  popup.typeList(['a', 'n']);
  popup.typeList(['a', 'new']);
  await browser.settle();
  assert.deepEqual(browser.sent, [], 'half-typed text is held back');

  popup.close();
  await browser.settle();
  assert.deepEqual(lastSent(browser, tabs), [[1, 'a'], [2, 'new'], [3, null]]);
  assert.deepEqual(browser.saved(), { ...LIST_SETTINGS, customList: { texts: ['a', 'new'] } });
});

test('one of the nine texts still being typed is saved when the popup closes, and the list stays as it was', async () => {
  const settings = { ...LIST_SETTINGS, markEveryTab: false };
  const tabs = tabsOfWindow(1, 2);
  const browser = loadBackground(tabs, { settings });
  const popup = browser.openPopup();
  const customTexts = ['new', ...CUSTOM_TEXTS.slice(1)];
  popup.type(customTexts);
  popup.close();
  await browser.settle();
  assert.deepEqual(lastSent(browser, tabs), [[1, 'new'], [2, null]]);
  assert.deepEqual(browser.saved(), { ...settings, customTexts });
});

test('a last-tab text still being typed is saved when the popup closes, blank or not', async () => {
  for (const [lastTab, mark] of [['end', 'end'], ['', null]]) {
    const tabs = tabsOfWindow(1, 2);
    const browser = loadBackground(tabs, { settings: LIST_SETTINGS });
    const popup = browser.openPopup();
    popup.typeList(['a', 'b'], lastTab);
    popup.close();
    await browser.settle();
    assert.deepEqual(lastSent(browser, tabs), [[1, 'a'], [2, mark]]);
    assert.deepEqual(browser.saved(), { ...LIST_SETTINGS, customList: { texts: ['a', 'b'], lastTab } });
  }
});

test('the last-tab text follows whichever tab is last as tabs open, close and move', async () => {
  const tabs = tabsOfWindow(1, 2);
  const [first, second] = tabs;
  const settings = { ...LIST_SETTINGS, customList: { texts: ['a', 'b'], lastTab: 'end' } };
  const browser = loadBackground(tabs, { settings });

  const third = { id: 102, index: 2, windowId: 1, groupId: -1 };
  tabs.push(third);
  browser.fire('tabs.onCreated', third);
  await browser.settle();
  assert.deepEqual(lastSent(browser, [first, second, third]), [[1, 'a'], [2, 'b'], [3, 'end']]);

  const fourth = { id: 103, index: 3, windowId: 1, groupId: -1 };
  tabs.push(fourth);
  browser.fire('tabs.onCreated', fourth);
  await browser.settle();
  assert.deepEqual(
    lastSent(browser, [first, second, third, fourth]), [[1, 'a'], [2, 'b'], [3, null], [4, 'end']]);

  // The first tab moves to the end.
  [second, third, fourth, first].forEach((tab, index) => { tab.index = index; });
  browser.fire('tabs.onMoved', first.id, { windowId: 1 });
  await browser.settle();
  assert.deepEqual(
    lastSent(browser, [second, third, fourth, first]), [[1, 'a'], [2, 'b'], [3, null], [4, 'end']]);

  tabs.splice(tabs.indexOf(first), 1);
  browser.fire('tabs.onRemoved', first.id, { windowId: 1, isWindowClosing: false });
  await browser.settle();
  await new Promise(setImmediate); // the listener does not return its promise
  assert.deepEqual(lastSent(browser, [second, third, fourth]), [[1, 'a'], [2, 'b'], [3, 'end']]);
});

test('the last-tab text goes to the last visible tab, just before a collapsed group at the end', async () => {
  const tabs = tabsOfWindow(1, 4).map((tab) => ({ ...tab, groupId: tab.index >= 2 ? 5 : -1 }));
  const groups = [{ id: 5, windowId: 1, collapsed: true }];
  const settings = { ...LIST_SETTINGS, customList: { texts: ['a', 'b', 'c'], lastTab: 'end' } };
  const browser = loadBackground(tabs, { settings, groups });
  browser.fire('tabs.onMoved', 100, { windowId: 1 });
  await browser.settle();
  assert.deepEqual(lastSent(browser, tabs), [[1, 'a'], [2, 'end'], [null, null], [null, null]]);

  browser.setCollapsed(5, false);
  await browser.settle();
  assert.deepEqual(lastSent(browser, tabs), [[1, 'a'], [2, 'b'], [3, 'c'], [4, 'end']]);
});

test('adding, changing and removing the last-tab text re-marks every tab of every window', async () => {
  const window1 = tabsOfWindow(1, 3);
  const window2 = tabsOfWindow(2, 1);
  const browser = loadBackground([...window1, ...window2], { settings: LIST_SETTINGS });
  for (const [customList, expected1, expected2] of [
    [{ texts: ['a', 'b'], lastTab: 'end' }, [[1, 'a'], [2, 'b'], [3, 'end']], [[1, 'end']]],
    [{ texts: ['a', 'b'], lastTab: '' }, [[1, 'a'], [2, 'b'], [3, null]], [[1, null]]],
    [{ texts: ['a', 'b'] }, [[1, 'a'], [2, 'b'], [3, null]], [[1, 'a']]],
  ]) {
    browser.save('customList', customList);
    await browser.settle();
    assert.deepEqual(lastSent(browser, window1), expected1, JSON.stringify(customList));
    assert.deepEqual(lastSent(browser, window2), expected2, JSON.stringify(customList));
  }
  assert.equal(browser.sent.length, 12);
});

test('the last-tab text has no effect unless every tab is marked in the custom style', async () => {
  const tabs = tabsOfWindow(1, 2);
  const customList = { texts: ['a', 'b'], lastTab: 'end' };
  for (const [changes, expected] of [
    [{ markEveryTab: false }, [[1, 'one'], [2, null]]],
    [{ markStyle: 'plain' }, [[1, '1'], [2, '2']]],
    [{ markStyle: 'plain', keepLastTabMark: true }, [[1, '1'], [2, '2']]],
  ]) {
    const browser = loadBackground(tabs, { settings: { ...LIST_SETTINGS, customList, ...changes } });
    browser.fire('tabs.onMoved', 100, { windowId: 1 });
    await browser.settle();
    assert.deepEqual(lastSent(browser, tabs), expected, JSON.stringify(changes));
  }
});

test('a missing or invalid option to mark every tab counts as off', async () => {
  for (const markEveryTab of [undefined, null, false, 0, 1, 'true', 'false', {}, [true]]) {
    const browser = loadBackground(windowTabs, { settings: { markEveryTab } });
    assert.deepEqual(await browser.ask(windowTabs[8]), { position: null, mark: null }, JSON.stringify(markEveryTab));
    assert.deepEqual(await browser.ask(windowTabs[9]), { position: 9, mark: '\u2063⑨\u2063 ' });
  }
});

test('changing the option to mark every tab re-marks every tab of every window, each window counted alone', async () => {
  const window1 = tabsOfWindow(1, 11);
  const window2 = tabsOfWindow(2, 10);
  const browser = loadBackground([...window1, ...window2], { settings: { markStyle: 'dotted' } });
  const first8 = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, `${n}.`]);

  browser.save('markEveryTab', true);
  await browser.settle();
  assert.equal(browser.sent.length, 21);
  assert.deepEqual(lastSent(browser, window1), [...first8, [null, '9.'], [null, '10.'], [9, '11.']]);
  assert.deepEqual(lastSent(browser, window2), [...first8, [null, '9.'], [9, '10.']]);

  browser.save('markEveryTab', false);
  await browser.settle();
  assert.equal(browser.sent.length, 42);
  assert.deepEqual(lastSent(browser, window1), [...first8, [null, null], [null, null], [9, '9.']]);
  assert.deepEqual(lastSent(browser, window2), [...first8, [null, null], [9, '9.']]);
});

test('with every tab marked, hidden tabs are neither marked nor counted until their group expands', async () => {
  // Tabs 3 and 4 and the last one are in collapsed groups; tab 7 is in an
  // expanded one.
  const tabs = tabsOfWindow(1, 13).map((tab) => ({
    ...tab, groupId: { 2: 5, 3: 5, 6: 6, 12: 7 }[tab.index] ?? -1,
  }));
  const groups = [
    { id: 5, windowId: 1, collapsed: true }, { id: 6, windowId: 1, collapsed: false },
    { id: 7, windowId: 1, collapsed: true },
  ];
  const browser = loadBackground(tabs, { settings: { markStyle: 'plain' }, groups });
  browser.save('markEveryTab', true);
  await browser.settle();
  assert.deepEqual(lastSent(browser, tabs), [
    [1, '1'], [2, '2'], [null, null], [null, null], [3, '3'], [4, '4'], [5, '5'], [6, '6'], [7, '7'],
    [8, '8'], [null, '9'], [9, '10'], [null, null],
  ]);

  browser.setCollapsed(5, false);
  await browser.settle();
  assert.deepEqual(lastSent(browser, tabs), [
    [1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6'], [7, '7'], [8, '8'], [null, '9'],
    [null, '10'], [null, '11'], [9, '12'], [null, null],
  ]);
});

test('keeping the last-tab mark gives the last of 10 or more visible tabs the text for 9, and changes nothing below that', async () => {
  const first8 = [[1, '①'], [2, '②'], [3, '③'], [4, '④'], [5, '⑤'], [6, '⑥'], [7, '⑦'], [8, '⑧']];
  for (const [count, expected] of [
    [1, first8.slice(0, 1)],
    [8, first8],
    [9, [...first8, [9, '⑨']]],
    [10, [...first8, [null, '⑨'], [9, '⑨']]],
    [12, [...first8, [null, '⑨'], [null, '⑩'], [null, '⑪'], [9, '⑨']]],
  ]) {
    const tabs = tabsOfWindow(1, count);
    const browser = loadBackground(tabs, { settings: { markEveryTab: true, keepLastTabMark: true } });
    browser.fire('tabs.onMoved', 100, { windowId: 1 });
    await browser.settle();
    assert.deepEqual(lastSent(browser, tabs), expected, `${count} tabs`);
  }
});

test('a missing or invalid option to keep the last-tab mark counts as off', async () => {
  for (const keepLastTabMark of [undefined, null, false, 0, 1, 'true', 'false', {}, [true]]) {
    const browser = loadBackground(windowTabs, { settings: { markEveryTab: true, keepLastTabMark } });
    assert.deepEqual(
      await browser.ask(windowTabs[9]), { position: 9, mark: '\u2063⑩\u2063 ' }, JSON.stringify(keepLastTabMark));
  }
});

test('keeping the last-tab mark has no effect unless every tab is marked in a preset style', async () => {
  const first8 = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, `${n}`]);
  const customFirst8 = CUSTOM_TEXTS.slice(0, 8).map((text, i) => [i + 1, text || null]);
  for (const [settings, expected] of [
    [{ markStyle: 'plain', markEveryTab: false }, [...first8, [null, null], [9, '9']]],
    [
      { markStyle: 'custom', customTexts: CUSTOM_TEXTS, markEveryTab: false },
      [...customFirst8, [null, null], [9, 'last']],
    ],
    [
      {
        markStyle: 'custom', customTexts: CUSTOM_TEXTS, markEveryTab: true,
        customList: { texts: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'] },
      },
      [[1, 'a'], [2, 'b'], [3, 'c'], [4, 'd'], [5, 'e'], [6, 'f'], [7, 'g'], [8, 'h'], [null, 'i'], [9, 'j']],
    ],
  ]) {
    const browser = loadBackground(windowTabs, { settings: { ...settings, keepLastTabMark: true } });
    browser.fire('tabs.onMoved', 100, { windowId: 1 });
    await browser.settle();
    assert.deepEqual(lastSent(browser, windowTabs.slice(0, 10)), expected, JSON.stringify(settings));
  }
});

test('changing the option to keep the last-tab mark re-marks every tab of every window', async () => {
  const window1 = tabsOfWindow(1, 11);
  const window2 = tabsOfWindow(2, 10);
  const settings = { markStyle: 'bracketed', markEveryTab: true };
  const browser = loadBackground([...window1, ...window2], { settings });
  const first8 = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => [n, `[${n}]`]);

  browser.save('keepLastTabMark', true);
  await browser.settle();
  assert.equal(browser.sent.length, 21);
  assert.deepEqual(lastSent(browser, window1), [...first8, [null, '[9]'], [null, '[10]'], [9, '[9]']]);
  assert.deepEqual(lastSent(browser, window2), [...first8, [null, '[9]'], [9, '[9]']]);

  browser.save('keepLastTabMark', false);
  await browser.settle();
  assert.equal(browser.sent.length, 42);
  assert.deepEqual(lastSent(browser, window1), [...first8, [null, '[9]'], [null, '[10]'], [9, '[11]']]);
  assert.deepEqual(lastSent(browser, window2), [...first8, [null, '[9]'], [9, '[10]']]);
});

test('the kept last-tab mark goes to the last visible tab, just before a collapsed group at the end', async () => {
  // The last two of 13 tabs are in a collapsed group.
  const tabs = tabsOfWindow(1, 13).map((tab) => ({ ...tab, groupId: tab.index >= 11 ? 5 : -1 }));
  const groups = [{ id: 5, windowId: 1, collapsed: true }];
  const settings = { markStyle: 'plain', markEveryTab: true, keepLastTabMark: true };
  const browser = loadBackground(tabs, { settings, groups });
  const first10 = [
    [1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5'], [6, '6'], [7, '7'], [8, '8'], [null, '9'], [null, '10'],
  ];
  browser.fire('tabs.onMoved', 100, { windowId: 1 });
  await browser.settle();
  assert.deepEqual(lastSent(browser, tabs), [...first10, [9, '9'], [null, null], [null, null]]);

  browser.setCollapsed(5, false);
  await browser.settle();
  assert.deepEqual(lastSent(browser, tabs), [...first10, [null, '11'], [null, '12'], [9, '9']]);
});

// Every new bookmark loses a leading mark, matching tab or not (issue #9):
// synced, imported and hand-named bookmarks included.
test('a new bookmark loses its mark', async () => {
  const browser = loadBackground([]);
  const id = browser.create('¹ Notes', 'https://notes.example.com/');
  await browser.settle();
  assert.equal(browser.titleOf(id), 'Notes');
});

test('a new bookmark loses a leading mark of every digit 1-9', async () => {
  for (const digit of ['¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹']) {
    const browser = loadBackground([]);
    const id = browser.create(`${digit} Notes`, 'https://notes.example.com/');
    await browser.settle();
    assert.equal(browser.titleOf(id), 'Notes', `mark ${digit}`);
  }
});

test('a new bookmark with no mark is left alone', async () => {
  const browser = loadBackground([]);
  const id = browser.create('Notes', 'https://notes.example.com/');
  await browser.settle();
  assert.equal(browser.titleOf(id), 'Notes');
});

test('a new bookmark starting with a superscript digit but no space after it is left alone', async () => {
  const browser = loadBackground([]);
  const id = browser.create('²Notes', 'https://notes.example.com/');
  await browser.settle();
  assert.equal(browser.titleOf(id), '²Notes');
});

// The browser shows a nameless bookmark by its URL, which beats a stray mark.
test('a new bookmark named only a mark is left with no name', async () => {
  const browser = loadBackground([]);
  const id = browser.create('³ ', 'https://notes.example.com/');
  await browser.settle();
  assert.equal(browser.titleOf(id), '');
});

test('a new folder whose name starts with a mark is left alone', async () => {
  const browser = loadBackground([]);
  const id = browser.create('⁴ Reading', undefined);
  await browser.settle();
  assert.equal(browser.titleOf(id), '⁴ Reading');
});

// Only digits 1-9 make a mark: Ctrl+digit has no 0.
test('a new bookmark starting with a superscript zero is left alone', async () => {
  const browser = loadBackground([]);
  const id = browser.create('⁰ Notes', 'https://notes.example.com/');
  await browser.settle();
  assert.equal(browser.titleOf(id), '⁰ Notes');
});

test('a new bookmark with a non-breaking space after the superscript digit is left alone', async () => {
  const browser = loadBackground([]);
  const id = browser.create('¹ Notes', 'https://notes.example.com/');
  await browser.settle();
  assert.equal(browser.titleOf(id), '¹ Notes');
});

test('a new bookmark with a mark later in its name is left alone', async () => {
  const browser = loadBackground([]);
  const id = browser.create('Notes ¹ more', 'https://notes.example.com/');
  await browser.settle();
  assert.equal(browser.titleOf(id), 'Notes ¹ more');
});

// One mark is stripped, and the strip's own onChanged is a rename the
// rename rule leaves alone, so a second leading mark stays.
test('a new bookmark with two leading marks loses only the first', async () => {
  const browser = loadBackground([]);
  const id = browser.create('¹ ² Notes', 'https://notes.example.com/');
  await browser.settle();
  assert.equal(browser.titleOf(id), '² Notes');
});

// A sync or import lands many bookmarks at once.
test('many marked bookmarks created at once all lose their marks', async () => {
  const browser = loadBackground([]);
  const digits = ['¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];
  const ids = Array.from({ length: 50 }, (_, i) =>
    browser.create(`${digits[i % 9]} Synced ${i}`, `https://synced${i}.example.com/`));
  await browser.settle();
  ids.forEach((id, i) => assert.equal(browser.titleOf(id), `Synced ${i}`));
});

// Signed marks (ADR-0002).

test('a new bookmark loses a signed mark in any style, matching tab or not', async () => {
  for (const text of ['¹', '1', '1.', '[1]', '①', '👩‍💻']) {
    const browser = loadBackground([]);
    const id = browser.create(`${signed(text)}Notes`, 'https://notes.example.com/');
    await browser.settle();
    assert.equal(browser.titleOf(id), 'Notes', `mark ${text}`);
  }
});

test('a new bookmark whose real name looks like a mark is left alone, and keeps it behind a signed mark', async () => {
  for (const name of ['1. Introduction', '[1] Notes', '① Notes']) {
    const browser = loadBackground([]);
    const plain = browser.create(name, 'https://notes.example.com/');
    const withMark = browser.create(signed('1.') + name, 'https://notes.example.com/');
    await browser.settle();
    assert.equal(browser.titleOf(plain), name);
    assert.equal(browser.titleOf(withMark), name);
  }
});

test('a new folder whose name starts with a signed mark is left alone', async () => {
  const browser = loadBackground([]);
  const id = browser.create(marked(4, 'Reading'), undefined);
  await browser.settle();
  assert.equal(browser.titleOf(id), marked(4, 'Reading'));
});

// Renames (ADR-0001): only a signed mark is removed, whatever tabs are open.

test('a name edited in the Ctrl+D bubble behind the mark loses only the mark', async () => {
  const browser = loadBackground([]);
  const id = browser.create(marked(2, 'Example Domain'), 'https://example.com/');
  await browser.settle();
  browser.rename(id, marked(2, 'My example'));
  await browser.settle();
  assert.equal(browser.titleOf(id), 'My example');
});

// Chromium's Ctrl+D / star bubble creates the bookmark, then writes its Name
// field (filled with the marked title when it opened) back when it closes,
// after the extension already renamed it (issue #8).
test('the Ctrl+D bubble writing the marked title back loses a mark in any style, matching tab or not', async () => {
  const url = 'https://example.com/';
  for (const text of ['¹', '1', '1.', '[1]', '①', '👩‍💻']) {
    const title = `${signed(text)}Example Domain`;
    for (const openTabs of [[], [{ id: 1, index: 0, windowId: 1, groupId: -1, url, title }]]) {
      const browser = loadBackground(openTabs);
      const id = browser.create(title, url);
      await browser.settle();
      browser.rename(id, title);
      await browser.settle();
      assert.equal(browser.titleOf(id), 'Example Domain', `mark ${text}, ${openTabs.length} tabs`);
    }
  }
});

test('bookmarks lose a mark from an earlier custom text no longer in use', async () => {
  const url = 'https://example.com/';
  const browser = loadBackground([], { settings: { markStyle: 'custom', customTexts: CUSTOM_TEXTS } });
  const created = browser.create(`${signed('old text')}Example`, url);
  const renamed = browser.create('Example', url);
  await browser.settle();
  browser.rename(renamed, `${signed('🦊')}My example`);
  await browser.settle();
  assert.equal(browser.titleOf(created), 'Example');
  assert.equal(browser.titleOf(renamed), 'My example');
});

test('a rename to an unsigned mark, or to a real name that looks like one, is left alone', async () => {
  const url = 'https://example.com/';
  for (const name of ['¹ Notes', '1. Introduction', '[1] Notes', '① Notes']) {
    // The tab shows the very same name, which no longer makes a difference.
    const browser = loadBackground([{ id: 1, index: 0, windowId: 1, groupId: -1, url, title: name }]);
    const id = browser.create('Notes', url);
    await browser.settle();
    browser.rename(id, name);
    await browser.settle();
    assert.equal(browser.titleOf(id), name);
  }
});

test('a rename to a signed mark before a name that looks like a mark keeps that name', async () => {
  for (const name of ['¹ Notes', '1. Introduction']) {
    const browser = loadBackground([]);
    const id = browser.create('Notes', 'https://notes.example.com/');
    await browser.settle();
    browser.rename(id, signed('1.') + name);
    await browser.settle();
    assert.equal(browser.titleOf(id), name);
  }
});

test('a folder renamed to a name starting with a signed mark is left alone', async () => {
  const browser = loadBackground([]);
  const id = browser.create('Reading', undefined);
  await browser.settle();
  browser.rename(id, marked(4, 'Reading'));
  await browser.settle();
  assert.equal(browser.titleOf(id), marked(4, 'Reading'));
});

test('cleaning up new and renamed bookmarks never reads the open tabs', async () => {
  const browser = loadBackground(windowTabs);
  const id = browser.create(marked(2, 'Example Domain'), 'https://example.com/');
  await browser.settle();
  browser.rename(id, marked(2, 'My example'));
  await browser.settle();
  assert.equal(browser.titleOf(id), 'My example');
  assert.equal(browser.tabReads(), 0);
});

// The Reading list saves a tab's title, mark included, as a bookmark does.

test('a page added to the Reading list loses its mark in any style and stays read or unread', async () => {
  const browser = loadBackground([]);
  browser.addToReadingList('\u2063①\u2063 Fire', 'https://a.test/');
  browser.addToReadingList('\u2063my tab\u2063 1. Introduction', 'https://b.test/', true);
  await browser.settle();
  assert.deepEqual(browser.readingList(), [
    { url: 'https://a.test/', title: 'Fire', hasBeenRead: false },
    { url: 'https://b.test/', title: '1. Introduction', hasBeenRead: true },
  ]);
});

test('a Reading list entry whose title gains a mark later loses it', async () => {
  const browser = loadBackground([]);
  browser.addToReadingList('Fire', 'https://a.test/');
  browser.updateReadingList('https://a.test/', { title: '\u2063②\u2063 Fire' });
  await browser.settle();
  assert.equal(browser.readingList()[0].title, 'Fire');
});

test('a Reading list entry whose own title only looks marked is left alone', async () => {
  const browser = loadBackground([]);
  const titles = ['¹ Notes', '1. Introduction', '① First', 'GitHub \u2063①\u2063 '];
  titles.forEach((title, i) => browser.addToReadingList(title, `https://${i}.test/`));
  await browser.settle();
  assert.deepEqual(browser.readingList().map(({ title }) => title), titles);
});

test('installing, updating or turning on the extension cleans the marks already in the Reading list', async () => {
  for (const event of ['runtime.onInstalled', 'runtime.onEnabled']) {
    const browser = loadBackground([], { readingList: [
      { url: 'https://a.test/', title: '\u2063①\u2063 Fire', hasBeenRead: true },
      { url: 'https://b.test/', title: '¹ Notes', hasBeenRead: false },
    ] });
    browser.fire(event);
    await browser.settle();
    assert.deepEqual(browser.readingList(), [
      { url: 'https://a.test/', title: 'Fire', hasBeenRead: true },
      { url: 'https://b.test/', title: '¹ Notes', hasBeenRead: false },
    ], event);
  }
});

test('a Reading list entry removed before it is cleaned is no error', async () => {
  const browser = loadBackground([]);
  browser.addToReadingList('\u2063①\u2063 Fire', 'https://a.test/');
  browser.removeFromReadingList('https://a.test/');
  await browser.settle();
  assert.deepEqual(browser.readingList(), []);
});

test('a browser without a Reading list still gets marks', async () => {
  const browser = loadBackground(windowTabs, { readingList: null });
  browser.fire('runtime.onInstalled');
  await browser.settle();
  assert.deepEqual(await browser.ask(windowTabs[1]), { position: 2, mark: '\u2063②\u2063 ' });
});

// The active tab, marked only if the user chooses so.

test('switching tabs takes the mark off the tab switched to and gives it back to the one left, in that window only', async () => {
  const window1 = tabsOfWindow(1, 3);
  const window2 = tabsOfWindow(2, 2);
  const browser = loadBackground([...window1, ...window2], { settings: { markStyle: 'plain' } });
  browser.activate(window1[0]);
  await browser.settle();
  assert.deepEqual(lastSent(browser, window1), [[1, null], [2, '2'], [3, '3']]);

  browser.activate(window1[2]);
  await browser.settle();
  assert.deepEqual(lastSent(browser, window1), [[1, '1'], [2, '2'], [3, null]]);
  assert.ok(browser.sent.every(({ tabId }) => tabId < 200), 'the other window is left alone');
});

test('changing the option to mark the active tab re-marks the active tab of every window', async () => {
  const window1 = tabsOfWindow(1, 2).map((tab) => ({ ...tab, active: tab.index === 1 }));
  const window2 = tabsOfWindow(2, 2).map((tab) => ({ ...tab, active: tab.index === 0 }));
  const browser = loadBackground([...window1, ...window2], { settings: { markStyle: 'plain' } });
  assert.deepEqual(await browser.ask(window1[1]), { position: 2, mark: null });

  browser.save('markActiveTab', true);
  await browser.settle();
  assert.deepEqual(lastSent(browser, window1), [[1, '1'], [2, '2']]);
  assert.deepEqual(lastSent(browser, window2), [[1, '1'], [2, '2']]);

  browser.save('markActiveTab', false);
  await browser.settle();
  assert.deepEqual(lastSent(browser, window1), [[1, '1'], [2, null]]);
  assert.deepEqual(lastSent(browser, window2), [[1, null], [2, '2']]);
});

test('the active tab has no mark when the saved settings cannot be read', async () => {
  const [tab] = tabsOfWindow(1, 1).map((only) => ({ ...only, active: true }));
  const browser = loadBackground([tab], { settings: { markActiveTab: true } });
  assert.deepEqual(await browser.ask(tab), { position: 1, mark: '\u2063①\u2063 ' });
  browser.breakStorage();
  assert.deepEqual(await browser.ask(tab), { position: 1, mark: null });
});

// Pausing.

const COLOUR_ICONS = { 16: 'icons/icon-16.png', 32: 'icons/icon-32.png' };
const GREY_ICONS = { 16: 'icons/icon-paused-16.png', 32: 'icons/icon-paused-32.png' };

test('pausing takes the mark off every tab of every window, and ending the pause puts them back', async () => {
  const [window1, window2] = [tabsOfWindow(1, 2), tabsOfWindow(2, 2)];
  const browser = loadBackground([...window1, ...window2], { settings: { markStyle: 'plain' } });

  browser.save('paused', true);
  await browser.settle();
  for (const tabs of [window1, window2]) assert.deepEqual(lastSent(browser, tabs), [[1, null], [2, null]]);

  browser.save('paused', false);
  await browser.settle();
  for (const tabs of [window1, window2]) assert.deepEqual(lastSent(browser, tabs), [[1, '1'], [2, '2']]);
});

test('the keyboard shortcut pauses, then ends the pause, and changes no other setting', async () => {
  const browser = loadBackground(tabsOfWindow(1, 1), { settings: { markStyle: 'plain' } });
  browser.pressPauseKey();
  await browser.settle();
  assert.deepEqual(browser.saved(), { markStyle: 'plain', paused: true });
  browser.pressPauseKey();
  await browser.settle();
  assert.deepEqual(browser.saved(), { markStyle: 'plain', paused: false });
});

test('two quick presses of the keyboard shortcut cancel out', async () => {
  const browser = loadBackground(tabsOfWindow(1, 1));
  browser.pressPauseKey();
  browser.pressPauseKey();
  await browser.settle();
  assert.equal(browser.saved().paused, false);
});

test('the keyboard shortcut does nothing while the saved settings cannot be read', async () => {
  const browser = loadBackground(tabsOfWindow(1, 1), { settings: { paused: true } });
  await browser.settle();
  browser.breakStorage();
  browser.pressPauseKey();
  await browser.settle();
  assert.deepEqual(browser.saved(), { paused: true });
});

test('the toolbar button turns grey and says so while paused', async () => {
  const browser = loadBackground(tabsOfWindow(1, 1));
  browser.save('paused', true);
  await browser.settle();
  assert.deepEqual(browser.toolbar, { icons: GREY_ICONS, title: 'Numeric Browser Tabs (paused)' });
  browser.save('paused', false);
  await browser.settle();
  assert.deepEqual(browser.toolbar, { icons: COLOUR_ICONS, title: 'Numeric Browser Tabs' });
});

test('the toolbar button ends up right when a pause ends before the grey icon has loaded', async () => {
  const browser = loadBackground(tabsOfWindow(1, 1));
  browser.save('paused', true);
  browser.save('paused', false);
  await browser.settle();
  await new Promise(setImmediate);
  assert.deepEqual(browser.toolbar, { icons: COLOUR_ICONS, title: 'Numeric Browser Tabs' });
});

test('a pause from before the browser restarted still shows on the toolbar button', async () => {
  const browser = loadBackground(tabsOfWindow(1, 1), { settings: { paused: true } });
  browser.fire('runtime.onStartup');
  await browser.settle();
  await new Promise(setImmediate);
  assert.deepEqual(browser.toolbar, { icons: GREY_ICONS, title: 'Numeric Browser Tabs (paused)' });
});

test('bookmarks still lose a mark while paused', async () => {
  const browser = loadBackground([], { settings: { paused: true } });
  const id = browser.create(marked(1, 'GitHub'), 'https://github.com/');
  await browser.settle();
  assert.equal(browser.titleOf(id), 'GitHub');
});
