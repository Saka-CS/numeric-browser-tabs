'use strict';
// Shared fakes for the core's tests. Not a test file itself.
const { createTabMarker, ownTitleOf } = require('../core.js');

// A clock the test moves by hand, in milliseconds.
function fakeClock() {
  const clock = { time: 0 };
  clock.now = () => clock.time;
  return clock;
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

module.exports = { fakeClock, fakePage, recordRemarks };
