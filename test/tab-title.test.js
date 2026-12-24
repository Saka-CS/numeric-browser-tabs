'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fakeClock, fakeTitle } = require('./fakes.js');
const {
  ZWSP,
  signed,
  defaultMark,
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

// Drives a shared title scenario through the factory's public interface. The
// scenario starts from a tab marked with shortcut position 1.
function factorySeam(tab) {
  return {
    title: () => tab.title,
    writes: () => tab.writes,
    time: () => tab.clock.now(),
    setPosition: tab.setPosition,
    navigate: (navigationType, { urlChanged = true, userActivated = false } = {}) =>
      tab.module.currentEntryChanged(navigationType, { urlChanged, userActivated }),
    rewriteTitle(title) {
      tab.title = title;
      tab.module.titleChanged();
    },
    advance: (ms) => tab.timers.advance(ms),
  };
}

function markedSeam(initialTitle) {
  const tab = fakeTitle(initialTitle);
  tab.setPosition(1);
  return factorySeam(tab);
}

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
  tab.setPosition(2);
  assert.equal(tab.title, marked(2, 'Docs'));
  assert.deepEqual(tab.writes, [marked(2, 'Docs')]);
});

test('the initial leading mark is kept until a position arrives', () => {
  const tab = fakeTitle(marked(2, 'Docs'));
  tab.title = 'Docs - edited';
  tab.module.titleChanged();
  assert.equal(tab.title, marked(2, 'Docs - edited'));
  assert.deepEqual(tab.writes, [marked(2, 'Docs - edited')]);
});

test('an initial mark in any style, or an unsigned one, is kept exactly as it is', () => {
  for (const mark of [signed('[2]'), signed('two'), '² ']) {
    const tab = fakeTitle(`${mark}Docs`);
    tab.title = 'Docs - edited';
    tab.module.titleChanged();
    assert.deepEqual(tab.writes, [`${mark}Docs - edited`]);
  }
});

test('a new mark for the same position replaces the old one on a padded tab in one write', () => {
  const tab = fakeTitle('1. Introduction');
  tab.setPosition(2);
  tab.setPosition(2, signed('2.'));
  assert.deepEqual(tab.writes, [marked(2, '1. Introduction'), `${signed('2.')}1. Introduction`]);
});

test('a position with no mark to show leaves the tab on its own title', () => {
  const tab = fakeTitle('Docs');
  tab.setPosition(2);
  tab.setPosition(2, null);
  assert.deepEqual(tab.writes, [marked(2, 'Docs'), 'Docs']);
});

test('a page that rewrites its own title gets the mark reapplied to the new title', () => {
  const tab = fakeTitle('(3) Slack');
  tab.setPosition(1);
  assert.equal(tab.title, marked(1, '(3) Slack'));
  tab.title = '(4) Slack';
  tab.module.titleChanged();
  assert.equal(tab.title, marked(1, '(4) Slack'));
});

test('title changes before the shortcut position is known leave the title alone', () => {
  const tab = fakeTitle('Restored from session');
  tab.module.titleChanged();
  assert.deepEqual(tab.writes, []);
});

test("the extension's own title write, observed as a change, does not trigger another write", () => {
  const tab = fakeTitle('Docs');
  tab.setPosition(2);
  tab.module.titleChanged(); // the observer seeing our own write
  tab.module.titleChanged();
  assert.deepEqual(tab.writes, [marked(2, 'Docs')]);
});

test('a page that appends to its marked title never shows two marks', () => {
  const tab = fakeTitle('Inbox');
  tab.setPosition(3);
  for (let i = 0; i < 3; i++) {
    tab.title = tab.title + ' •';
    tab.module.titleChanged();
  }
  assert.equal(tab.title, marked(3, 'Inbox • • •'));
});

test('a page that changes its title every second always shows the mark and its latest title', () => {
  const tab = fakeTitle('0s');
  tab.setPosition(9);
  for (let s = 1; s <= 5; s++) {
    tab.title = `${s}s`;
    tab.module.titleChanged();
    assert.equal(tab.title, marked(9, `${s}s`));
  }
});

