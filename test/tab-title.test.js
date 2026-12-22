'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeClock, fakeTitle } = require('./fakes.js');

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

test('createTabTitle exposes only the title module public interface', () => {
  const tab = fakeTitle('Docs');
  assert.deepEqual(
    Object.keys(tab.module).sort(),
    [
      'setPosition',
      'requestPosition',
      'titleChanged',
      'loading',
      'domContentLoaded',
      'loaded',
      'restored',
      'currentEntryChanged',
      'stop',
    ].sort(),
  );
});

test('a shortcut position marks the page title', () => {
  const tab = fakeTitle('Docs');
  tab.module.setPosition(2);
  assert.equal(tab.title, '² Docs');
  assert.deepEqual(tab.writes, ['² Docs']);
});

test('the initial leading mark seeds the shortcut position', () => {
  const tab = fakeTitle('² Docs');
  tab.title = 'Docs - edited';
  tab.module.titleChanged();
  assert.equal(tab.title, '² Docs - edited');
  assert.deepEqual(tab.writes, ['² Docs - edited']);
});

test('a page that rewrites its own title gets the mark reapplied to the new title', () => {
  const tab = fakeTitle('(3) Slack');
  tab.module.setPosition(1);
  assert.equal(tab.title, '¹ (3) Slack');
  tab.title = '(4) Slack';
  tab.module.titleChanged();
  assert.equal(tab.title, '¹ (4) Slack');
});

test('title changes before the shortcut position is known leave the title alone', () => {
  const tab = fakeTitle('Restored from session');
  tab.module.titleChanged();
  assert.deepEqual(tab.writes, []);
});

test("the extension's own title write, observed as a change, does not trigger another write", () => {
  const tab = fakeTitle('Docs');
  tab.module.setPosition(2);
  tab.module.titleChanged(); // the observer seeing our own write
  tab.module.titleChanged();
  assert.deepEqual(tab.writes, ['² Docs']);
});

test('a page that appends to its marked title never shows two marks', () => {
  const tab = fakeTitle('Inbox');
  tab.module.setPosition(3);
  for (let i = 0; i < 3; i++) {
    tab.title = tab.title + ' •';
    tab.module.titleChanged();
  }
  assert.equal(tab.title, '³ Inbox • • •');
});

test('a page that changes its title every second always shows the mark and its latest title', () => {
  const tab = fakeTitle('0s');
  tab.module.setPosition(9);
  for (let s = 1; s <= 5; s++) {
    tab.title = `${s}s`;
    tab.module.titleChanged();
    assert.equal(tab.title, `⁹ ${s}s`);
  }
});

test('two title modules on the same page settle without stacking or fighting', () => {
  const tab = fakeTitle('Wiki');
  const second = tab.createTitle();
  tab.module.setPosition(4);
  second.setPosition(4);
  tab.title = 'Wiki - edited';
  tab.module.titleChanged();
  second.titleChanged();
  tab.module.titleChanged();
  assert.equal(tab.title, '⁴ Wiki - edited');
  assert.deepEqual(tab.writes, ['⁴ Wiki', '⁴ Wiki - edited']);
});

test('a page that starts with no title and adds one later gets marked', () => {
  const tab = fakeTitle('');
  tab.module.setPosition(1);
  tab.title = 'Late title';
  tab.module.titleChanged();
  assert.equal(tab.title, '¹ Late title');
});

test('a seeded mark comes off in one write when an authoritative null position arrives', () => {
  const tab = fakeTitle('² Docs');
  tab.module.setPosition(null);
  assert.equal(tab.title, 'Docs');
  assert.deepEqual(tab.writes, ['Docs']);
});

test('a page that strips the mark every time is left with its own title and no more writes', () => {
  const clock = fakeClock();
  const tab = fakeTitle('Fights back', { clock });
  tab.module.setPosition(2);
  for (let i = 0; i < 40; i++) tab.fight();
  assert.equal(tab.title, 'Fights back');
  const writesSoFar = tab.writes.length;
  assert.ok(writesSoFar <= 12, `expected about 11 writes, got ${writesSoFar}`);
  for (let i = 0; i < 40; i++) tab.fight();
  assert.equal(tab.writes.length, writesSoFar);
  assert.equal(tab.title, 'Fights back');
});

