'use strict';
// The page seam: the unmodified content script and core, run as classic
// scripts in an isolated context against a fake page and fake browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./page-seam.js');
const {
  signed,
  marked,
  paddingFor,
  markedPaddingFor,
  plainReplaceStateQuietPeriod,
  repeatedReplaceStatePadsAtMostOncePerWindow,
  repeatedPlainReplaceStateFreshWindow,
  pageRetitlesWhileSettling,
  titleNeverSettlesPadsAtMaximum,
  lateTitleCommittingNavigation,
  lateUserGestureNavigation,
  lateNavigationFreshMaximum,
  newMarkDuringPlainReplaceState,
  newPositionDuringPlainReplaceState,
  pageStripsMarkDuringPlainReplaceState,
  pageAppendsToMarkedTitleDuringPlainReplaceState,
  nullPositionDuringPlainReplaceState,
} = require('./title-helpers.js');

// Marks the loaded tab and settles the writes that causes, returning the write
// count so a test can assert only what happens next.
function markLoadedTab(page, browser) {
  browser.releaseNext(1);
  page.flushTitleChanges();
  return page.writes.length;
}

// Drives a shared title scenario through the real content script, fake page
// and fake browser. The scenario starts from a loaded tab marked at position 1.
function pageSeam({ page, browser, timers, clock, settle }) {
  let navigationCount = 0;
  return {
    title: () => page.title,
    writes: () => page.writes,
    time: () => clock.now(),
    setPosition(position, mark) {
      browser.pushPosition(position, mark);
      settle();
    },
    navigate(navigationType, { urlChanged = true, userActivated = false } = {}) {
      const url = urlChanged
        ? `https://example.com/navigation-${++navigationCount}`
        : page.navigation.currentEntry.url;
      page.navigate({ navigationType, url, userActivated });
      settle();
    },
    rewriteTitle(title) {
      page.setTitle(title);
      settle();
    },
    advance: (ms) => timers.advance(ms),
  };
}

function loadedPage(title) {
  const loaded = loadPage({ title });
  markLoadedTab(loaded.page, loaded.browser);
  return { ...loaded, seam: pageSeam(loaded) };
}

test('a re-injected copy taking over a marked tab keeps the mark through immediate padding before its reply', () => {
  const { page, browser, reinject } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);
  assert.equal(page.title, marked(1, 'Docs'), 'the first copy marked the loaded tab');
  const writesBeforeReinjection = page.writes.length;

  reinject();

  assert.equal(page.title, marked(1, 'Docs'), 'the mark survives the padding burst while the reply is held');
  assert.deepEqual(
    page.writes.slice(writesBeforeReinjection),
    [...markedPaddingFor('Docs'), marked(1, 'Docs')],
    'one immediate padding burst from the marked title, ending on the mark in the same task',
  );
  assert.equal(browser.pendingReplies.length, 1, 'the new copy asks for its own position');
});

test('a differing position reply from a takeover replaces the displayed mark without stacking marks', () => {
  const { page, browser, reinject } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);
  assert.equal(page.title, marked(1, 'Docs'));

  reinject();
  browser.pendingReplies[0].reply(3);

  assert.equal(page.title, marked(3, 'Docs'));
  assert.equal(page.writes.filter((title) => title === marked(3, 'Docs')).length, 1);
  assert.ok(page.writes.every((title) => title.split('\u2063').length <= 3));
});

test('a pushed position still beats a stale held answer after takeover', () => {
  const { page, browser, reinject } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);
  reinject();

  browser.pushPosition(5);
  assert.equal(page.title, marked(5, 'Docs'));
  browser.pendingReplies[0].reply(2);

  assert.equal(page.title, marked(5, 'Docs'), 'the answer from before the push is ignored');
  assert.equal(page.writes.filter((title) => title === marked(2, 'Docs')).length, 0);
});

