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

test('an orphaned copy stops on the next observed title mutation and writes nothing', () => {
  const { page, browser, flushTitleChanges } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);
  flushTitleChanges();
  const writes = page.writes.length;

  browser.becomeOrphan();
  page.setTitle('Docs - edited');
  flushTitleChanges();

  assert.equal(page.title, 'Docs - edited', 'the orphan leaves the page rewrite alone');
  assert.equal(page.writes.length, writes, 'it writes nothing once it is orphaned');
  assert.equal(page.pendingTitleChanges, 0, 'its title observation is disconnected');

  page.setTitle('Docs - edited again');
  flushTitleChanges();
  assert.equal(page.title, 'Docs - edited again');
  assert.equal(page.writes.length, writes, 'it never re-marks or fights the page after stopping');
});

test('an orphaned copy ignores pushed shortcut positions and other message types', () => {
  const { page, browser, flushTitleChanges } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);
  flushTitleChanges();
  const writes = page.writes.length;

  browser.becomeOrphan();
  browser.pushPosition(3);
  browser.pushMessage({ type: 'somethingElse' });
  browser.pushMessage({ type: 'shortcutPosition', position: 4 });

  assert.equal(page.title, '¹ Docs', 'the orphan keeps the title it had');
  assert.equal(page.writes.length, writes, 'no pushed message writes a title');
});

test('an orphan that stops clears its pending padding timer and its title observation', () => {
  const { page, browser, flushTitleChanges, timers } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);
  flushTitleChanges();

  page.navigate({ navigationType: 'push', url: 'https://example.com/next' });
  assert.equal(page.title, 'Docs', 'a new URL holds the tab unmarked while it settles');

  browser.becomeOrphan();
  page.setTitle('Docs - next');
  flushTitleChanges();
  const writes = page.writes.length;

  timers.advance(5000);
  assert.equal(page.writes.length, writes, 'the pending padding timer was cleared');
  assert.equal(page.title, 'Docs - next');

  page.setTitle('Docs - later');
  flushTitleChanges();
  assert.equal(page.title, 'Docs - later');
  assert.equal(page.writes.length, writes, 'title observation is disconnected');
});

test('a shortcut-position send that throws stops the copy, clearing its timers and observation', () => {
  const { page, browser, timers } = loadPage({
    title: 'Docs',
    readyState: 'interactive',
    browser: { sendsFail: true },
  });

  // The full load was held unmarked, then the position request threw because
  // the extension context was gone, so the copy stopped.
  assert.equal(page.title, 'Docs');
  assert.deepEqual(page.writes, [], 'the held load wrote nothing');
  assert.equal(page.pendingTitleChanges, 0, 'title observation is disconnected');

  timers.advance(10000);
  assert.deepEqual(page.writes, [], 'the DOMContentLoaded fallback timer was cleared');
  page.dispatchWindow('load', {});
  assert.deepEqual(page.writes, [], 'the load listener was removed');

  page.setTitle('Docs - edited');
  assert.doesNotThrow(() => page.flushTitleChanges());
  assert.equal(page.title, 'Docs - edited');
  assert.deepEqual(page.writes, [], 'no later title change writes a title');

  browser.pushPosition(2);
  browser.pushMessage({ type: 'somethingElse' });
  assert.deepEqual(page.writes, [], 'a stopped copy ignores pushed messages');
});

test('a new copy takes over from an orphan and marks the loaded tab through the request and reply', () => {
  const { page, browser, reinject, reloadExtension } = loadPage({ title: '¹ Docs' });
  browser.pendingReplies[0].reply(1);
  assert.equal(page.title, '¹ Docs');

  browser.becomeOrphan();
  browser.pushPosition(5);
  assert.equal(page.title, '¹ Docs', 'the orphan ignores a pushed position');

  const fresh = reloadExtension();
  reinject();

  assert.equal(fresh.pendingReplies.length, 1, 'the new copy asks the fresh context for its position');
  assert.equal(fresh.pendingReplies[0].message.type, 'getShortcutPosition');
  assert.equal(page.title, 'Docs', 'the new copy pads the loaded tab and waits for its reply');

  page.setTitle('Docs - edited');
  page.flushTitleChanges();
  assert.equal(page.title, 'Docs - edited', 'the stopped orphan does not re-mark the page');

  fresh.pendingReplies[0].reply(5);
  assert.equal(page.title, '⁵ Docs - edited', 'the reply marks the latest own title');

  fresh.pushPosition(6);
  assert.equal(page.title, '⁶ Docs - edited', 'the new copy follows pushed positions');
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