test('moving a contested tab gives it one fresh attempt, and it is contested again if the page keeps fighting', () => {
  const clock = fakeClock();
  const tab = fakeTitle('Fights back', { clock });
  tab.module.setPosition(2);
  for (let i = 0; i < 40; i++) tab.fight();
  tab.module.setPosition(5);
  assert.equal(tab.title, '⁵ Fights back');
  for (let i = 0; i < 40; i++) tab.fight();
  assert.equal(tab.title, 'Fights back');
  const writesSoFar = tab.writes.length;
  for (let i = 0; i < 40; i++) tab.fight();
  assert.equal(tab.writes.length, writesSoFar);
});

test('a resend of the same shortcut position does not give a contested tab a fresh attempt', () => {
  const clock = fakeClock();
  const tab = fakeTitle('Fights back', { clock });
  tab.module.setPosition(2);
  for (let i = 0; i < 40; i++) tab.fight();
  const writesSoFar = tab.writes.length;
  tab.module.setPosition(2);
  assert.equal(tab.title, 'Fights back');
  assert.equal(tab.writes.length, writesSoFar);
});

test('a contested page that stops fighting and is then moved is marked normally again', () => {
  const clock = fakeClock();
  const tab = fakeTitle('Calm now', { clock });
  tab.module.setPosition(2);
  for (let i = 0; i < 40; i++) tab.fight();
  tab.fighting = false;
  tab.module.setPosition(3);
  for (let i = 0; i < 40; i++) tab.fight();
  assert.equal(tab.title, '³ Calm now');
});

test('a page that rewrites its title once a second for a minute stays marked', () => {
  const clock = fakeClock();
  const tab = fakeTitle('0s', { clock });
  tab.fighting = false;
  tab.module.setPosition(1);
  for (let s = 1; s <= 60; s++) {
    tab.title = `${s}s`;
    tab.module.titleChanged();
    clock.time += 1000;
  }
  assert.equal(tab.title, '¹ 60s');
});

// Asking for the shortcut position races with pushes: the answer may have been
// worked out before a move whose push has already arrived.

test('an answer to a request is applied when no push arrived since the request', () => {
  const tab = fakeTitle('Docs');
  const answer = tab.module.requestPosition();
  answer(3);
  assert.equal(tab.title, '³ Docs');
});

test('an answer that arrives after a newer push is ignored', () => {
  const tab = fakeTitle('Docs');
  const answer = tab.module.requestPosition();
  tab.module.setPosition(5);
  answer(2);
  assert.equal(tab.title, '⁵ Docs');
});

test('a page restored from the back/forward cache after its tab moved takes the new position', () => {
  const tab = fakeTitle('Docs');
  tab.module.setPosition(2);
  const answer = tab.module.requestPosition();
  answer(6);
  assert.equal(tab.title, '⁶ Docs');
});

test('an answer to an older request is ignored once a newer request was answered', () => {
  const tab = fakeTitle('Docs');
  const older = tab.module.requestPosition();
  const newer = tab.module.requestPosition();
  newer(4);
  older(1);
  assert.equal(tab.title, '⁴ Docs');
});

test('a held position answer is ignored once the title module is stopped', () => {
  const tab = fakeTitle('Docs');
  const answer = tab.module.requestPosition();
  tab.module.stop();
  answer(4);
  assert.equal(tab.title, 'Docs');
  assert.deepEqual(tab.writes, []);
});

test('loading a marked tab puts it back on its own title', () => {
  const tab = fakeTitle('Docs');
  tab.module.setPosition(2);
  const writesBeforeLoading = tab.writes.length;
  tab.module.loading();
  assert.equal(tab.title, 'Docs');
  assert.deepEqual(tab.writes.slice(writesBeforeLoading), ['Docs']);
});

