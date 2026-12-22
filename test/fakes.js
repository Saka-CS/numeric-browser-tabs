'use strict';
// Shared fakes for the core's tests. Not a test file itself.
const { createTabMarker, ownTitleOf } = require('../core.js');

// A clock the test moves by hand, in milliseconds.
function fakeClock() {
  const clock = { time: 0 };
  clock.now = () => clock.time;
  return clock;
}

// Timers driven by the fake clock: advance(ms) fires every timer that falls
// due, in order. The glue supplies these as setTimeout/clearTimeout.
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

// A stand-in for the page's document.title, recording every write a marker
// makes. page.addMarker() adds another marker on the same page (the content
// script injected more than once). page.fight() is one round of a page that
// undoes the mark straight after every write, as a contested tab's page does:
// while page.fighting, the page strips the mark, the observer reports it, and
// 50 ms pass.
function fakePage(initialTitle, { clock = fakeClock() } = {}) {
  const page = { title: initialTitle, writes: [], fighting: true };
  page.addMarker = () => createTabMarker({
    readTitle: () => page.title,
    writeTitle: (title) => { page.title = title; page.writes.push(title); },
    now: clock.now,
  });
  page.marker = page.addMarker();
  page.fight = () => {
    if (page.fighting) page.title = ownTitleOf(page.title);
    page.marker.titleChanged();
    clock.time += 50;
  };
  return page;
}

// Records `count` re-marks on a contest tracker, 100 ms apart.
function recordRemarks(tracker, clock, count) {
  for (let i = 0; i < count; i++) {
    tracker.recordRemark();
    clock.time += 100;
  }
}

module.exports = { fakeClock, fakeTimers, fakePage, recordRemarks };
