'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTabMarker } = require('../core.js');

// A stand-in for the page's document.title, recording every write the marker makes.
function fakePage(initialTitle) {
  const page = { title: initialTitle, writes: [] };
  page.marker = createTabMarker({
    readTitle: () => page.title,
    writeTitle: (title) => { page.title = title; page.writes.push(title); },
  });
  return page;
}

test('a page that rewrites its own title gets the mark reapplied to the new title', () => {
  const page = fakePage('(3) Slack');
  page.marker.setPosition(1);
  assert.equal(page.title, '¹ (3) Slack');
  page.title = '(4) Slack';
  page.marker.titleChanged();
  assert.equal(page.title, '¹ (4) Slack');
});

test('title changes before the shortcut position is known leave the title alone', () => {
  const page = fakePage('¹ Restored from session');
  page.marker.titleChanged();
  assert.deepEqual(page.writes, []);
});

test("the extension's own title write, observed as a change, does not trigger another write", () => {
  const page = fakePage('Docs');
  page.marker.setPosition(2);
  page.marker.titleChanged(); // the observer seeing our own write
  page.marker.titleChanged();
  assert.deepEqual(page.writes, ['² Docs']);
});

test('a page that appends to its marked title never shows two marks', () => {
  const page = fakePage('Inbox');
  page.marker.setPosition(3);
  for (let i = 0; i < 3; i++) {
    page.title = page.title + ' •';
    page.marker.titleChanged();
  }
  assert.equal(page.title, '³ Inbox • • •');
});

test('a page that changes its title every second always shows the mark and its latest title', () => {
  const page = fakePage('0s');
  page.marker.setPosition(9);
  for (let s = 1; s <= 5; s++) {
    page.title = `${s}s`;
    page.marker.titleChanged();
    assert.equal(page.title, `⁹ ${s}s`);
  }
});

test('two markers on the same page (content script injected twice) settle without stacking or fighting', () => {
  const page = fakePage('Wiki');
  const second = createTabMarker({
    readTitle: () => page.title,
    writeTitle: (title) => { page.title = title; page.writes.push(title); },
  });
  page.marker.setPosition(4);
  second.setPosition(4);
  page.title = 'Wiki - edited';
  page.marker.titleChanged();
  second.titleChanged();
  page.marker.titleChanged();
  assert.equal(page.title, '⁴ Wiki - edited');
  assert.deepEqual(page.writes, ['⁴ Wiki', '⁴ Wiki - edited']);
});

test('a page that starts with no title and adds one later gets marked', () => {
  const page = fakePage('');
  page.marker.setPosition(1);
  page.title = 'Late title';
  page.marker.titleChanged();
  assert.equal(page.title, '¹ Late title');
});