test('a full-load tab is held unmarked until loaded, then padded and marked', () => {
  const tab = fakeTitle('Docs');
  tab.module.loading();
  tab.module.setPosition(2);
  assert.equal(tab.title, 'Docs');
  assert.deepEqual(tab.writes, []);

  tab.module.loaded();
  assert.equal(tab.title, '² Docs');
  assert.deepEqual(tab.writes, [...paddingFor('Docs'), '² Docs']);
});

test('title changes during a full load do not contest the tab and the latest title is marked on load', () => {
  const tab = fakeTitle('0');
  tab.module.loading();
  tab.module.setPosition(4);
  for (let i = 1; i <= 20; i++) {
    tab.title = String(i);
    tab.module.titleChanged();
  }
  assert.equal(tab.title, '20');
  assert.deepEqual(tab.writes, []);

  tab.module.loaded();
  assert.equal(tab.title, '⁴ 20');
  assert.deepEqual(tab.writes, [...paddingFor('20'), '⁴ 20']);

  tab.title = '21';
  tab.module.titleChanged();
  assert.equal(tab.title, '⁴ 21', 'the title changes while held did not contest the tab');
});

test('a full load whose load event never arrives is padded 10 s after DOMContentLoaded', () => {
  const tab = fakeTitle('Slow');
  tab.module.loading();
  tab.module.setPosition(1);
  tab.module.domContentLoaded();
  tab.timers.advance(9999);
  assert.equal(tab.title, 'Slow');
  assert.deepEqual(tab.writes, []);

  tab.timers.advance(1);
  assert.equal(tab.title, '¹ Slow');
  assert.deepEqual(tab.writes, [...paddingFor('Slow'), '¹ Slow']);
  const writes = tab.writes.length;
  tab.module.loaded();
  assert.equal(tab.writes.length, writes, 'load after the fallback pads nothing more');
});

test('a page with no title at load stays held, then is padded once its title arrives and settles', () => {
  const tab = fakeTitle('');
  tab.module.loading();
  tab.module.setPosition(1);
  tab.module.loaded();
  assert.deepEqual(tab.writes, []);

  tab.title = 'Late';
  tab.module.titleChanged();
  assert.equal(tab.title, 'Late');
  tab.timers.advance(499);
  assert.equal(tab.title, 'Late');

  tab.timers.advance(1);
  assert.equal(tab.title, '¹ Late');
  assert.deepEqual(tab.writes, [...paddingFor('Late'), '¹ Late']);
});

test('a page restored from cache with no title waits for a late title to settle before padding and marking', () => {
  const tab = fakeTitle('');
  tab.module.setPosition(1);
  tab.module.restored();
  assert.deepEqual(tab.writes, []);

  tab.title = 'Late';
  tab.module.titleChanged();
  assert.equal(tab.title, 'Late');
  tab.timers.advance(499);
  assert.equal(tab.title, 'Late');
  tab.timers.advance(1);
  assert.equal(tab.title, '¹ Late');
  assert.deepEqual(tab.writes, [...paddingFor('Late'), '¹ Late']);
});

test('a page that clears its title after padding and sets a new one is marked without padding again', () => {
  const tab = fakeTitle('A');
  tab.module.loading();
  tab.module.setPosition(1);
  tab.module.loaded();
  const writes = tab.writes.length;

  tab.title = '';
  tab.module.titleChanged();
  tab.title = 'B';
  tab.module.titleChanged();

  assert.equal(tab.title, '¹ B');
  assert.deepEqual(tab.writes.slice(writes), ['¹ B']);
});

test('a loaded page restored from cache with an unmarked title pads immediately and stays unmarked until its position arrives', () => {
  const tab = fakeTitle('Docs');
  tab.module.restored();
  assert.equal(tab.title, 'Docs');
  assert.deepEqual(tab.writes, paddingFor('Docs'));

  tab.module.setPosition(1);
  assert.equal(tab.title, '¹ Docs');
  assert.deepEqual(tab.writes, [...paddingFor('Docs'), '¹ Docs']);
});

