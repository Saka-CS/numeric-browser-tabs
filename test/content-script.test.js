'use strict';
// The page seam: the unmodified content script and core, run as classic
// scripts in an isolated context against a fake page and fake browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./page-seam.js');

const ZWSP = '\u200b';

// The 12-write history padding burst for "Docs": the own title alternating
// with the own title plus an invisible zero-width space, starting and ending
// on the own title.
const PADDING_DOCS = [
  `Docs${ZWSP}`, 'Docs', `Docs${ZWSP}`, 'Docs', `Docs${ZWSP}`, 'Docs',
  `Docs${ZWSP}`, 'Docs', `Docs${ZWSP}`, 'Docs', `Docs${ZWSP}`, 'Docs',
];

// The same burst for the longer own title "Docs - Home".
const PADDING_DOCS_HOME = [
  `Docs - Home${ZWSP}`, 'Docs - Home', `Docs - Home${ZWSP}`, 'Docs - Home',
  `Docs - Home${ZWSP}`, 'Docs - Home', `Docs - Home${ZWSP}`, 'Docs - Home',
  `Docs - Home${ZWSP}`, 'Docs - Home', `Docs - Home${ZWSP}`, 'Docs - Home',
];

// The 13-write padding burst starting from a marked "Docs": the own title
// alternating with the own title plus an invisible zero-width space, ending on
// the own title, then the mark restored.
const PADDING_MARKED_DOCS = [
  'Docs', `Docs${ZWSP}`, 'Docs', `Docs${ZWSP}`, 'Docs', `Docs${ZWSP}`,
  'Docs', `Docs${ZWSP}`, 'Docs', `Docs${ZWSP}`, 'Docs', `Docs${ZWSP}`,
  'Docs',
];

test('a re-injected copy taking over a marked tab keeps the mark through immediate padding before its reply', () => {
  const { page, browser, reinject } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);
  assert.equal(page.title, '¹ Docs', 'the first copy marked the loaded tab');
  const writesBeforeReinjection = page.writes.length;

  reinject();

  assert.equal(page.title, '¹ Docs', 'the mark survives the padding burst while the reply is held');
  assert.deepEqual(
    page.writes.slice(writesBeforeReinjection),
    [...PADDING_MARKED_DOCS, '¹ Docs'],
    'one immediate padding burst from the marked title, ending on the mark in the same task',
  );
  assert.equal(browser.pendingReplies.length, 1, 'the new copy asks for its own position');
});

test('a differing position reply from a takeover replaces the displayed mark without stacking marks', () => {
  const { page, browser, reinject } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);
  assert.equal(page.title, '¹ Docs');

  reinject();
  browser.pendingReplies[0].reply(3);

  assert.equal(page.title, '³ Docs');
  assert.equal(page.writes.filter((title) => title === '³ Docs').length, 1);
  assert.ok(page.writes.every((title) => !/^[¹²³⁴⁵⁶⁷⁸⁹] [¹²³⁴⁵⁶⁷⁸⁹]/.test(title)));
});

test('a pushed position still beats a stale held answer after takeover', () => {
  const { page, browser, reinject } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);
  reinject();

  browser.pushPosition(5);
  assert.equal(page.title, '⁵ Docs');
  browser.pendingReplies[0].reply(2);

  assert.equal(page.title, '⁵ Docs', 'the answer from before the push is ignored');
  assert.equal(page.writes.filter((title) => title === '² Docs').length, 0);
});

test('the new copy alone handles later title changes and pushes, with no duplicate writes or fighting', () => {
  const { page, browser, reinject, flushTitleChanges } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);
  reinject();
  const writesAfterTakeover = page.writes.length;

  page.setTitle('Docs - edited');
  flushTitleChanges();
  assert.equal(page.title, '¹ Docs - edited');
  assert.deepEqual(page.writes.slice(writesAfterTakeover), ['¹ Docs - edited']);

  const writesBeforePush = page.writes.length;
  browser.pushPosition(4);
  assert.equal(page.title, '⁴ Docs - edited');
  assert.deepEqual(page.writes.slice(writesBeforePush), ['⁴ Docs - edited']);

  flushTitleChanges();
  assert.equal(page.writes.length, writesBeforePush + 1, 'the stopped copy writes nothing more');
});

test('a back/forward-cache restore keeps the live known mark through immediate padding, then takes a moved tab position from the refresh reply', () => {
  const { page, browser, settle } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);
  settle();
  assert.equal(page.title, '¹ Docs', 'the live copy has its known mark');
  const writesBeforeRestore = page.writes.length;

  page.restoreFromCache();

  assert.equal(page.title, '¹ Docs', 'the known mark stays in the same task before the refresh reply');
  assert.deepEqual(
    page.writes.slice(writesBeforeRestore),
    [...PADDING_MARKED_DOCS, '¹ Docs'],
    'the live tab pads immediately from its marked title',
  );
  assert.equal(browser.pendingReplies.length, 1, 'the restore asks for a refreshed position');

  browser.releaseNext(3);

  assert.equal(page.title, '³ Docs', "the reply moves the mark to the tab's new position");
});

