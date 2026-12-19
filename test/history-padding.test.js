'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { historyPaddingTitles, createHistoryPaddingController } = require('../core.js');
const { fakeClock, fakePage } = require('./fakes.js');

const ZWSP = '\u200b';

test('padding changes the title the given number of times and ends on the own title', () => {
  assert.deepEqual(historyPaddingTitles('Docs', 4), [`Docs${ZWSP}`, 'Docs', `Docs${ZWSP}`, 'Docs']);
});

test('an own title that itself ends in a zero-width space is padded around, never altered', () => {
  assert.deepEqual(historyPaddingTitles(`A${ZWSP}`, 2), [`A${ZWSP}${ZWSP}`, `A${ZWSP}`]);
});

test('padding starting from a marked title takes the mark off first', () => {
  assert.deepEqual(historyPaddingTitles('² Docs', 2), ['Docs', `Docs${ZWSP}`, 'Docs']);
});

test('a page with no title yet is not padded', () => {
  assert.deepEqual(historyPaddingTitles('', 4), []);
});

// Timers driven by the fake clock: advance(ms) fires every timer that falls
// due, in order.
function fakeTimers(clock) {
  let nextId = 1;
  const pending = new Map();
  return {
    setTimer(fn, ms) {
      const id = nextId++;
      pending.set(id, { fn, at: clock.time + ms });
      return id;
    },
    clearTimer(id) {
      pending.delete(id);
    },
    advance(ms) {
      const end = clock.time + ms;
      for (;;) {
        let due = null;
        for (const [id, timer] of pending) {
          if (timer.at <= end && (due === null || timer.at < pending.get(due).at)) due = id;
        }
        if (due === null) break;
        const { fn, at } = pending.get(due);
        pending.delete(due);
        clock.time = at;
        fn();
      }
      clock.time = end;
    },
  };
}

// A page with a marker and a history padding controller, at shortcut
// position 1. page.retitle() is the page setting its own title, seen by the
// observer.
function setUp(title) {
  const clock = fakeClock();
  const timers = fakeTimers(clock);
  const page = fakePage(title, { clock });
  const controller = createHistoryPaddingController({
    marker: page.marker,
    readTitle: () => page.title,
    writeTitle: (t) => { page.title = t; page.writes.push(t); },
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    now: clock.now,
  });
  page.retitle = (t) => {
    page.title = t;
    controller.titleChanged();
  };
  return { page, controller, timers };
}

// The padding burst the controller writes from the title the tab shows.
const padded = (title) => historyPaddingTitles(title, 12);

// What the glue reports with a same-document navigation.
const NEW_URL = { urlChanged: true, userActivated: false };
const SAME_URL = { urlChanged: false, userActivated: false };

test('a full load is held unmarked until it has loaded, then padded and marked', () => {
  const { page, controller } = setUp('');
  controller.loading();
  page.marker.setPosition(1);
  page.retitle('Docs');
  page.retitle('Docs - Home');
  assert.equal(page.title, 'Docs - Home');
  assert.deepEqual(page.writes, []);
  controller.loaded();
  assert.deepEqual(page.writes, [...padded('Docs - Home'), '¹ Docs - Home']);
});

test('a full load whose load event never comes is padded 10 s after DOMContentLoaded', () => {
  const { page, controller, timers } = setUp('');
  controller.loading();
  page.marker.setPosition(1);
  page.retitle('Slow');
  controller.domContentLoaded();
  timers.advance(9999);
  assert.equal(page.title, 'Slow');
  timers.advance(1);
  assert.equal(page.title, '¹ Slow');
  const writes = page.writes.length;
  controller.loaded();
  assert.equal(page.writes.length, writes, 'load after the fallback pads nothing more');
});

test('a page with no title at load stays held, then is padded once its title arrives and settles', () => {
  const { page, controller, timers } = setUp('');
  controller.loading();
  page.marker.setPosition(1);
  controller.loaded();
  assert.deepEqual(page.writes, []);
  page.retitle('Late');
  assert.equal(page.title, 'Late');
  timers.advance(500);
  assert.deepEqual(page.writes, [...padded('Late'), '¹ Late']);
});

test('a page that clears its title after padding and sets a new one is marked without padding again', () => {
  const { page, controller } = setUp('');
  controller.loading();
  page.marker.setPosition(1);
  page.retitle('A');
  controller.loaded();
  const writes = page.writes.length;
  page.retitle('');
  page.retitle('B');
  assert.deepEqual(page.writes.slice(writes), ['¹ B']);
});

test('a same-URL navigation without a user gesture keeps the mark, and pads once the title has been quiet for 500 ms', () => {
  const { page, controller, timers } = setUp('Feed');
  controller.restored();
  page.marker.setPosition(1);
  const writes = page.writes.length;
  controller.currentEntryChanged('replace', SAME_URL);
  timers.advance(499);
  assert.equal(page.title, '¹ Feed');
  assert.equal(page.writes.length, writes);
  timers.advance(1);
  assert.deepEqual(page.writes.slice(writes), [...padded('¹ Feed'), '¹ Feed']);
});