test('a cache restore of a session-marked title keeps the mark through immediate padding', () => {
  const tab = fakeTitle('² Docs');
  tab.module.restored();
  assert.equal(tab.title, '² Docs');
  assert.deepEqual(tab.writes, [...markedPaddingFor('Docs'), '² Docs']);
});

test('a cache restore pads an own title containing a zero-width space without altering it', () => {
  const own = `A${ZWSP}`;
  const tab = fakeTitle(own);
  tab.module.restored();
  assert.equal(tab.title, own);
  assert.deepEqual(tab.writes, paddingFor(own));
});

// Same-document navigation, driven through the public interface.

test('a new-URL same-document navigation holds the tab unmarked and pads after 500 ms', () => {
  const tab = fakeTitle('Docs');
  tab.module.setPosition(1);
  const writes = tab.writes.length;

  tab.module.currentEntryChanged('push', { urlChanged: true, userActivated: false });
  assert.equal(tab.title, 'Docs', 'the URL changed, so the tab is unmarked at once');

  tab.timers.advance(499);
  assert.equal(tab.title, 'Docs');
  assert.deepEqual(tab.writes.slice(writes), ['Docs']);

  tab.timers.advance(1);
  assert.equal(tab.title, '¹ Docs');
  assert.deepEqual(tab.writes.slice(writes), ['Docs', ...paddingFor('Docs'), '¹ Docs']);
});

test('a page retitling itself while settling stays unmarked and restarts the quiet period', () => {
  const tab = fakeTitle('Feed');
  tab.module.setPosition(1);
  tab.module.currentEntryChanged('push', { urlChanged: true, userActivated: false });
  const writes = tab.writes.length;

  tab.title = 'Post';
  tab.module.titleChanged();
  assert.equal(tab.title, 'Post');

  tab.timers.advance(300);
  tab.title = 'Post - Comments';
  tab.module.titleChanged();
  tab.timers.advance(499);
  assert.equal(tab.title, 'Post - Comments', 'the quiet period restarted for the new title');

  tab.timers.advance(1);
  assert.equal(tab.title, '¹ Post - Comments');
  assert.deepEqual(
    tab.writes.slice(writes),
    [...paddingFor('Post - Comments'), '¹ Post - Comments'],
  );
});

test('a title that never settles is padded at the 2 s maximum', () => {
  const tab = fakeTitle('0');
  tab.module.setPosition(1);
  tab.module.currentEntryChanged('push', { urlChanged: true, userActivated: false });
  tab.title = '0';
  const writes = tab.writes.length;

  for (let i = 1; i <= 19; i++) {
    tab.timers.advance(100);
    tab.title = String(i);
    tab.module.titleChanged();
  }

  tab.timers.advance(99);
  assert.equal(tab.title, '19');
  assert.equal(tab.writes.length, writes, 'still held before the 2 s maximum');

  tab.timers.advance(1);
  assert.equal(tab.title, '¹ 19');
  assert.deepEqual(tab.writes.slice(writes), [...paddingFor('19'), '¹ 19']);
});

test('a plain replaceState keeps the mark and pads once the title has been quiet for 500 ms', () => {
  const tab = fakeTitle('Feed');
  tab.module.setPosition(1);
  const writes = tab.writes.length;

  tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: false });
  tab.timers.advance(499);
  assert.equal(tab.title, '¹ Feed');
  assert.equal(tab.writes.length, writes);

  tab.timers.advance(1);
  assert.equal(tab.title, '¹ Feed');
  assert.deepEqual(tab.writes.slice(writes), [...markedPaddingFor('Feed'), '¹ Feed']);
});

test('repeated plain replaceState calls pad at most once per 2 s window', () => {
  const tab = fakeTitle('Map');
  tab.module.setPosition(1);
  const writes = tab.writes.length;

  for (let i = 0; i < 40; i++) {
    tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: false });
    tab.timers.advance(100);
    assert.equal(tab.title, '¹ Map');
  }

  const bursts = tab.writes.slice(writes).filter((title) => title === '¹ Map').length;
  assert.equal(bursts, 2);
});