test('the new copy alone handles later title changes and pushes, with no duplicate writes or fighting', () => {
  const { page, browser, reinject, flushTitleChanges } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);
  reinject();
  const writesAfterTakeover = page.writes.length;

  page.setTitle('Docs - edited');
  flushTitleChanges();
  assert.equal(page.title, marked(1, 'Docs - edited'));
  assert.deepEqual(page.writes.slice(writesAfterTakeover), [marked(1, 'Docs - edited')]);

  const writesBeforePush = page.writes.length;
  browser.pushPosition(4);
  assert.equal(page.title, marked(4, 'Docs - edited'));
  assert.deepEqual(page.writes.slice(writesBeforePush), [marked(4, 'Docs - edited')]);

  flushTitleChanges();
  assert.equal(page.writes.length, writesBeforePush + 1, 'the stopped copy writes nothing more');
});

test('a back/forward-cache restore keeps the live known mark through immediate padding, then takes a moved tab position from the refresh reply', () => {
  const { page, browser, settle } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);
  settle();
  assert.equal(page.title, marked(1, 'Docs'), 'the live copy has its known mark');
  const writesBeforeRestore = page.writes.length;

  page.restoreFromCache();

  assert.equal(page.title, marked(1, 'Docs'), 'the known mark stays in the same task before the refresh reply');
  assert.deepEqual(
    page.writes.slice(writesBeforeRestore),
    [...markedPaddingFor('Docs'), marked(1, 'Docs')],
    'the live tab pads immediately from its marked title',
  );
  assert.equal(browser.pendingReplies.length, 1, 'the restore asks for a refreshed position');

  browser.releaseNext(3);

  assert.equal(page.title, marked(3, 'Docs'), "the reply moves the mark to the tab's new position");
});

test('a back/forward-cache restore refresh answer is ignored when a newer position was pushed first', () => {
  const { page, browser } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);

  page.restoreFromCache();
  browser.pushPosition(5);
  assert.equal(page.title, marked(5, 'Docs'));
  browser.pendingReplies[0].reply(2);

  assert.equal(page.title, marked(5, 'Docs'), 'the refresh answer from before the push is ignored');
  assert.equal(page.writes.filter((title) => title === marked(2, 'Docs')).length, 0);
});

test('first injection into a loaded tab with a session-restored marked title keeps its mark through padding, then takes the authoritative position', () => {
  const { page, browser } = loadPage({ title: marked(2, 'Docs') });

  assert.equal(page.title, marked(2, 'Docs'), 'the restored mark survives immediate padding while the reply is held');
  assert.deepEqual(
    page.writes,
    [...markedPaddingFor('Docs'), marked(2, 'Docs')],
    'padding starts from the restored marked title and ends on it in the same task',
  );
  assert.equal(browser.pendingReplies.length, 1, 'the script asks for the authoritative position');

  browser.releaseNext(4);

  assert.equal(page.title, marked(4, 'Docs'), 'the authoritative reply replaces the displayed mark');
  assert.deepEqual(page.writes.slice(-1), [marked(4, 'Docs')]);
});