test('a back/forward-cache restore refresh answer is ignored when a newer position was pushed first', () => {
  const { page, browser } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);

  page.restoreFromCache();
  browser.pushPosition(5);
  assert.equal(page.title, '⁵ Docs');
  browser.pendingReplies[0].reply(2);

  assert.equal(page.title, '⁵ Docs', 'the refresh answer from before the push is ignored');
  assert.equal(page.writes.filter((title) => title === '² Docs').length, 0);
});

test('first injection into a loaded tab with a session-restored marked title keeps its mark through padding, then takes the authoritative position', () => {
  const { page, browser } = loadPage({ title: '² Docs' });

  assert.equal(page.title, '² Docs', 'the restored mark survives immediate padding while the reply is held');
  assert.deepEqual(
    page.writes,
    [...PADDING_MARKED_DOCS, '² Docs'],
    'padding starts from the restored marked title and ends on it in the same task',
  );
  assert.equal(browser.pendingReplies.length, 1, 'the script asks for the authoritative position');

  browser.releaseNext(4);

  assert.equal(page.title, '⁴ Docs', 'the authoritative reply replaces the displayed mark');
  assert.deepEqual(page.writes.slice(-1), ['⁴ Docs']);
});

test('a loaded page with an unmarked title pads at once and stays unmarked until its position reply', () => {
  const { page, browser } = loadPage({ title: 'Docs' });

  assert.equal(page.title, 'Docs', 'the tab stays on its own title while the reply is held');
  assert.deepEqual(page.writes, PADDING_DOCS, 'history is padded before the position is known');
  assert.equal(browser.pendingReplies.length, 1, 'the script asked for its shortcut position');

  browser.releaseNext(1);

  assert.equal(page.title, '¹ Docs');
  assert.deepEqual(
    page.writes,
    [...PADDING_DOCS, '¹ Docs'],
    'the padding ends on the own title, then the mark follows',
  );
});

test('a full load with its position known before load is held unmarked through loading and title changes, then padded and marked on load', () => {
  const { page, browser, flushTitleChanges } = loadPage({ title: 'Docs', readyState: 'loading' });
  browser.releaseNext(1);
  assert.equal(page.title, 'Docs', 'the position is known but the tab is still loading');

  page.setTitle('Docs - Home');
  flushTitleChanges();
  assert.equal(page.title, 'Docs - Home', 'the page changes its own title while the load is held');
  page.domContentLoaded();
  assert.equal(page.title, 'Docs - Home', 'the tab stays unmarked through DOMContentLoaded');
  assert.deepEqual(page.writes, [], 'nothing was written before load');

  page.load();

  assert.equal(page.title, '¹ Docs - Home');
  assert.deepEqual(page.writes, [...PADDING_DOCS_HOME, '¹ Docs - Home']);
});

test('a full load whose load event beats the first position reply is padded on load and marked only after the reply', () => {
  const { page, browser } = loadPage({ title: 'Docs', readyState: 'loading' });
  page.domContentLoaded();
  page.load();

  assert.equal(page.title, 'Docs', 'padding on load leaves the tab on its own unmarked title while the reply is held');
  assert.deepEqual(page.writes, PADDING_DOCS);

  browser.releaseNext(1);

  assert.equal(page.title, '¹ Docs');
  assert.deepEqual(page.writes, [...PADDING_DOCS, '¹ Docs']);
});

test('title mutations are queued until flushed, and flushing lets the observer re-mark a page rewrite', () => {
  const { page, browser, flushTitleChanges } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);

  // Deliver the notices queued by the padding and mark writes: our own writes
  // are seen, but nothing more is written in response.
  flushTitleChanges();
  const writesBeforeRewrite = page.writes.length;
  assert.equal(page.pendingTitleChanges, 0);

  page.setTitle('Docs - edited');
  assert.equal(page.title, 'Docs - edited', 'a title write is not observed synchronously');
  assert.equal(page.pendingTitleChanges, 1, 'its notice waits for the test to flush it');

  flushTitleChanges();
  assert.equal(page.title, '¹ Docs - edited');
  assert.deepEqual(page.writes.slice(writesBeforeRewrite), ['¹ Docs - edited']);

  const writesAfterRemark = page.writes.length;
  flushTitleChanges();
  assert.equal(page.writes.length, writesAfterRemark, 'the mark write is observed without another write');
});

test('settling flushes queued title notices until the page rewrite is marked', () => {
  const { page, browser, settle } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);
  settle();
  page.setTitle('Docs - edited');
  settle();
  assert.equal(page.title, '¹ Docs - edited');
});

test('running the content script again in the same context takes over and stops the previous copy', () => {
  const { page, browser, reinject } = loadPage({ title: 'Docs' });
  const firstCopy = browser.pendingReplies[0];

  reinject();

  assert.equal(browser.pendingReplies.length, 2, 'the new copy asks for its own position');
  assert.deepEqual(page.writes, [...PADDING_DOCS, ...PADDING_DOCS], 'the new copy pads again');

  firstCopy.reply(3);
  assert.equal(page.title, 'Docs', 'the stopped copy ignores its held reply');

  browser.pendingReplies[1].reply(1);
  assert.equal(page.title, '¹ Docs');

  browser.pushPosition(2);
  assert.equal(page.title, '² Docs');
  assert.equal(
    page.writes.filter((title) => title === '² Docs').length,
    1,
    'only the new copy handles pushed positions',
  );
});