test('repeated plain replaceState calls keep the mark and start a fresh window after padding completes', () => {
  const tab = fakeTitle('Map');
  tab.module.setPosition(1);
  const writes = tab.writes.length;

  for (let i = 0; i < 19; i++) {
    tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: false });
    assert.equal(tab.title, '¹ Map', 'the mark stays while nothing needs writing');
    tab.timers.advance(100);
    assert.equal(tab.title, '¹ Map');
  }
  assert.equal(tab.clock.time, 1900);
  assert.deepEqual(tab.writes.slice(writes), [], 'no writes before padding is due');

  tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: false });
  tab.timers.advance(100); // t=2000, the first 2 s window ends
  assert.equal(tab.title, '¹ Map');
  assert.deepEqual(
    tab.writes.slice(writes),
    [...markedPaddingFor('Map'), '¹ Map'],
    'one padding burst ends the window',
  );

  tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: false });
  tab.timers.advance(499);
  assert.equal(tab.title, '¹ Map');
  assert.deepEqual(
    tab.writes.slice(writes),
    [...markedPaddingFor('Map'), '¹ Map'],
    'no burst before the fresh window has been quiet for 500 ms',
  );
  tab.timers.advance(1);
  assert.equal(tab.title, '¹ Map');
  assert.deepEqual(
    tab.writes.slice(writes),
    [...markedPaddingFor('Map'), '¹ Map', ...markedPaddingFor('Map'), '¹ Map'],
    'the next padding burst starts a fresh window',
  );
});

test('a late title-committing navigation cancels pending padding and pads the new own title before marking', () => {
  const tab = fakeTitle('Home');
  tab.module.setPosition(1);
  const writes = tab.writes.length;

  tab.module.currentEntryChanged('push', { urlChanged: true, userActivated: false });
  for (let elapsed = 0; elapsed < 1600; elapsed += 400) {
    tab.timers.advance(400);
    tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: false });
  }
  tab.timers.advance(200); // t=1800, the first window's deadline was t=2000
  assert.equal(tab.title, 'Home');
  assert.deepEqual(tab.writes.slice(writes), ['Home']);

  tab.module.currentEntryChanged('push', { urlChanged: true, userActivated: false });
  assert.equal(tab.title, 'Home');
  assert.deepEqual(tab.writes.slice(writes), ['Home']);

  tab.timers.advance(200); // t=2000, past the old deadline
  assert.equal(tab.title, 'Home', 'the old deadline does not pad the previous own title');
  assert.deepEqual(tab.writes.slice(writes), ['Home'], 'no padding for the previous URL');

  tab.timers.advance(50); // t=2050
  tab.title = 'New';
  tab.module.titleChanged();
  assert.equal(tab.title, 'New');
  assert.deepEqual(tab.writes.slice(writes), ['Home']);

  tab.timers.advance(499); // t=2549
  assert.equal(tab.title, 'New');
  assert.deepEqual(tab.writes.slice(writes), ['Home'], 'the new own title is not marked before padding');

  tab.timers.advance(1); // t=2550
  assert.equal(tab.title, '¹ New');
  assert.deepEqual(tab.writes.slice(writes), ['Home', ...paddingFor('New'), '¹ New']);
});

test('a late user-gesture navigation cancels pending padding and gets a fresh quiet period', () => {
  const tab = fakeTitle('Home');
  tab.module.setPosition(1);
  const writes = tab.writes.length;

  tab.module.currentEntryChanged('push', { urlChanged: true, userActivated: false });
  for (let elapsed = 0; elapsed < 1600; elapsed += 400) {
    tab.timers.advance(400);
    tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: false });
  }
  tab.timers.advance(200); // t=1800

  tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: true });
  assert.equal(tab.title, 'Home');
  assert.deepEqual(tab.writes.slice(writes), ['Home']);

  tab.timers.advance(300); // t=2100, past the old deadline
  assert.equal(tab.title, 'Home', 'the old deadline does not pad the previous own title');
  assert.deepEqual(tab.writes.slice(writes), ['Home']);

  tab.timers.advance(199); // t=2299
  assert.equal(tab.title, 'Home');
  tab.timers.advance(1); // t=2300
  assert.equal(tab.title, '¹ Home');
  assert.deepEqual(tab.writes.slice(writes), ['Home', ...paddingFor('Home'), '¹ Home']);
});