test('two title modules on the same page settle without stacking or fighting', () => {
  const tab = fakeTitle('Wiki');
  const second = tab.createTitle();
  tab.setPosition(4);
  second.setPosition(4, defaultMark(4));
  tab.title = 'Wiki - edited';
  tab.module.titleChanged();
  second.titleChanged();
  tab.module.titleChanged();
  assert.equal(tab.title, marked(4, 'Wiki - edited'));
  assert.deepEqual(tab.writes, [marked(4, 'Wiki'), marked(4, 'Wiki - edited')]);
});

test('a page that starts with no title and adds one later gets marked', () => {
  const tab = fakeTitle('');
  tab.setPosition(1);
  tab.title = 'Late title';
  tab.module.titleChanged();
  assert.equal(tab.title, marked(1, 'Late title'));
});

test('a seeded mark comes off in one write when an authoritative null position arrives', () => {
  const tab = fakeTitle(marked(2, 'Docs'));
  tab.setPosition(null);
  assert.equal(tab.title, 'Docs');
  assert.deepEqual(tab.writes, ['Docs']);
});

test('a page that strips the mark every time is left with its own title and no more writes', () => {
  const clock = fakeClock();
  const tab = fakeTitle('Fights back', { clock });
  tab.setPosition(2);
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
  tab.setPosition(2);
  for (let i = 0; i < 40; i++) tab.fight();
  tab.setPosition(5);
  assert.equal(tab.title, marked(5, 'Fights back'));
  for (let i = 0; i < 40; i++) tab.fight();
  assert.equal(tab.title, 'Fights back');
  const writesSoFar = tab.writes.length;
  for (let i = 0; i < 40; i++) tab.fight();
  assert.equal(tab.writes.length, writesSoFar);
});

test('a new mark, or a new position with the same mark, gives a contested tab one fresh attempt', () => {
  const same = signed('*');
  for (const [position, mark] of [[2, signed('2.')], [3, same]]) {
    const tab = fakeTitle('Fights back');
    tab.setPosition(2, same);
    for (let i = 0; i < 40; i++) tab.fight();
    assert.equal(tab.title, 'Fights back');
    tab.setPosition(position, mark);
    assert.equal(tab.title, `${mark}Fights back`);
    for (let i = 0; i < 40; i++) tab.fight();
    assert.equal(tab.title, 'Fights back');
  }
});

test('the first answer confirming the mark a tab already showed gives a contested tab no fresh attempt', () => {
  const tab = fakeTitle(marked(2, 'Fights back'));
  for (let i = 0; i < 40; i++) tab.fight();
  const writesSoFar = tab.writes.length;
  tab.setPosition(2);
  assert.equal(tab.writes.length, writesSoFar);
});

test('a resend of the same shortcut position does not give a contested tab a fresh attempt', () => {
  const clock = fakeClock();
  const tab = fakeTitle('Fights back', { clock });
  tab.setPosition(2);
  for (let i = 0; i < 40; i++) tab.fight();
  const writesSoFar = tab.writes.length;
  tab.setPosition(2);
  assert.equal(tab.title, 'Fights back');
  assert.equal(tab.writes.length, writesSoFar);
});

test('a contested page that stops fighting and is then moved is marked normally again', () => {
  const clock = fakeClock();
  const tab = fakeTitle('Calm now', { clock });
  tab.setPosition(2);
  for (let i = 0; i < 40; i++) tab.fight();
  tab.fighting = false;
  tab.setPosition(3);
  for (let i = 0; i < 40; i++) tab.fight();
  assert.equal(tab.title, marked(3, 'Calm now'));
});

test('a page that rewrites its title once a second for a minute stays marked', () => {
  const clock = fakeClock();
  const tab = fakeTitle('0s', { clock });
  tab.fighting = false;
  tab.setPosition(1);
  for (let s = 1; s <= 60; s++) {
    tab.title = `${s}s`;
    tab.module.titleChanged();
    clock.time += 1000;
  }
  assert.equal(tab.title, marked(1, '60s'));
});