test('a page retitling itself after a same-document navigation is held unmarked until padded with the new title', () => {
  const { page, controller, timers } = setUp('Feed');
  controller.restored();
  page.marker.setPosition(1);
  const writes = page.writes.length;
  controller.currentEntryChanged('push', SAME_URL);
  page.retitle('Post');
  assert.equal(page.title, 'Post');
  timers.advance(300);
  page.retitle('Post - Comments');
  timers.advance(499);
  assert.equal(page.title, 'Post - Comments');
  timers.advance(1);
  assert.deepEqual(page.writes.slice(writes), [...padded('Post - Comments'), '¹ Post - Comments']);
});

// Chromium writes the tab's title into history when a same-document
// navigation commits, unless it keeps the URL and had no user gesture. The
// tab is unmarked at once, so leaving before the padding leaves no mark.
test('a same-document navigation to a new URL (a hash link) is unmarked at once and marked again once padded', () => {
  const { page, controller, timers } = setUp('Guide');
  controller.restored();
  page.marker.setPosition(1);
  const writes = page.writes.length;
  controller.currentEntryChanged('push', NEW_URL);
  assert.equal(page.title, 'Guide');
  timers.advance(499);
  assert.equal(page.title, 'Guide');
  timers.advance(1);
  assert.deepEqual(page.writes.slice(writes), ['Guide', ...padded('Guide'), '¹ Guide']);
});

test('a same-URL navigation made with a user gesture is unmarked at once too', () => {
  const { page, controller } = setUp('Map');
  controller.restored();
  page.marker.setPosition(1);
  controller.currentEntryChanged('replace', { urlChanged: false, userActivated: true });
  assert.equal(page.title, 'Map');
});

test('a new-URL navigation while a same-URL one is settling unmarks the tab', () => {
  const { page, controller, timers } = setUp('Map');
  controller.restored();
  page.marker.setPosition(1);
  controller.currentEntryChanged('replace', SAME_URL);
  timers.advance(200);
  assert.equal(page.title, '¹ Map');
  controller.currentEntryChanged('push', NEW_URL);
  assert.equal(page.title, 'Map');
  timers.advance(500);
  assert.equal(page.title, '¹ Map');
});

test('a title that never settles after a same-document navigation is padded after 2 s', () => {
  const { page, controller, timers } = setUp('0');
  controller.restored();
  page.marker.setPosition(1);
  controller.currentEntryChanged('push', NEW_URL);
  for (let i = 1; i <= 19; i++) {
    timers.advance(100);
    page.retitle(String(i));
  }
  timers.advance(99);
  assert.equal(page.title, '19');
  timers.advance(1);
  assert.equal(page.title, '¹ 19');
});

test('repeated replaceState calls never take the mark off and pad at most once per 2 s', () => {
  const { page, controller, timers } = setUp('Map');
  controller.restored();
  page.marker.setPosition(1);
  const writes = page.writes.length;
  for (let i = 0; i < 40; i++) {
    controller.currentEntryChanged('replace', SAME_URL);
    timers.advance(100);
    assert.equal(page.title, '¹ Map');
  }
  const bursts = page.writes.slice(writes).filter((t) => t === '¹ Map').length;
  assert.equal(bursts, 2);
});

test('a state-only update (updateCurrentEntry) is not a navigation and is never padded', () => {
  const { page, controller, timers } = setUp('Map');
  controller.restored();
  page.marker.setPosition(1);
  const writes = page.writes.length;
  controller.currentEntryChanged(null, SAME_URL);
  timers.advance(5000);
  assert.equal(page.writes.length, writes);
});

test('a same-document navigation during a full load leaves the tab held until the load pads it', () => {
  const { page, controller, timers } = setUp('');
  controller.loading();
  page.marker.setPosition(1);
  page.retitle('App');
  controller.currentEntryChanged('push', NEW_URL);
  timers.advance(3000);
  assert.equal(page.title, 'App');
  controller.loaded();
  assert.deepEqual(page.writes, [...padded('App'), '¹ App']);
});

test('a page restored from the back/forward cache, or re-injected into, is padded at once without first losing its mark', () => {
  const { page, controller } = setUp('¹ Docs');
  page.marker.setPosition(1);
  controller.restored();
  assert.deepEqual(page.writes, [...padded('¹ Docs'), '¹ Docs']);
});

test('a stopped controller pads nothing more', () => {
  const { page, controller, timers } = setUp('Feed');
  controller.restored();
  page.marker.setPosition(1);
  controller.currentEntryChanged('push', NEW_URL);
  const writes = page.writes.length;
  controller.stop();
  timers.advance(5000);
  assert.equal(page.writes.length, writes);
});
