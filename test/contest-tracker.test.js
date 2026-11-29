'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createContestTracker } = require('../core.js');
const { fakeClock, recordRemarks } = require('./fakes.js');

test('10 re-marks within 2 seconds do not make a tab contested', () => {
  const clock = fakeClock();
  const tracker = createContestTracker({ now: clock.now });
  recordRemarks(tracker, clock, 10);
  assert.equal(tracker.isContested(), false);
});

test('11 re-marks within 2 seconds make a tab contested', () => {
  const clock = fakeClock();
  const tracker = createContestTracker({ now: clock.now });
  recordRemarks(tracker, clock, 11);
  assert.equal(tracker.isContested(), true);
});

test('a page that rewrites its title once a second is never contested', () => {
  const clock = fakeClock();
  const tracker = createContestTracker({ now: clock.now });
  for (let i = 0; i < 60; i++) {
    tracker.recordRemark();
    clock.time += 1000;
  }
  assert.equal(tracker.isContested(), false);
});

test('11 re-marks spread over 3 seconds do not make a tab contested', () => {
  const clock = fakeClock();
  const tracker = createContestTracker({ now: clock.now });
  for (let i = 0; i < 11; i++) {
    tracker.recordRemark();
    clock.time += 300;
  }
  assert.equal(tracker.isContested(), false);
});

function contestedTracker(clock) {
  const tracker = createContestTracker({ now: clock.now });
  recordRemarks(tracker, clock, 11);
  return tracker;
}

test('a contested tab stays contested after the page goes quiet', () => {
  const clock = fakeClock();
  const tracker = contestedTracker(clock);
  clock.time += 60000;
  assert.equal(tracker.isContested(), true);
});

test('after a reset a contested tab is no longer contested, and becomes so again if the fight resumes', () => {
  const clock = fakeClock();
  const tracker = contestedTracker(clock);
  tracker.reset();
  assert.equal(tracker.isContested(), false);
  for (let i = 0; i < 10; i++) tracker.recordRemark();
  assert.equal(tracker.isContested(), false);
  tracker.recordRemark();
  assert.equal(tracker.isContested(), true);
});