// Asking for the shortcut position races with pushes: the answer may have been
// worked out before a move whose push has already arrived.

test('an answer to a request is applied when no push arrived since the request', () => {
  const tab = fakeTitle('Docs');
  const answer = tab.module.requestPosition();
  answer(3, defaultMark(3));
  assert.equal(tab.title, marked(3, 'Docs'));
});

test('an answer that arrives after a newer push is ignored', () => {
  const tab = fakeTitle('Docs');
  const answer = tab.module.requestPosition();
  tab.setPosition(5);
  answer(2, defaultMark(2));
  assert.equal(tab.title, marked(5, 'Docs'));
});

test('a page restored from the back/forward cache after its tab moved takes the new position', () => {
  const tab = fakeTitle('Docs');
  tab.setPosition(2);
  const answer = tab.module.requestPosition();
  answer(6, defaultMark(6));
  assert.equal(tab.title, marked(6, 'Docs'));
});

test('an answer to an older request is ignored once a newer request was answered', () => {
  const tab = fakeTitle('Docs');
  const older = tab.module.requestPosition();
  const newer = tab.module.requestPosition();
  newer(4, defaultMark(4));
  older(1, defaultMark(1));
  assert.equal(tab.title, marked(4, 'Docs'));
});

test('a held position answer is ignored once the title module is stopped', () => {
  const tab = fakeTitle('Docs');
  const answer = tab.module.requestPosition();
  tab.module.stop();
  answer(4, defaultMark(4));
  assert.equal(tab.title, 'Docs');
  assert.deepEqual(tab.writes, []);
});

test('loading a marked tab puts it back on its own title', () => {
  const tab = fakeTitle('Docs');
  tab.setPosition(2);
  const writesBeforeLoading = tab.writes.length;
  tab.module.loading();
  assert.equal(tab.title, 'Docs');
  assert.deepEqual(tab.writes.slice(writesBeforeLoading), ['Docs']);
});

test('a full-load tab is held unmarked until loaded, then padded and marked', () => {
  const tab = fakeTitle('Docs');
  tab.module.loading();
  tab.setPosition(2);
  assert.equal(tab.title, 'Docs');
  assert.deepEqual(tab.writes, []);

  tab.module.loaded();
  assert.equal(tab.title, marked(2, 'Docs'));
  assert.deepEqual(tab.writes, [...paddingFor('Docs'), marked(2, 'Docs')]);
});

test('title changes during a full load do not contest the tab and the latest title is marked on load', () => {
  const tab = fakeTitle('0');
  tab.module.loading();
  tab.setPosition(4);
  for (let i = 1; i <= 20; i++) {
    tab.title = String(i);
    tab.module.titleChanged();
  }
  assert.equal(tab.title, '20');
  assert.deepEqual(tab.writes, []);

  tab.module.loaded();
  assert.equal(tab.title, marked(4, '20'));
  assert.deepEqual(tab.writes, [...paddingFor('20'), marked(4, '20')]);

  tab.title = '21';
  tab.module.titleChanged();
  assert.equal(tab.title, marked(4, '21'), 'the title changes while held did not contest the tab');
});

test('a full load whose load event never arrives is padded 10 s after DOMContentLoaded', () => {
  const tab = fakeTitle('Slow');
  tab.module.loading();
  tab.setPosition(1);
  tab.module.domContentLoaded();
  tab.timers.advance(9999);
  assert.equal(tab.title, 'Slow');
  assert.deepEqual(tab.writes, []);

  tab.timers.advance(1);
  assert.equal(tab.title, marked(1, 'Slow'));
  assert.deepEqual(tab.writes, [...paddingFor('Slow'), marked(1, 'Slow')]);
  const writes = tab.writes.length;
  tab.module.loaded();
  assert.equal(tab.writes.length, writes, 'load after the fallback pads nothing more');
});