test('a session-restored marked title becomes unmarked when its authoritative position reply is null', () => {
  const { page, browser } = loadPage({ title: marked(2, 'Docs') });
  assert.equal(page.title, marked(2, 'Docs'), 'the seeded mark is still displayed while the reply is held');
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
  assert.equal(page.title, marked(1, 'Docs'), 'the takeover keeps the displayed mark while its reply is held');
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

  assert.equal(page.title, marked(1, 'Docs'));
  assert.deepEqual(
    page.writes,
    [...paddingFor('Docs'), marked(1, 'Docs')],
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

  assert.equal(page.title, marked(1, 'Docs - Home'));
  assert.deepEqual(page.writes, [...paddingFor('Docs - Home'), marked(1, 'Docs - Home')]);
});

test('a full load whose load event beats the first position reply is padded on load and marked only after the reply', () => {
  const { page, browser } = loadPage({ title: 'Docs', readyState: 'loading' });
  page.domContentLoaded();
  page.load();

  assert.equal(page.title, 'Docs', 'padding on load leaves the tab on its own unmarked title while the reply is held');
  assert.deepEqual(page.writes, paddingFor('Docs'));

  browser.releaseNext(1);

  assert.equal(page.title, marked(1, 'Docs'));
  assert.deepEqual(page.writes, [...paddingFor('Docs'), marked(1, 'Docs')]);
});

test('title mutations are queued until flushed, and flushing lets the observer re-mark a page rewrite', () => {
  const { page, browser, flushTitleChanges, settle } = loadPage({ title: 'Docs' });
  browser.releaseNext(1);

  // Deliver the notices queued by the padding and mark writes, and by the app
  // name they lead to, until none is left.
  settle();
  const writesBeforeRewrite = page.writes.length;
  assert.equal(page.pendingTitleChanges, 0);

  page.setTitle('Docs - edited');
  assert.equal(page.title, 'Docs - edited', 'a title write is not observed synchronously');
  assert.equal(page.pendingTitleChanges, 1, 'its notice waits for the test to flush it');

  flushTitleChanges();
  assert.equal(page.title, marked(1, 'Docs - edited'));
  assert.deepEqual(page.writes.slice(writesBeforeRewrite), [marked(1, 'Docs - edited')]);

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
  assert.equal(page.title, marked(1, 'Docs - edited'));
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
  browser.pushMessage({ type: 'shortcutPosition', position: 4, mark: signed('④') });

  assert.equal(page.title, marked(1, 'Docs'), 'the orphan keeps the title it had');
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
  const { page, browser, reinject, reloadExtension } = loadPage({ title: marked(1, 'Docs') });
  browser.pendingReplies[0].reply(1);
  assert.equal(page.title, marked(1, 'Docs'));

  browser.becomeOrphan();
  browser.pushPosition(5);
  assert.equal(page.title, marked(1, 'Docs'), 'the orphan ignores a pushed position');

  const fresh = reloadExtension();
  reinject();

  assert.equal(fresh.pendingReplies.length, 1, 'the new copy asks the fresh context for its position');
  assert.equal(fresh.pendingReplies[0].message.type, 'getShortcutPosition');
  assert.equal(page.title, marked(1, 'Docs'), 'the new copy keeps the displayed mark through padding');

  page.setTitle('Docs - edited');
  page.flushTitleChanges();
  assert.equal(page.title, marked(1, 'Docs - edited'), 'the new copy re-marks the page rewrite');
  assert.equal(
    page.writes.filter((title) => title === marked(1, 'Docs - edited')).length,
    1,
    'the stopped orphan does not re-mark the page too',
  );

  fresh.pendingReplies[0].reply(5);
  assert.equal(page.title, marked(5, 'Docs - edited'), 'the reply corrects the mark on the latest own title');

  fresh.pushPosition(6);
  assert.equal(page.title, marked(6, 'Docs - edited'), 'the new copy follows pushed positions');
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
  assert.equal(page.title, marked(1, 'Docs'));

  browser.pushPosition(2);
  assert.equal(page.title, marked(2, 'Docs'));
  assert.equal(
    page.writes.filter((title) => title === marked(2, 'Docs')).length,
    1,
    'only the new copy handles pushed positions',
  );
});

// History padding rules, driven through the real content script against the
// fake page and browser.


test('a title that never settles after a same-document navigation is padded after 2 s', () => {
  titleNeverSettlesPadsAtMaximum(loadedPage('0').seam);
});


test('repeated replaceState calls never take the mark off and pad at most once per 2 s', () => {
  repeatedReplaceStatePadsAtMostOncePerWindow(loadedPage('Map').seam);
});

test('a state-only update (updateCurrentEntry) is not a navigation and is never padded', () => {
  const { page, browser, timers } = loadPage({ title: 'Map' });
  const writes = markLoadedTab(page, browser);

  page.updateCurrentEntry();
  timers.advance(5000);

  assert.equal(page.title, marked(1, 'Map'));
  assert.equal(page.writes.length, writes);
});


test('a same-URL navigation without a user gesture keeps the mark and pads once the title has been quiet for 500 ms', () => {
  plainReplaceStateQuietPeriod(loadedPage('Feed').seam);
});


test('a page retitling itself after a same-document navigation is held unmarked until padded with the new title', () => {
  pageRetitlesWhileSettling(loadedPage('Feed').seam);
});

test('a same-document navigation to a new URL (a hash link) is unmarked at once and marked again once padded', () => {
  const { page, browser, timers } = loadPage({ title: 'Guide' });
  const writes = markLoadedTab(page, browser);

  page.navigate({ navigationType: 'push', url: 'https://example.com/guide#install', userActivated: false });
  assert.equal(page.title, 'Guide', 'the URL changed, so the tab is unmarked at once');

  timers.advance(499);
  assert.equal(page.title, 'Guide');

  timers.advance(1);
  assert.equal(page.title, marked(1, 'Guide'));
  assert.deepEqual(page.writes.slice(writes), ['Guide', ...paddingFor('Guide'), marked(1, 'Guide')]);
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
  assert.equal(page.title, marked(1, 'Map'));

  page.navigate({ navigationType: 'push', url: 'https://example.com/map#pins', userActivated: false });
  assert.equal(page.title, 'Map');

  timers.advance(500);
  assert.equal(page.title, marked(1, 'Map'));
  assert.deepEqual(page.writes.slice(writes), ['Map', ...paddingFor('Map'), marked(1, 'Map')]);
});


test('a late pushState cancels pending padding and pads the new own title before marking', () => {
  const { seam, browser } = loadedPage('Home');
  lateTitleCommittingNavigation(seam);
  assert.equal(browser.pendingReplies.length, 0, 'no position request was needed');
});


test('a late title-committing navigation gets a fresh 2 s maximum from its own time', () => {
  lateNavigationFreshMaximum(loadedPage('0').seam);
});


test('a late same-URL user-gesture navigation cancels pending padding and gets a fresh quiet period', () => {
  const { seam, browser } = loadedPage('Home');
  lateUserGestureNavigation(seam);
  assert.equal(browser.pendingReplies.length, 0, 'no position request was needed');
});


test('repeated plain replaceState calls keep the mark and start a fresh window after padding completes', () => {
  repeatedPlainReplaceStateFreshWindow(loadedPage('Map').seam);
});

// The pre-padding invariant at the page seam: a plain replaceState keeps the
// displayed mark, but a new position or a page rewrite before the padding
// never produces a marked write.


test('a new shortcut position after a plain replaceState is unmarked at once and marked only after padding', () => {
  newPositionDuringPlainReplaceState(loadedPage('Feed').seam);
});


test('a new mark for the same position after a plain replaceState is unmarked at once and marked only after padding', () => {
  newMarkDuringPlainReplaceState(loadedPage('Feed').seam);
});


test('a page that strips the mark after a plain replaceState is not re-marked before padding', () => {
  pageStripsMarkDuringPlainReplaceState(loadedPage('Feed').seam);
});


test('a page that appends to its marked title after a plain replaceState is unmarked before padding', () => {
  pageAppendsToMarkedTitleDuringPlainReplaceState(loadedPage('Feed').seam);
});


test('a null position after a plain replaceState leaves the tab unmarked after padding', () => {
  nullPositionDuringPlainReplaceState(loadedPage('Feed').seam);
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
  assert.equal(page.title, marked(1, 'App'));
  assert.deepEqual(page.writes, [...paddingFor('App'), marked(1, 'App')]);
});

test('a full load whose load event never comes is padded 10 s after DOMContentLoaded', () => {
  const { page, browser, timers } = loadPage({ title: 'Slow', readyState: 'loading' });
  browser.releaseNext(1);
  page.domContentLoaded();
  timers.advance(9999);
  assert.equal(page.title, 'Slow', 'the hold and its position stay unmarked while waiting');
  assert.deepEqual(page.writes, []);

  timers.advance(1);
  assert.equal(page.title, marked(1, 'Slow'));
  assert.deepEqual(page.writes, [...paddingFor('Slow'), marked(1, 'Slow')]);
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
  assert.equal(page.title, marked(1, 'Late'));
  assert.deepEqual(page.writes, [...paddingFor('Late'), marked(1, 'Late')]);
});

test('a page that clears its title after padding and sets a new one is marked without padding again', () => {
  const { page, browser, flushTitleChanges } = loadPage({ title: 'A', readyState: 'loading' });
  browser.releaseNext(1);
  page.load();
  assert.equal(page.title, marked(1, 'A'));
  flushTitleChanges();
  const writes = page.writes.length;

  page.setTitle('');
  flushTitleChanges();
  page.setTitle('B');
  flushTitleChanges();

  assert.equal(page.title, marked(1, 'B'));
  assert.deepEqual(page.writes.slice(writes), [marked(1, 'B')]);
});

test('a stopped copy pads nothing more when its old navigation timer falls due', () => {
  const { page, browser, timers, reinject } = loadPage({ title: 'Feed' });
  const writesBeforeNavigation = markLoadedTab(page, browser);

  page.navigate({ navigationType: 'replace', url: 'https://example.com/', userActivated: false });
  reinject();
  assert.equal(page.title, marked(1, 'Feed'));
  const writesAfterReinjection = page.writes.length;
  assert.deepEqual(
    page.writes.slice(writesBeforeNavigation),
    [...markedPaddingFor('Feed'), marked(1, 'Feed')],
    'only the new copy pads, immediately, keeping the displayed mark',
  );

  timers.advance(5000);
  assert.equal(page.writes.length, writesAfterReinjection, 'the stopped copy pads nothing more');
});

// Marks are recognised by their signature, never by how they look.

test('a real title that looks like a mark keeps all of it when marked, re-marked and unmarked', () => {
  for (const title of ['1. Introduction', '[1] Notes', '① Notes']) {
    const { page, browser } = loadPage({ title });
    browser.releaseNext(1, signed('1.'));
    browser.pushPosition(2, signed('[2]'));
    browser.pushPosition(null);
    assert.deepEqual(
      page.writes,
      [...paddingFor(title), `${signed('1.')}${title}`, `${signed('[2]')}${title}`, title],
    );
  }
});

test('a tab showing an unsigned mark from an earlier version keeps it until the reply, then never stacks two', () => {
  const { page, browser } = loadPage({ title: '¹ Docs' });
  assert.deepEqual(page.writes, [...markedPaddingFor('Docs'), '¹ Docs']);

  browser.releaseNext(1);
  assert.equal(page.title, '\u2063①\u2063 Docs');
  assert.deepEqual(page.writes.slice(-1), ['\u2063①\u2063 Docs'], 'the signed mark replaces it in one write');
});

test('a tab showing a mark in another style keeps that exact mark through padding and page rewrites until the reply', () => {
  const { page, browser, settle } = loadPage({ title: `${signed('two')}Docs` });
  assert.deepEqual(page.writes, [...markedPaddingFor('Docs'), `${signed('two')}Docs`]);
  page.setTitle('Docs - edited');
  settle();
  assert.equal(page.title, `${signed('two')}Docs - edited`);

  browser.releaseNext(2);
  assert.equal(page.title, marked(2, 'Docs - edited'));
});

test('a new mark during a full load is written only after the padding', () => {
  const { page, browser } = loadPage({ title: `${signed('[1]')}Docs`, readyState: 'loading' });
  browser.releaseNext(1);
  browser.pushPosition(1, signed('1.'));
  assert.deepEqual(page.writes, ['Docs'], 'only the old mark came off');

  page.load();
  assert.deepEqual(page.writes, ['Docs', ...paddingFor('Docs'), `${signed('1.')}Docs`]);
});

test('a new mark gives a contested tab one fresh attempt, and a resend gives none', () => {
  const { page, browser, settle } = loadPage({ title: 'Docs' });
  const fight = () => {
    for (let i = 0; i < 20; i++) {
      page.setTitle('Docs');
      settle();
    }
  };
  browser.releaseNext(1);
  fight();
  assert.equal(page.title, 'Docs');

  browser.pushPosition(1);
  assert.equal(page.title, 'Docs', 'a resend changes nothing');
  browser.pushPosition(1, signed('1.'));
  assert.equal(page.title, `${signed('1.')}Docs`);
  fight();
  assert.equal(page.title, 'Docs');
});

// The user picks another mark style: the background pushes the same position
// with that style's mark.

test('a style change on a padded tab replaces the mark in one write, for every style in turn', () => {
  const { page, browser, settle } = loadPage({ title: '1. Introduction' });
  const writes = markLoadedTab(page, browser);
  for (const text of ['1', '1.', '[1]', '①', '¹']) {
    browser.pushPosition(1, signed(text));
    settle();
  }
  assert.deepEqual(
    page.writes.slice(writes),
    ['1', '1.', '[1]', '①', '¹'].map((text) => `\u2063${text}\u2063 1. Introduction`),
  );
});

test('a style change while a new page address settles shows only the new style, after the padding', () => {
  const { page, browser, seam } = loadedPage('Feed');
  const writes = page.writes.length;
  seam.navigate('push');
  seam.advance(200);
  browser.pushPosition(1, signed('[1]'));
  browser.pushPosition(1, signed('¹'));
  assert.deepEqual(page.writes.slice(writes), ['Feed'], 'held unmarked');

  seam.advance(300);
  assert.deepEqual(page.writes.slice(writes), ['Feed', ...paddingFor('Feed'), `${signed('¹')}Feed`]);
});

// A custom style: any text, and no mark for a position whose text is blank.

test('changing a custom text replaces the mark in one write, and a blank one takes it off', () => {
  const { page, browser, settle } = loadPage({ title: 'Docs' });
  const writes = markLoadedTab(page, browser);
  for (const mark of [signed('👩‍💻'), signed('a b'), null, signed('one')]) {
    browser.pushPosition(1, mark);
    settle();
  }
  assert.deepEqual(
    page.writes.slice(writes),
    ['\u2063👩‍💻\u2063 Docs', '\u2063a b\u2063 Docs', 'Docs', '\u2063one\u2063 Docs'],
  );
});

test('a tab whose position has a blank text is padded and stays unmarked when its page changes title', () => {
  const { page, browser, settle } = loadPage({ title: 'Docs', readyState: 'loading' });
  browser.releaseNext(2, null);
  page.load();
  settle();
  page.setTitle('Docs - edited');
  settle();
  assert.equal(page.title, 'Docs - edited');
  assert.deepEqual(page.writes, paddingFor('Docs'));
});

test('a text turning blank while a new page address settles takes the mark off without a marked write', () => {
  const { page, browser, seam } = loadedPage('Feed');
  const writes = page.writes.length;
  seam.navigate('replace', { urlChanged: false, userActivated: false });
  seam.advance(200);
  browser.pushPosition(1, null);
  assert.deepEqual(page.writes.slice(writes), ['Feed']);

  seam.advance(300);
  assert.deepEqual(page.writes.slice(writes), ['Feed', ...paddingFor('Feed')]);
});

test('a custom text with control characters in it stays on the tab', () => {
  const texts = ['a\u0001b', 'a \u001f b', 'a\u007fb', '\u0000a\u001b[1mb', 'a\u000bb', '\ta\u0002\r\n'];
  for (const text of texts) {
    const { page, browser, settle, context } = loadPage({ title: 'Feed' });
    const settings = { markStyle: 'custom', customTexts: [text, ...Array(8).fill('')] };
    const tabs = [{ id: 1, index: 0, groupId: -1 }];
    const { mark } = context.NumericTabsCore.placementsByTabId(tabs, [], settings).get(1);
    browser.releaseNext(1, mark);
    settle();
    assert.equal(page.title, `${mark}Feed`, JSON.stringify(text));
    assert.deepEqual(page.writes, [...paddingFor('Feed'), `${mark}Feed`], 'written once, never fought over');
  }
});

// Installing a page as an app names the app after the page's application-name
// tag, or else after its title, mark included.

test('a marked page without an app name is given its own title as one', () => {
  const { page } = loadedPage('Docs');
  assert.equal(page.title, marked(1, 'Docs'));
  assert.deepEqual(page.appNames, ['Docs']);
});

test('the app name follows the own title through rewrites and navigations', () => {
  const { page, seam } = loadedPage('Docs');
  seam.rewriteTitle('Guide');
  assert.deepEqual(page.appNames, ['Guide']);
  seam.navigate('push');
  seam.rewriteTitle('Reference');
  seam.advance(2000);
  page.settle();
  assert.equal(page.title, marked(1, 'Reference'));
  assert.deepEqual(page.appNames, ['Reference']);
});

test('a page that names its own app keeps that name alone', () => {
  const { page, browser } = loadPage({ title: 'Docs', appNames: ['Docs App'] });
  markLoadedTab(page, browser);
  assert.deepEqual(page.appNames, ['Docs App']);
});

test('a page that names its app later replaces the given name', () => {
  const { page, seam } = loadedPage('Docs');
  page.addAppName('Docs App');
  seam.rewriteTitle('Guide');
  assert.deepEqual(page.appNames, ['Docs App']);
});

test('a page whose own app name is blank is given one, as the browser ignores a blank name', () => {
  const { page, browser } = loadPage({ title: 'Docs', appNames: [''] });
  markLoadedTab(page, browser);
  assert.deepEqual(page.appNames, ['', 'Docs']);
});

test('a tab without a mark has no app name added, and losing the mark takes it away', () => {
  const { page, browser, seam } = loadedPage('Docs');
  seam.setPosition(null, null);
  assert.equal(page.title, 'Docs');
  assert.deepEqual(page.appNames, []);
  browser.pushPosition(2);
  page.settle();
  assert.deepEqual(page.appNames, ['Docs']);
});

test('a re-injected copy keeps the app name in step instead of taking it for the page\'s own', () => {
  const { page, browser, seam, reinject } = loadedPage('Docs');
  reinject();
  browser.releaseNext(1);
  page.settle();
  seam.rewriteTitle('Guide');
  assert.deepEqual(page.appNames, ['Guide']);
});

test('a page that removes the app name is not fought until its title changes', () => {
  const { page, browser, seam } = loadedPage('Docs');
  page.clearHead();
  browser.pushPosition(2);
  page.settle();
  assert.deepEqual(page.appNames, []);
  seam.rewriteTitle('Guide');
  assert.deepEqual(page.appNames, ['Guide']);
});

test('a document without a head is still marked', () => {
  const { page, browser } = loadPage({ title: 'Drawing', hasHead: false });
  markLoadedTab(page, browser);
  assert.equal(page.title, marked(1, 'Drawing'));
});

test('a copy taking over from an earlier version, which gave no app name, still works', () => {
  const { page, context, reinject } = loadedPage('Docs');
  page.clearHead();
  context.__numericTabsContent = { stop: context.__numericTabsContent.stop };
  reinject();
  page.settle();
  assert.equal(page.title, marked(1, 'Docs'));
  assert.deepEqual(page.appNames, ['Docs']);
});

test('an orphaned copy takes the app name away when the page sets a new title', () => {
  const { page, browser } = loadedPage('Docs');
  browser.becomeOrphan();
  page.changeBody();
  page.settle();
  assert.deepEqual(page.appNames, ['Docs'], 'the title still shows the mark');
  page.setTitle('Guide');
  page.settle();
  assert.equal(page.title, 'Guide');
  assert.deepEqual(page.appNames, []);
});

test('a page that writes its own app name into the given tag keeps it, also after a takeover', () => {
  const { page, seam } = loadedPage('Docs');
  page.editAppName('Docs App');
  seam.rewriteTitle('Guide');
  assert.deepEqual(page.appNames, ['Docs App']);

  const other = loadedPage('Docs');
  other.page.editAppName('Docs App');
  other.reinject();
  other.seam.rewriteTitle('Guide');
  assert.deepEqual(other.page.appNames, ['Docs App']);
});
