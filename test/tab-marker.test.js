'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTabMarker, ownTitleOf } = require('../core.js');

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

function fakeClock() {
  const clock = { time: 0 };
  clock.now = () => clock.time;
  return clock;
}

// A page that undoes the mark straight after every write, as a hostile page
// does. Each fight() is one round: the page strips the mark, the observer
// reports it, and 50 ms pass.
function fightingPage(initialTitle, clock) {
  const page = { title: initialTitle, writes: [], fighting: true };
  page.marker = createTabMarker({
    readTitle: () => page.title,
    writeTitle: (title) => { page.title = title; page.writes.push(title); },
    now: clock.now,
  });
  page.fight = () => {
    if (page.fighting) page.title = ownTitleOf(page.title);
    page.marker.titleChanged();
    clock.time += 50;
  };
  return page;
}

test('a page that strips the mark every time is left with its own title and no more writes', () => {
  const clock = fakeClock();
  const page = fightingPage('Hostile', clock);
  page.marker.setPosition(2);
  for (let i = 0; i < 40; i++) page.fight();
  assert.equal(page.title, 'Hostile');
  const writesSoFar = page.writes.length;
  assert.ok(writesSoFar <= 12, `expected about 11 writes, got ${writesSoFar}`);
  for (let i = 0; i < 40; i++) page.fight();
  assert.equal(page.writes.length, writesSoFar);
  assert.equal(page.title, 'Hostile');
});

test('moving a contested tab gives it one fresh attempt, and it is contested again if the page keeps fighting', () => {
  const clock = fakeClock();
  const page = fightingPage('Hostile', clock);
  page.marker.setPosition(2);
  for (let i = 0; i < 40; i++) page.fight();
  page.marker.setPosition(5);
  assert.equal(page.title, '⁵ Hostile');
  for (let i = 0; i < 40; i++) page.fight();
  assert.equal(page.title, 'Hostile');
  const writesSoFar = page.writes.length;
  for (let i = 0; i < 40; i++) page.fight();
  assert.equal(page.writes.length, writesSoFar);
});

test('a resend of the same shortcut position does not give a contested tab a fresh attempt', () => {
  const clock = fakeClock();
  const page = fightingPage('Hostile', clock);
  page.marker.setPosition(2);
  for (let i = 0; i < 40; i++) page.fight();
  const writesSoFar = page.writes.length;
  page.marker.setPosition(2);
  assert.equal(page.title, 'Hostile');
  assert.equal(page.writes.length, writesSoFar);
});

test('a contested page that stops fighting and is then moved is marked normally again', () => {
  const clock = fakeClock();
  const page = fightingPage('Calm now', clock);
  page.marker.setPosition(2);
  for (let i = 0; i < 40; i++) page.fight();
  page.fighting = false;
  page.marker.setPosition(3);
  for (let i = 0; i < 40; i++) page.fight();
  assert.equal(page.title, '³ Calm now');
});

test('a page that rewrites its title once a second for a minute stays marked', () => {
  const clock = fakeClock();
  const page = fightingPage('0s', clock);
  page.fighting = false;
  page.marker.setPosition(1);
  for (let s = 1; s <= 60; s++) {
    page.title = `${s}s`;
    page.marker.titleChanged();
    clock.time += 1000;
  }
  assert.equal(page.title, '¹ 60s');
});