test('a page with no title at load stays held, then is padded once its title arrives and settles', () => {
  const tab = fakeTitle('');
  tab.module.loading();
  tab.setPosition(1);
  tab.module.loaded();
  assert.deepEqual(tab.writes, []);

  tab.title = 'Late';
  tab.module.titleChanged();
  assert.equal(tab.title, 'Late');
  tab.timers.advance(499);
  assert.equal(tab.title, 'Late');

  tab.timers.advance(1);
  assert.equal(tab.title, marked(1, 'Late'));
  assert.deepEqual(tab.writes, [...paddingFor('Late'), marked(1, 'Late')]);
});

test('a page restored from cache with no title waits for a late title to settle before padding and marking', () => {
  const tab = fakeTitle('');
  tab.setPosition(1);
  tab.module.restored();
  assert.deepEqual(tab.writes, []);

  tab.title = 'Late';
  tab.module.titleChanged();
  assert.equal(tab.title, 'Late');
  tab.timers.advance(499);
  assert.equal(tab.title, 'Late');
  tab.timers.advance(1);
  assert.equal(tab.title, marked(1, 'Late'));
  assert.deepEqual(tab.writes, [...paddingFor('Late'), marked(1, 'Late')]);
});

test('a page that clears its title after padding and sets a new one is marked without padding again', () => {
  const tab = fakeTitle('A');
  tab.module.loading();
  tab.setPosition(1);
  tab.module.loaded();
  const writes = tab.writes.length;

  tab.title = '';
  tab.module.titleChanged();
  tab.title = 'B';
  tab.module.titleChanged();

  assert.equal(tab.title, marked(1, 'B'));
  assert.deepEqual(tab.writes.slice(writes), [marked(1, 'B')]);
});

test('a loaded page restored from cache with an unmarked title pads immediately and stays unmarked until its position arrives', () => {
  const tab = fakeTitle('Docs');
  tab.module.restored();
  assert.equal(tab.title, 'Docs');
  assert.deepEqual(tab.writes, paddingFor('Docs'));

  tab.setPosition(1);
  assert.equal(tab.title, marked(1, 'Docs'));
  assert.deepEqual(tab.writes, [...paddingFor('Docs'), marked(1, 'Docs')]);
});

test('a cache restore of a session-marked title keeps the mark through immediate padding', () => {
  const tab = fakeTitle(marked(2, 'Docs'));
  tab.module.restored();
  assert.equal(tab.title, marked(2, 'Docs'));
  assert.deepEqual(tab.writes, [...markedPaddingFor('Docs'), marked(2, 'Docs')]);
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
  tab.setPosition(1);
  const writes = tab.writes.length;

  tab.module.currentEntryChanged('push', { urlChanged: true, userActivated: false });
  assert.equal(tab.title, 'Docs', 'the URL changed, so the tab is unmarked at once');

  tab.timers.advance(499);
  assert.equal(tab.title, 'Docs');
  assert.deepEqual(tab.writes.slice(writes), ['Docs']);

  tab.timers.advance(1);
  assert.equal(tab.title, marked(1, 'Docs'));
  assert.deepEqual(tab.writes.slice(writes), ['Docs', ...paddingFor('Docs'), marked(1, 'Docs')]);
});


test('a page retitling itself while settling stays unmarked and restarts the quiet period', () => {
  pageRetitlesWhileSettling(markedSeam('Feed'));
});


test('a title that never settles is padded at the 2 s maximum', () => {
  titleNeverSettlesPadsAtMaximum(markedSeam('0'));
});


test('a plain replaceState keeps the mark and pads once the title has been quiet for 500 ms', () => {
  plainReplaceStateQuietPeriod(markedSeam('Feed'));
});


test('repeated plain replaceState calls pad at most once per 2 s window', () => {
  repeatedReplaceStatePadsAtMostOncePerWindow(markedSeam('Map'));
});


