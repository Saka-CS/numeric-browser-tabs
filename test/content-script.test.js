'use strict';
// The page seam: the unmodified content script and core, run as classic
// scripts in an isolated context against a fake page and fake browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./page-seam.js');

const ZWSP = '\u200b';

// The 12-write history padding burst for an own title: alternating it with
// the own title plus an invisible zero-width space, starting and ending
// unmarked.
const paddingFor = (own) => [
  `${own}${ZWSP}`, own, `${own}${ZWSP}`, own, `${own}${ZWSP}`, own,
  `${own}${ZWSP}`, own, `${own}${ZWSP}`, own, `${own}${ZWSP}`, own,
];

// Padding starting from a marked title: the mark comes off in the first write,
// then the same 12-write burst for the own title.
const markedPaddingFor = (own) => [own, ...paddingFor(own)];

// Marks the loaded tab and settles the writes that causes, returning the write
// count so a test can assert only what happens next.
function markLoadedTab(page, browser) {
  browser.releaseNext(1);
  page.flushTitleChanges();
  return page.writes.length;
}

test('a re-injected copy taking over a marked tab keeps the mark through immediate padding before its reply', () => {
  const { page, browser, reinject } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);
  assert.equal(page.title, '¹ Docs', 'the first copy marked the loaded tab');
  const writesBeforeReinjection = page.writes.length;

  reinject();

  assert.equal(page.title, '¹ Docs', 'the mark survives the padding burst while the reply is held');
  assert.deepEqual(
    page.writes.slice(writesBeforeReinjection),
    [...markedPaddingFor('Docs'), '¹ Docs'],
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
    [...markedPaddingFor('Docs'), '¹ Docs'],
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
    [...markedPaddingFor('Docs'), '² Docs'],
    'padding starts from the restored marked title and ends on it in the same task',
  );
  assert.equal(browser.pendingReplies.length, 1, 'the script asks for the authoritative position');

  browser.releaseNext(4);

  assert.equal(page.title, '⁴ Docs', 'the authoritative reply replaces the displayed mark');
  assert.deepEqual(page.writes.slice(-1), ['⁴ Docs']);
});

test('a session-restored marked title becomes unmarked when its authoritative position reply is null', () => {
  const { page, browser } = loadPage({ title: '² Docs' });
  assert.equal(page.title, '² Docs', 'the seeded mark is still displayed while the reply is held');
  const writesBeforeReply = page.writes.length;

  browser.releaseNext(null);

  assert.equal(page.title, 'Docs', 'a null authoritative position removes the seeded mark');
  assert.deepEqual(
    page.writes.slice(writesBeforeReply),
    ['Docs'],
    'the mark comes off in one write, with no stacked or leftover mark',
  );
});

test('a re-injected marked title becomes unmarked when the new copy gets a null position reply', () => {
  const { page, browser, reinject } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);
  reinject();
  assert.equal(page.title, '¹ Docs', 'the takeover keeps the displayed mark while its reply is held');
  const writesBeforeReply = page.writes.length;

  browser.releaseNext(null);

  assert.equal(page.title, 'Docs', 'a null authoritative position removes the seeded mark');
  assert.deepEqual(
    page.writes.slice(writesBeforeReply),
    ['Docs'],
    'the mark comes off in one write, with no stacked or leftover mark',
  );
});

