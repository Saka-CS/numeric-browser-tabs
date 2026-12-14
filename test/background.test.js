'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Runs background.js against a fake browser holding the given open tabs and a
// bookmark store. Like the real one, the store fires onCreated/onChanged for
// every write, the extension's own included. settle() waits for every
// listener the events started.
function loadBackground(openTabs) {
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
  const bookmarks = new Map();
  let nextId = 1;
  // Every write to a bookmark's name, by the extension or anyone else.
  const writeTitle = (id, title) => {
    bookmarks.get(id).title = title;
    fire('bookmarks.onChanged', id, { title, url: bookmarks.get(id).url });
  };

  const chrome = {
    runtime: { onMessage: unusedEvent(), onInstalled: unusedEvent(), onStartup: unusedEvent() },
    tabs: {
      TAB_ID_NONE: -1,
      query: async () => openTabs,
      onCreated: unusedEvent(), onRemoved: unusedEvent(), onMoved: unusedEvent(),
      onDetached: unusedEvent(), onAttached: unusedEvent(), onUpdated: unusedEvent(),
    },
    tabGroups: { query: async () => [], onUpdated: unusedEvent() },
    bookmarks: {
      onCreated: event('bookmarks.onCreated'),
      onChanged: event('bookmarks.onChanged'),
      update: async (id, { title }) => writeTitle(id, title),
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
    titleOf: (id) => bookmarks.get(id).title,
    async settle() {
      while (running.length) await running.shift();
    },
  };
}

const markedTabs = [{ url: 'https://example.com/', title: '² Example Domain' }];

test('a new bookmark of a marked tab is renamed to its own title', async () => {
  const browser = loadBackground(markedTabs);
  const id = browser.create('² Example Domain', 'https://example.com/');
  await browser.settle();
  assert.equal(browser.titleOf(id), 'Example Domain');
});

// Chromium's Ctrl+D / star bubble creates the bookmark, then writes its Name
// field (filled with the marked title when it opened) back when it closes,
// after the extension already renamed it (issue #8).
test('the Ctrl+D bubble writing the marked title back on close is renamed again', async () => {
  const browser = loadBackground(markedTabs);
  const id = browser.create('² Example Domain', 'https://example.com/');
  await browser.settle();
  browser.rename(id, '² Example Domain');
  await browser.settle();
  assert.equal(browser.titleOf(id), 'Example Domain');
});

// Every new bookmark loses a leading mark, matching tab or not (issue #9):
// synced, imported and hand-named bookmarks included.
test('a new marked bookmark that matches no open tab loses its mark', async () => {
  const browser = loadBackground(markedTabs);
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

// Only new bookmarks lose any mark; a rename is cleaned up only when it
// gives an open tab's marked title (the Ctrl+D bubble's write-back).
test('an existing bookmark renamed to a marked name matching no open tab is left alone', async () => {
  const browser = loadBackground(markedTabs);
  const id = browser.create('Notes', 'https://notes.example.com/');
  await browser.settle();
  browser.rename(id, '¹ Notes');
  await browser.settle();
  assert.equal(browser.titleOf(id), '¹ Notes');
});

test('a bookmark renamed by hand to a different name is left alone', async () => {
  const browser = loadBackground(markedTabs);
  const id = browser.create('² Example Domain', 'https://example.com/');
  await browser.settle();
  browser.rename(id, '² My example');
  await browser.settle();
  assert.equal(browser.titleOf(id), '² My example');
});

// Any rename counts, not just the bubble's (ADR-0001): a name set by hand to
// an open tab's marked title is indistinguishable from the bubble's write.
test('an old bookmark renamed by hand to a marked tab title gets the own title', async () => {
  const browser = loadBackground(markedTabs);
  const id = browser.create('Example', 'https://example.com/');
  await browser.settle();
  browser.rename(id, '⁷ Example Domain');
  await browser.settle();
  assert.equal(browser.titleOf(id), 'Example Domain');
});

// #8's rule needs the same URL as well as the open tab's marked title.
test('a bookmark renamed to a marked tab title under a different URL is left alone', async () => {
  const browser = loadBackground(markedTabs);
  const id = browser.create('Other', 'https://other.example.com/');
  await browser.settle();
  browser.rename(id, '² Example Domain');
  await browser.settle();
  assert.equal(browser.titleOf(id), '² Example Domain');
});