test('repeated plain replaceState calls keep the mark and start a fresh window after padding completes', () => {
  repeatedPlainReplaceStateFreshWindow(markedSeam('Map'));
});


test('a late title-committing navigation cancels pending padding and pads the new own title before marking', () => {
  lateTitleCommittingNavigation(markedSeam('Home'));
});


test('a late user-gesture navigation cancels pending padding and gets a fresh quiet period', () => {
  lateUserGestureNavigation(markedSeam('Home'));
});


test('a late title-committing navigation gets a fresh 2 s maximum from its own time', () => {
  lateNavigationFreshMaximum(markedSeam('0'));
});

test('a same-document navigation while awaiting a first title leaves the late-title rule in control', () => {
  const tab = fakeTitle('');
  tab.module.loading();
  tab.setPosition(1);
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
  assert.equal(tab.title, marked(1, 'Late'));
  assert.deepEqual(tab.writes, [...paddingFor('Late'), marked(1, 'Late')]);
});

// The pre-padding invariant: while a tab is not padded, no marked title is
// written. A plain replaceState keeps the displayed mark, but a new position
// or a page rewrite before the padding takes it off at once.


test('a new shortcut position during a plain replaceState window unmarks at once and marks only after padding', () => {
  newPositionDuringPlainReplaceState(markedSeam('Feed'));
});


test('a new mark for the same position during a plain replaceState window unmarks at once and marks only after padding', () => {
  newMarkDuringPlainReplaceState(markedSeam('Feed'));
});


test('a page that strips the mark during a plain replaceState window is not re-marked before padding', () => {
  pageStripsMarkDuringPlainReplaceState(markedSeam('Feed'));
});


test('a page that appends to the marked title during a plain replaceState window is unmarked before padding', () => {
  pageAppendsToMarkedTitleDuringPlainReplaceState(markedSeam('Feed'));
});


test('a null position during a plain replaceState window writes the own title and leaves the tab unmarked after padding', () => {
  nullPositionDuringPlainReplaceState(markedSeam('Feed'));
});

test('a state-only update (updateCurrentEntry) is not a navigation and is never padded', () => {
  const tab = fakeTitle('Map');
  tab.setPosition(1);
  const writes = tab.writes.length;

  tab.module.currentEntryChanged(null, { urlChanged: false, userActivated: false });
  tab.timers.advance(5000);

  assert.equal(tab.title, marked(1, 'Map'));
  assert.equal(tab.writes.length, writes);
});

test('a same-URL navigation made with a user gesture is unmarked at once', () => {
  const tab = fakeTitle('Map');
  tab.setPosition(1);
  const writes = tab.writes.length;

  tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: true });
  assert.equal(tab.title, 'Map');
  assert.deepEqual(tab.writes.slice(writes), ['Map']);
});

test('a same-document navigation during a full load leaves the tab held until the load pads it', () => {
  const tab = fakeTitle('');
  tab.module.loading();
  tab.setPosition(1);
  tab.title = 'App';
  tab.module.titleChanged();

  tab.module.currentEntryChanged('push', { urlChanged: true, userActivated: false });
  tab.timers.advance(3000);
  assert.equal(tab.title, 'App');
  assert.deepEqual(tab.writes, []);

  tab.module.loaded();
  assert.equal(tab.title, marked(1, 'App'));
  assert.deepEqual(tab.writes, [...paddingFor('App'), marked(1, 'App')]);
});

test('a stopped title clears its pending navigation timer and ignores later events', () => {
  const tab = fakeTitle('Feed');
  tab.setPosition(1);
  const writes = tab.writes.length;
  tab.module.currentEntryChanged('replace', { urlChanged: false, userActivated: false });
  tab.module.stop();

  tab.title = 'Feed - edited';
  tab.module.titleChanged();
  tab.setPosition(2);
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
  tab.setPosition(1);
  tab.module.domContentLoaded();
  tab.module.stop();
  tab.timers.advance(10000);

  assert.equal(tab.title, 'Slow');
  assert.deepEqual(tab.writes, []);
});
