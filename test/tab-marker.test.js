'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeClock, fakePage } = require('./fakes.js');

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
  const second = page.addMarker();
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

test('a page that strips the mark every time is left with its own title and no more writes', () => {
  const clock = fakeClock();
  const page = fakePage('Fights back', { clock });
  page.marker.setPosition(2);
  for (let i = 0; i < 40; i++) page.fight();
  assert.equal(page.title, 'Fights back');
  const writesSoFar = page.writes.length;
  assert.ok(writesSoFar <= 12, `expected about 11 writes, got ${writesSoFar}`);
  for (let i = 0; i < 40; i++) page.fight();
  assert.equal(page.writes.length, writesSoFar);
  assert.equal(page.title, 'Fights back');
});

test('moving a contested tab gives it one fresh attempt, and it is contested again if the page keeps fighting', () => {
  const clock = fakeClock();
  const page = fakePage('Fights back', { clock });
  page.marker.setPosition(2);
  for (let i = 0; i < 40; i++) page.fight();
  page.marker.setPosition(5);
  assert.equal(page.title, '⁵ Fights back');
  for (let i = 0; i < 40; i++) page.fight();
  assert.equal(page.title, 'Fights back');
  const writesSoFar = page.writes.length;
  for (let i = 0; i < 40; i++) page.fight();
  assert.equal(page.writes.length, writesSoFar);
});

test('a resend of the same shortcut position does not give a contested tab a fresh attempt', () => {
  const clock = fakeClock();
  const page = fakePage('Fights back', { clock });
  page.marker.setPosition(2);
  for (let i = 0; i < 40; i++) page.fight();
  const writesSoFar = page.writes.length;
  page.marker.setPosition(2);
  assert.equal(page.title, 'Fights back');
  assert.equal(page.writes.length, writesSoFar);
});

test('a contested page that stops fighting and is then moved is marked normally again', () => {
  const clock = fakeClock();
  const page = fakePage('Calm now', { clock });
  page.marker.setPosition(2);
  for (let i = 0; i < 40; i++) page.fight();
  page.fighting = false;
  page.marker.setPosition(3);
  for (let i = 0; i < 40; i++) page.fight();
  assert.equal(page.title, '³ Calm now');
});

test('a page that rewrites its title once a second for a minute stays marked', () => {
  const clock = fakeClock();
  const page = fakePage('0s', { clock });
  page.fighting = false;
  page.marker.setPosition(1);
  for (let s = 1; s <= 60; s++) {
    page.title = `${s}s`;
    page.marker.titleChanged();
    clock.time += 1000;
  }
  assert.equal(page.title, '¹ 60s');
});

// Asking for the shortcut position (on start, and again on a back/forward-cache
// restore) races with pushes: the answer may have been worked out before a
// move whose push has already arrived.

test('an answer to a request is applied when no push arrived since the request', () => {
  const page = fakePage('Docs');
  const answer = page.marker.requestPosition();
  answer(3);
  assert.equal(page.title, '³ Docs');
});

test('an answer that arrives after a newer push is ignored', () => {
  const page = fakePage('Docs');
  const answer = page.marker.requestPosition();
  page.marker.setPosition(5);
  answer(2);
  assert.equal(page.title, '⁵ Docs');
});

test('a page restored from the back/forward cache after its tab moved takes the new position', () => {
  const page = fakePage('Docs');
  page.marker.setPosition(2);
  const answer = page.marker.requestPosition();
  answer(6);
  assert.equal(page.title, '⁶ Docs');
});

test('an answer to an older request is ignored once a newer request was answered', () => {
  const page = fakePage('Docs');
  const older = page.marker.requestPosition();
  const newer = page.marker.requestPosition();
  newer(4);
  older(1);
  assert.equal(page.title, '⁴ Docs');
});

test('a page with no title yet is left alone, then marked once its own title arrives', () => {
  // Writing a mark before the page has a <title> makes the browser create a
  // stray <title> that shadows the page's real one (amazon.sa showed "² ²").
  const page = fakePage('');
  page.marker.setPosition(2);
  page.marker.titleChanged();
  assert.deepEqual(page.writes, []);
  page.title = 'Real Title';
  page.marker.titleChanged();
  assert.equal(page.title, '² Real Title');
});

test('a held tab is not marked until it is released', () => {
  const page = fakePage('Docs');
  page.marker.hold();
  page.marker.setPosition(2);
  assert.equal(page.title, 'Docs');
  page.marker.release();
  assert.equal(page.title, '² Docs');
});

test('holding a marked tab puts it back on its own title', () => {
  const page = fakePage('Docs');
  page.marker.setPosition(2);
  page.marker.hold();
  assert.equal(page.title, 'Docs');
});

test('title changes while held do not make the tab contested, and release marks the latest title', () => {
  const page = fakePage('0');
  page.marker.setPosition(4);
  page.marker.hold();
  for (let i = 1; i <= 20; i++) {
    page.title = String(i);
    page.marker.titleChanged();
  }
  page.marker.release();
  assert.equal(page.title, '⁴ 20');
});