test('a loaded page with an unmarked title pads at once and stays unmarked until its position reply', () => {
  const { page, browser } = loadPage({ title: 'Docs' });

  assert.equal(page.title, 'Docs', 'the tab stays on its own title while the reply is held');
  assert.deepEqual(page.writes, paddingFor('Docs'), 'history is padded before the position is known');
  assert.equal(browser.pendingReplies.length, 1, 'the script asked for its shortcut position');

  browser.releaseNext(1);

  assert.equal(page.title, '¹ Docs');
  assert.deepEqual(
    page.writes,
    [...paddingFor('Docs'), '¹ Docs'],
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
  assert.deepEqual(page.writes, [...paddingFor('Docs - Home'), '¹ Docs - Home']);
});

test('a full load whose load event beats the first position reply is padded on load and marked only after the reply', () => {
  const { page, browser } = loadPage({ title: 'Docs', readyState: 'loading' });
  page.domContentLoaded();
  page.load();

  assert.equal(page.title, 'Docs', 'padding on load leaves the tab on its own unmarked title while the reply is held');
  assert.deepEqual(page.writes, paddingFor('Docs'));

  browser.releaseNext(1);

  assert.equal(page.title, '¹ Docs');
  assert.deepEqual(page.writes, [...paddingFor('Docs'), '¹ Docs']);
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
  assert.equal(page.title, '¹ Docs', 'the new copy keeps the displayed mark through padding');

  page.setTitle('Docs - edited');
  page.flushTitleChanges();
  assert.equal(page.title, '¹ Docs - edited', 'the new copy re-marks the page rewrite');
  assert.equal(
    page.writes.filter((title) => title === '¹ Docs - edited').length,
    1,
    'the stopped orphan does not re-mark the page too',
  );

  fresh.pendingReplies[0].reply(5);
  assert.equal(page.title, '⁵ Docs - edited', 'the reply corrects the mark on the latest own title');

  fresh.pushPosition(6);
  assert.equal(page.title, '⁶ Docs - edited', 'the new copy follows pushed positions');
});

test('running the content script again in the same context takes over and stops the previous copy', () => {
  const { page, browser, reinject } = loadPage({ title: 'Docs' });
  const firstCopy = browser.pendingReplies[0];

  reinject();

  assert.equal(browser.pendingReplies.length, 2, 'the new copy asks for its own position');
  assert.deepEqual(page.writes, [...paddingFor('Docs'), ...paddingFor('Docs')], 'the new copy pads again');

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

// History padding rules, driven through the real content script against the
// fake page and browser.

test('a title that never settles after a same-document navigation is padded after 2 s', () => {
  const { page, browser, timers, flushTitleChanges } = loadPage({ title: '0' });
  const writes = markLoadedTab(page, browser);
  assert.equal(page.title, '¹ 0');

  page.navigate({ navigationType: 'push', url: 'https://example.com/ticker', userActivated: false });
  assert.equal(page.title, '0', 'the new URL holds the tab unmarked');
  flushTitleChanges();

  for (let i = 1; i <= 19; i++) {
    timers.advance(100);
    page.setTitle(String(i));
    flushTitleChanges();
  }

  timers.advance(99);
  assert.equal(page.title, '19', 'the title is still held before the 2 s maximum');
  assert.equal(page.writes.length, writes + 1, 'only the unmark write happened before padding');

  timers.advance(1);
  assert.equal(page.title, '¹ 19');
  assert.deepEqual(page.writes.slice(writes), ['0', ...paddingFor('19'), '¹ 19']);
});

test('repeated replaceState calls never take the mark off and pad at most once per 2 s', () => {
  const { page, browser, timers, flushTitleChanges } = loadPage({ title: 'Map' });
  const writes = markLoadedTab(page, browser);

  for (let i = 0; i < 40; i++) {
    page.navigate({ navigationType: 'replace', url: 'https://example.com/', userActivated: false });
    timers.advance(100);
    assert.equal(page.title, '¹ Map');
    flushTitleChanges();
  }

  const bursts = page.writes.slice(writes).filter((title) => title === '¹ Map').length;
  assert.equal(bursts, 2);
});

test('a state-only update (updateCurrentEntry) is not a navigation and is never padded', () => {
  const { page, browser, timers } = loadPage({ title: 'Map' });
  const writes = markLoadedTab(page, browser);

  page.updateCurrentEntry();
  timers.advance(5000);

  assert.equal(page.title, '¹ Map');
  assert.equal(page.writes.length, writes);
});

test('a same-URL navigation without a user gesture keeps the mark and pads once the title has been quiet for 500 ms', () => {
  const { page, browser, timers } = loadPage({ title: 'Feed' });
  const writes = markLoadedTab(page, browser);
  assert.equal(page.title, '¹ Feed');

  page.navigate({ navigationType: 'replace', url: 'https://example.com/', userActivated: false });
  timers.advance(499);
  assert.equal(page.title, '¹ Feed');
  assert.equal(page.writes.length, writes);

  timers.advance(1);
  assert.equal(page.title, '¹ Feed');
  assert.deepEqual(page.writes.slice(writes), [...markedPaddingFor('Feed'), '¹ Feed']);
});

test('a page retitling itself after a same-document navigation is held unmarked until padded with the new title', () => {
  const { page, browser, timers, flushTitleChanges } = loadPage({ title: 'Feed' });
  const writes = markLoadedTab(page, browser);

  page.navigate({ navigationType: 'push', url: 'https://example.com/', userActivated: false });
  page.setTitle('Post');
  flushTitleChanges();
  assert.equal(page.title, 'Post', 'the page changed its own title, so the tab is held unmarked');

  timers.advance(300);
  page.setTitle('Post - Comments');
  flushTitleChanges();
  timers.advance(499);
  assert.equal(page.title, 'Post - Comments', 'the quiet period restarted for the new title');

  timers.advance(1);
  assert.equal(page.title, '¹ Post - Comments');
  assert.deepEqual(page.writes.slice(writes), [...paddingFor('Post - Comments'), '¹ Post - Comments']);
});

test('a same-document navigation to a new URL (a hash link) is unmarked at once and marked again once padded', () => {
  const { page, browser, timers } = loadPage({ title: 'Guide' });
  const writes = markLoadedTab(page, browser);

  page.navigate({ navigationType: 'push', url: 'https://example.com/guide#install', userActivated: false });
  assert.equal(page.title, 'Guide', 'the URL changed, so the tab is unmarked at once');

  timers.advance(499);
  assert.equal(page.title, 'Guide');

  timers.advance(1);
  assert.equal(page.title, '¹ Guide');
  assert.deepEqual(page.writes.slice(writes), ['Guide', ...paddingFor('Guide'), '¹ Guide']);
});

test('a same-URL navigation made with a user gesture is unmarked at once too', () => {
  const { page, browser } = loadPage({ title: 'Map' });
  const writes = markLoadedTab(page, browser);

  page.navigate({ navigationType: 'replace', url: 'https://example.com/', userActivated: true });

  assert.equal(page.title, 'Map', 'the user gesture commits the title to history, so the mark is removed');
  assert.deepEqual(page.writes.slice(writes), ['Map']);
});

test('a new-URL navigation while a same-URL one is settling unmarks the tab', () => {
  const { page, browser, timers } = loadPage({ title: 'Map' });
  const writes = markLoadedTab(page, browser);

  page.navigate({ navigationType: 'replace', url: 'https://example.com/', userActivated: false });
  timers.advance(200);
  assert.equal(page.title, '¹ Map');

  page.navigate({ navigationType: 'push', url: 'https://example.com/map#pins', userActivated: false });
  assert.equal(page.title, 'Map');

  timers.advance(500);
  assert.equal(page.title, '¹ Map');
  assert.deepEqual(page.writes.slice(writes), ['Map', ...paddingFor('Map'), '¹ Map']);
});

test('a late pushState cancels pending padding and pads the new own title before marking', () => {
  const { page, browser, timers, flushTitleChanges } = loadPage({ title: 'Home' });
  const writes = markLoadedTab(page, browser);

  page.navigate({ navigationType: 'push', url: 'https://example.com/home', userActivated: false });
  assert.equal(page.title, 'Home');
  flushTitleChanges();
  for (let elapsed = 0; elapsed < 1600; elapsed += 400) {
    timers.advance(400);
    page.navigate({ navigationType: 'replace', url: 'https://example.com/home', userActivated: false });
    flushTitleChanges();
  }
  timers.advance(200); // t=1800, the first window's deadline was t=2000
  assert.equal(page.title, 'Home');
  assert.deepEqual(page.writes.slice(writes), ['Home']);
  assert.equal(browser.pendingReplies.length, 0);

  page.navigate({ navigationType: 'push', url: 'https://example.com/new', userActivated: false });
  assert.equal(page.title, 'Home');
  flushTitleChanges();
  timers.advance(200); // t=2000, past the old deadline
  assert.equal(page.title, 'Home', 'the old deadline does not pad the previous own title');
  assert.deepEqual(page.writes.slice(writes), ['Home'], 'no padding for the previous URL');

  timers.advance(50); // t=2050
  page.setTitle('New');
  flushTitleChanges();
  assert.equal(page.title, 'New');
  assert.deepEqual(page.writes.slice(writes), ['Home']);

  timers.advance(499); // t=2549
  assert.equal(page.title, 'New');
  assert.deepEqual(page.writes.slice(writes), ['Home'], 'the new own title is not marked before padding');

  timers.advance(1); // t=2550
  assert.equal(page.title, '¹ New');
  assert.deepEqual(page.writes.slice(writes), ['Home', ...paddingFor('New'), '¹ New']);
});

test('a late same-URL user-gesture navigation cancels pending padding and gets a fresh quiet period', () => {
  const { page, browser, timers, flushTitleChanges } = loadPage({ title: 'Home' });
  const writes = markLoadedTab(page, browser);

  page.navigate({ navigationType: 'push', url: 'https://example.com/home', userActivated: false });
  flushTitleChanges();
  for (let elapsed = 0; elapsed < 1600; elapsed += 400) {
    timers.advance(400);
    page.navigate({ navigationType: 'replace', url: 'https://example.com/home', userActivated: false });
    flushTitleChanges();
  }
  timers.advance(200); // t=1800
  assert.deepEqual(page.writes.slice(writes), ['Home']);
  assert.equal(browser.pendingReplies.length, 0);

  page.navigate({ navigationType: 'replace', url: 'https://example.com/home', userActivated: true });
  assert.equal(page.title, 'Home');
  flushTitleChanges();
  assert.deepEqual(page.writes.slice(writes), ['Home']);

  timers.advance(300); // t=2100, past the old deadline
  assert.equal(page.title, 'Home', 'the old deadline does not pad the previous own title');
  assert.deepEqual(page.writes.slice(writes), ['Home']);

  timers.advance(199); // t=2299
  assert.equal(page.title, 'Home');
  timers.advance(1); // t=2300
  assert.equal(page.title, '¹ Home');
  assert.deepEqual(page.writes.slice(writes), ['Home', ...paddingFor('Home'), '¹ Home']);
});

test('repeated plain replaceState calls keep the mark and start a fresh window after padding completes', () => {
  const { page, browser, timers, flushTitleChanges } = loadPage({ title: 'Map' });
  const writes = markLoadedTab(page, browser);

  for (let i = 0; i < 19; i++) {
    page.navigate({ navigationType: 'replace', url: 'https://example.com/', userActivated: false });
    assert.equal(page.title, '¹ Map', 'the mark stays while nothing needs writing');
    timers.advance(100);
    assert.equal(page.title, '¹ Map');
    flushTitleChanges();
  }
  assert.deepEqual(page.writes.slice(writes), [], 'no writes before padding is due');
  assert.equal(browser.pendingReplies.length, 0);

  page.navigate({ navigationType: 'replace', url: 'https://example.com/', userActivated: false });
  timers.advance(100); // t=2000, the first 2 s window ends
  assert.equal(page.title, '¹ Map');
  assert.deepEqual(
    page.writes.slice(writes),
    [...markedPaddingFor('Map'), '¹ Map'],
    'one padding burst ends the window',
  );
  flushTitleChanges();

  page.navigate({ navigationType: 'replace', url: 'https://example.com/', userActivated: false });
  timers.advance(499);
  assert.equal(page.title, '¹ Map');
  assert.deepEqual(
    page.writes.slice(writes),
    [...markedPaddingFor('Map'), '¹ Map'],
    'no burst before the fresh window has been quiet for 500 ms',
  );
  timers.advance(1);
  assert.equal(page.title, '¹ Map');
  assert.deepEqual(
    page.writes.slice(writes),
    [...markedPaddingFor('Map'), '¹ Map', ...markedPaddingFor('Map'), '¹ Map'],
    'the next padding burst starts a fresh window',
  );
});

// The pre-padding invariant at the page seam: a plain replaceState keeps the
// displayed mark, but a new position or a page rewrite before the padding
// never produces a marked write.

test('a new shortcut position after a plain replaceState is unmarked at once and marked only after padding', () => {
  const { page, browser, timers, flushTitleChanges } = loadPage({ title: 'Feed' });
  const writes = markLoadedTab(page, browser);
  assert.equal(page.title, '¹ Feed');

  page.navigate({ navigationType: 'replace', url: 'https://example.com/', userActivated: false });
  timers.advance(200);
  assert.equal(page.title, '¹ Feed', 'the plain replaceState keeps the mark while nothing needs writing');

  browser.pushPosition(3);
  assert.equal(page.title, 'Feed', 'the new position takes the mark off at once');
  assert.deepEqual(page.writes.slice(writes), ['Feed'], 'no marked title is written before padding');

  timers.advance(299);
  assert.equal(page.title, 'Feed');
  assert.deepEqual(page.writes.slice(writes), ['Feed']);
  flushTitleChanges();

  timers.advance(1);
  assert.equal(page.title, '³ Feed', 'the latest position is marked once padding is done');
  assert.deepEqual(page.writes.slice(writes), ['Feed', ...paddingFor('Feed'), '³ Feed']);
});

test('a page that strips the mark after a plain replaceState is not re-marked before padding', () => {
  const { page, browser, timers, settle } = loadPage({ title: 'Feed' });
  const writes = markLoadedTab(page, browser);

  page.navigate({ navigationType: 'replace', url: 'https://example.com/', userActivated: false });
  page.setTitle('Feed');
  settle();
  assert.equal(page.title, 'Feed', "the page's own unmarked title is left alone");
  assert.deepEqual(page.writes.slice(writes), [], 'no marked title is written before padding');

  timers.advance(500);
  assert.equal(page.title, '¹ Feed');
  assert.deepEqual(page.writes.slice(writes), [...paddingFor('Feed'), '¹ Feed']);
});

test('a page that appends to its marked title after a plain replaceState is unmarked before padding', () => {
  const { page, browser, timers, settle } = loadPage({ title: 'Feed' });
  const writes = markLoadedTab(page, browser);

  page.navigate({ navigationType: 'replace', url: 'https://example.com/', userActivated: false });
  page.setTitle('¹ Feed •');
  settle();
  assert.equal(page.title, 'Feed •', 'the mark comes off before padding');
  assert.deepEqual(page.writes.slice(writes), ['Feed •']);

  timers.advance(500);
  assert.equal(page.title, '¹ Feed •');
  assert.deepEqual(page.writes.slice(writes), ['Feed •', ...paddingFor('Feed •'), '¹ Feed •']);
});

test('a null position after a plain replaceState leaves the tab unmarked after padding', () => {
  const { page, browser, timers, flushTitleChanges } = loadPage({ title: 'Feed' });
  const writes = markLoadedTab(page, browser);

  page.navigate({ navigationType: 'replace', url: 'https://example.com/', userActivated: false });
  timers.advance(200);
  browser.pushPosition(null);
  assert.equal(page.title, 'Feed', 'the mark comes off at once');
  assert.deepEqual(page.writes.slice(writes), ['Feed']);

  flushTitleChanges();
  timers.advance(300);
  assert.equal(page.title, 'Feed', 'the tab stays unmarked after padding');
  assert.deepEqual(page.writes.slice(writes), ['Feed', ...paddingFor('Feed')]);
});

test('a same-document navigation during a full load leaves the tab held until the load pads it', () => {
  const { page, browser, timers, flushTitleChanges } = loadPage({ title: '', readyState: 'loading' });
  browser.releaseNext(1);
  page.setTitle('App');
  flushTitleChanges();

  page.navigate({ navigationType: 'push', url: 'https://example.com/app', userActivated: false });
  timers.advance(3000);
  assert.equal(page.title, 'App');
  assert.deepEqual(page.writes, []);

  page.load();
  assert.equal(page.title, '¹ App');
  assert.deepEqual(page.writes, [...paddingFor('App'), '¹ App']);
});

test('a full load whose load event never comes is padded 10 s after DOMContentLoaded', () => {
  const { page, browser, timers } = loadPage({ title: 'Slow', readyState: 'loading' });
  browser.releaseNext(1);
  page.domContentLoaded();
  timers.advance(9999);
  assert.equal(page.title, 'Slow', 'the hold and its position stay unmarked while waiting');
  assert.deepEqual(page.writes, []);

  timers.advance(1);
  assert.equal(page.title, '¹ Slow');
  assert.deepEqual(page.writes, [...paddingFor('Slow'), '¹ Slow']);
  const writes = page.writes.length;
  page.load();
  assert.equal(page.writes.length, writes, 'load after the fallback pads nothing more');
});

test('a page with no title at load stays held, then is padded once its title arrives and settles', () => {
  const { page, browser, timers, flushTitleChanges } = loadPage({ title: '', readyState: 'loading' });
  browser.releaseNext(1);
  page.load();
  assert.deepEqual(page.writes, [], 'nothing is written for a page with no title');

  page.setTitle('Late');
  flushTitleChanges();
  assert.equal(page.title, 'Late');
  timers.advance(499);
  assert.equal(page.title, 'Late');

  timers.advance(1);
  assert.equal(page.title, '¹ Late');
  assert.deepEqual(page.writes, [...paddingFor('Late'), '¹ Late']);
});

test('a page that clears its title after padding and sets a new one is marked without padding again', () => {
  const { page, browser, flushTitleChanges } = loadPage({ title: 'A', readyState: 'loading' });
  browser.releaseNext(1);
  page.load();
  assert.equal(page.title, '¹ A');
  flushTitleChanges();
  const writes = page.writes.length;

  page.setTitle('');
  flushTitleChanges();
  page.setTitle('B');
  flushTitleChanges();

  assert.equal(page.title, '¹ B');
  assert.deepEqual(page.writes.slice(writes), ['¹ B']);
});

test('a stopped copy pads nothing more when its old navigation timer falls due', () => {
  const { page, browser, timers, reinject } = loadPage({ title: 'Feed' });
  const writesBeforeNavigation = markLoadedTab(page, browser);

  page.navigate({ navigationType: 'replace', url: 'https://example.com/', userActivated: false });
  reinject();
  assert.equal(page.title, '¹ Feed');
  const writesAfterReinjection = page.writes.length;
  assert.deepEqual(
    page.writes.slice(writesBeforeNavigation),
    [...markedPaddingFor('Feed'), '¹ Feed'],
    'only the new copy pads, immediately, keeping the displayed mark',
  );

  timers.advance(5000);
  assert.equal(page.writes.length, writesAfterReinjection, 'the stopped copy pads nothing more');
});