test('a late title-committing navigation gets a fresh 2 s maximum from its own time', () => {
  const tab = fakeTitle('0');
  tab.module.setPosition(1);
  const writes = tab.writes.length;

  tab.module.currentEntryChanged('push', { urlChanged: true, userActivated: false });
  for (let elapsed = 0; elapsed < 1600; elapsed += 400) {
    tab.timers.advance(400);
    tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: false });
  }
  tab.timers.advance(200); // t=1800

  tab.module.currentEntryChanged('push', { urlChanged: true, userActivated: false });
  for (let i = 1; i <= 6; i++) {
    tab.timers.advance(300);
    tab.title = String(i);
    tab.module.titleChanged();
  }
  // t=3600, 1800 ms after the late navigation.
  tab.timers.advance(199); // t=3799
  assert.equal(tab.title, '6', 'still held just before the fresh 2 s maximum');
  assert.deepEqual(tab.writes.slice(writes), ['0']);

  tab.timers.advance(1); // t=3800
  assert.equal(tab.title, '¹ 6');
  assert.deepEqual(tab.writes.slice(writes), ['0', ...paddingFor('6'), '¹ 6']);
});

test('a same-document navigation while awaiting a first title leaves the late-title rule in control', () => {
  const tab = fakeTitle('');
  tab.module.loading();
  tab.module.setPosition(1);
  tab.module.loaded();
  assert.deepEqual(tab.writes, []);

  tab.module.currentEntryChanged('push', { urlChanged: true, userActivated: false });
  tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: false });
  tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: true });
  tab.timers.advance(3000);
  assert.equal(tab.title, '');
  assert.deepEqual(tab.writes, [], 'no settling window was started or moved');

  tab.title = 'Late';
  tab.module.titleChanged();
  tab.timers.advance(499);
  assert.equal(tab.title, 'Late', 'the late title settles for 500 ms');
  assert.deepEqual(tab.writes, []);
  tab.timers.advance(1);
  assert.equal(tab.title, '¹ Late');
  assert.deepEqual(tab.writes, [...paddingFor('Late'), '¹ Late']);
});

// The pre-padding invariant: while a tab is not padded, no marked title is
// written. A plain replaceState keeps the displayed mark, but a new position
// or a page rewrite before the padding takes it off at once.

test('a new shortcut position during a plain replaceState window unmarks at once and marks only after padding', () => {
  const tab = fakeTitle('Feed');
  tab.module.setPosition(1);
  const writes = tab.writes.length;

  tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: false });
  tab.timers.advance(200);
  assert.equal(tab.title, '¹ Feed', 'the mark stays while nothing needs writing');

  tab.module.setPosition(3);
  assert.equal(tab.title, 'Feed', 'the new position takes the mark off at once');
  assert.deepEqual(tab.writes.slice(writes), ['Feed'], 'no marked title is written before padding');

  tab.timers.advance(299);
  assert.equal(tab.title, 'Feed');
  assert.deepEqual(tab.writes.slice(writes), ['Feed']);

  tab.timers.advance(1);
  assert.equal(tab.title, '³ Feed', 'the latest position is marked once padding is done');
  assert.deepEqual(tab.writes.slice(writes), ['Feed', ...paddingFor('Feed'), '³ Feed']);
});

test('a page that strips the mark during a plain replaceState window is not re-marked before padding', () => {
  const tab = fakeTitle('Feed');
  tab.module.setPosition(1);
  const writes = tab.writes.length;

  tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: false });
  tab.title = 'Feed';
  tab.module.titleChanged();
  assert.equal(tab.title, 'Feed', "the page's own unmarked title is left alone");
  assert.deepEqual(tab.writes.slice(writes), [], 'no marked title is written before padding');

  tab.timers.advance(500);
  assert.equal(tab.title, '¹ Feed');
  assert.deepEqual(tab.writes.slice(writes), [...paddingFor('Feed'), '¹ Feed']);
});

