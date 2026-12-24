'use strict';
// Shared fakes for the core's tests. Not a test file itself.
const { createTabTitle, ownTitleOf } = require('../core.js');
const { defaultMark } = require('./title-helpers.js');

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

// A fake page title driven by one title module, with a fake clock and fake
// timers. `tab.module` is the module; `tab.title` is what the page shows;
// `tab.writes` records every write the module makes. `tab.setPosition` tells the
// module a shortcut position and its mark, the default style's unless given.
function fakeTitle(initialTitle, { clock = fakeClock(), timers = fakeTimers(clock) } = {}) {
  const tab = {
    title: initialTitle,
    writes: [],
    clock,
    timers,
    fighting: true,
  };
  tab.createTitle = () => createTabTitle({
    readTitle: () => tab.title,
    writeTitle: (title) => { tab.title = title; tab.writes.push(title); },
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
    now: clock.now,
  });
  tab.module = tab.createTitle();
  tab.setPosition = (position, mark = defaultMark(position)) =>
    tab.module.setPosition(position, mark);
  tab.fight = () => {
    if (tab.fighting) tab.title = ownTitleOf(tab.title);
    tab.module.titleChanged();
    clock.time += 50;
  };
  return tab;
}

// Records `count` re-marks on a contest tracker, 100 ms apart.
function recordRemarks(tracker, clock, count) {
  for (let i = 0; i < count; i++) {
    tracker.recordRemark();
    clock.time += 100;
  }
}

module.exports = { fakeClock, fakeTimers, fakeTitle, recordRemarks };