test('a page that appends to the marked title during a plain replaceState window is unmarked before padding', () => {
  const tab = fakeTitle('Feed');
  tab.module.setPosition(1);
  const writes = tab.writes.length;

  tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: false });
  tab.title = '¹ Feed •';
  tab.module.titleChanged();
  assert.equal(tab.title, 'Feed •', 'the mark comes off before padding');
  assert.deepEqual(tab.writes.slice(writes), ['Feed •']);

  tab.timers.advance(500);
  assert.equal(tab.title, '¹ Feed •');
  assert.deepEqual(tab.writes.slice(writes), ['Feed •', ...paddingFor('Feed •'), '¹ Feed •']);
});

test('a null position during a plain replaceState window writes the own title and leaves the tab unmarked after padding', () => {
  const tab = fakeTitle('Feed');
  tab.module.setPosition(1);
  const writes = tab.writes.length;

  tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: false });
  tab.module.setPosition(null);
  assert.equal(tab.title, 'Feed', 'the seeded mark comes off at once');
  assert.deepEqual(tab.writes.slice(writes), ['Feed']);

  tab.timers.advance(500);
  assert.equal(tab.title, 'Feed', 'the tab stays unmarked after padding');
  assert.deepEqual(tab.writes.slice(writes), ['Feed', ...paddingFor('Feed')]);
});

test('a state-only update (updateCurrentEntry) is not a navigation and is never padded', () => {
  const tab = fakeTitle('Map');
  tab.module.setPosition(1);
  const writes = tab.writes.length;

  tab.module.currentEntryChanged(null, { urlChanged: false, userActivated: false });
  tab.timers.advance(5000);

  assert.equal(tab.title, '¹ Map');
  assert.equal(tab.writes.length, writes);
});

test('a same-URL navigation made with a user gesture is unmarked at once', () => {
  const tab = fakeTitle('Map');
  tab.module.setPosition(1);
  const writes = tab.writes.length;

  tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: true });
  assert.equal(tab.title, 'Map');
  assert.deepEqual(tab.writes.slice(writes), ['Map']);
});

test('a same-document navigation during a full load leaves the tab held until the load pads it', () => {
  const tab = fakeTitle('');
  tab.module.loading();
  tab.module.setPosition(1);
  tab.title = 'App';
  tab.module.titleChanged();

  tab.module.currentEntryChanged('push', { urlChanged: true, userActivated: false });
  tab.timers.advance(3000);
  assert.equal(tab.title, 'App');
  assert.deepEqual(tab.writes, []);

  tab.module.loaded();
  assert.equal(tab.title, '¹ App');
  assert.deepEqual(tab.writes, [...paddingFor('App'), '¹ App']);
});

test('a stopped title clears its pending navigation timer and ignores later events', () => {
  const tab = fakeTitle('Feed');
  tab.module.setPosition(1);
  const writes = tab.writes.length;
  tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: false });
  tab.module.stop();

  tab.title = 'Feed - edited';
  tab.module.titleChanged();
  tab.module.setPosition(2);
  tab.module.loading();
  tab.module.domContentLoaded();
  tab.module.loaded();
  tab.module.restored();
  tab.module.currentEntryChanged('push', { urlChanged: true, userActivated: false });
  tab.timers.advance(5000);

  assert.equal(tab.title, 'Feed - edited');
  assert.equal(tab.writes.length, writes);
});

test('a stopped full load clears its DOMContentLoaded fallback timer', () => {
  const tab = fakeTitle('Slow');
  tab.module.loading();
  tab.module.setPosition(1);
  tab.module.domContentLoaded();
  tab.module.stop();
  tab.timers.advance(10000);

  assert.equal(tab.title, 'Slow');
  assert.deepEqual(tab.writes, []);
});
