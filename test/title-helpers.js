'use strict';
// Shared title expectations and write-sequence scenarios for the two title
// seams: the createTabTitle factory public interface (test/tab-title.test.js)
// and the real content script against the fake page (test/content-script.test.js).
// Each scenario starts from a loaded tab with shortcut position 1 known and
// displaying its mark. Not a test file itself.
const assert = require('node:assert/strict');

const ZWSP = '\u200b';

// The mark each shortcut position gets in the default style, as the background
// sends it: the circled digit inside the signature, then one space. Spelled out
// here rather than taken from the core.
const CIRCLED_DIGITS = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨'];
const signed = (text) => `\u2063${text}\u2063 `;
const defaultMark = (position) => (position === null ? null : signed(CIRCLED_DIGITS[position - 1]));
const marked = (position, own) => defaultMark(position) + own;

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

function plainReplaceStateQuietPeriod(seam) {
  const writes = seam.writes().length;

  seam.navigate('replace', { urlChanged: false, userActivated: false });
  seam.advance(499);
  assert.equal(seam.title(), marked(1, 'Feed'));
  assert.equal(seam.writes().length, writes);

  seam.advance(1);
  assert.equal(seam.title(), marked(1, 'Feed'));
  assert.deepEqual(seam.writes().slice(writes), [...markedPaddingFor('Feed'), marked(1, 'Feed')]);
}

function repeatedReplaceStatePadsAtMostOncePerWindow(seam) {
  const writes = seam.writes().length;

  for (let i = 0; i < 40; i++) {
    seam.navigate('replace', { urlChanged: false, userActivated: false });
    seam.advance(100);
    assert.equal(seam.title(), marked(1, 'Map'));
  }

  const bursts = seam.writes().slice(writes).filter((title) => title === marked(1, 'Map')).length;
  assert.equal(bursts, 2);
}

function repeatedPlainReplaceStateFreshWindow(seam) {
  const writes = seam.writes().length;

  for (let i = 0; i < 19; i++) {
    seam.navigate('replace', { urlChanged: false, userActivated: false });
    assert.equal(seam.title(), marked(1, 'Map'), 'the mark stays while nothing needs writing');
    seam.advance(100);
    assert.equal(seam.title(), marked(1, 'Map'));
  }
  assert.equal(seam.time(), 1900);
  assert.deepEqual(seam.writes().slice(writes), [], 'no writes before padding is due');

  seam.navigate('replace', { urlChanged: false, userActivated: false });
  seam.advance(100); // t=2000, the first 2 s window ends
  assert.equal(seam.title(), marked(1, 'Map'));
  assert.deepEqual(
    seam.writes().slice(writes),
    [...markedPaddingFor('Map'), marked(1, 'Map')],
    'one padding burst ends the window',
  );

  seam.navigate('replace', { urlChanged: false, userActivated: false });
  seam.advance(499);
  assert.equal(seam.title(), marked(1, 'Map'));
  assert.deepEqual(
    seam.writes().slice(writes),
    [...markedPaddingFor('Map'), marked(1, 'Map')],
    'no burst before the fresh window has been quiet for 500 ms',
  );
  seam.advance(1);
  assert.equal(seam.title(), marked(1, 'Map'));
  assert.deepEqual(
    seam.writes().slice(writes),
    [...markedPaddingFor('Map'), marked(1, 'Map'), ...markedPaddingFor('Map'), marked(1, 'Map')],
    'the next padding burst starts a fresh window',
  );
}

function pageRetitlesWhileSettling(seam) {
  const writes = seam.writes().length;

  seam.navigate('push', { urlChanged: true, userActivated: false });
  assert.equal(seam.title(), 'Feed');

  seam.rewriteTitle('Post');
  assert.equal(seam.title(), 'Post', 'the page changed its own title, so the tab is held unmarked');

  seam.advance(300);
  seam.rewriteTitle('Post - Comments');
  seam.advance(499);
  assert.equal(seam.title(), 'Post - Comments', 'the quiet period restarted for the new title');

  seam.advance(1);
  assert.equal(seam.title(), marked(1, 'Post - Comments'));
  assert.deepEqual(
    seam.writes().slice(writes),
    ['Feed', ...paddingFor('Post - Comments'), marked(1, 'Post - Comments')],
  );
}

function titleNeverSettlesPadsAtMaximum(seam) {
  const writes = seam.writes().length;

  seam.navigate('push', { urlChanged: true, userActivated: false });
  assert.equal(seam.title(), '0');

  for (let i = 1; i <= 19; i++) {
    seam.advance(100);
    seam.rewriteTitle(String(i));
  }

  seam.advance(99);
  assert.equal(seam.title(), '19', 'the title is still held before the 2 s maximum');
  assert.deepEqual(seam.writes().slice(writes), ['0'], 'only the unmark write happened before padding');

  seam.advance(1);
  assert.equal(seam.title(), marked(1, '19'));
  assert.deepEqual(seam.writes().slice(writes), ['0', ...paddingFor('19'), marked(1, '19')]);
}

function lateTitleCommittingNavigation(seam) {
  const writes = seam.writes().length;

  seam.navigate('push', { urlChanged: true, userActivated: false });
  assert.equal(seam.title(), 'Home');
  for (let elapsed = 0; elapsed < 1600; elapsed += 400) {
    seam.advance(400);
    seam.navigate('replace', { urlChanged: false, userActivated: false });
  }
  seam.advance(200); // t=1800, the first window's deadline was t=2000
  assert.equal(seam.title(), 'Home');
  assert.deepEqual(seam.writes().slice(writes), ['Home']);

  seam.navigate('push', { urlChanged: true, userActivated: false });
  assert.equal(seam.title(), 'Home');
  assert.deepEqual(seam.writes().slice(writes), ['Home']);

  seam.advance(200); // t=2000, past the old deadline
  assert.equal(seam.title(), 'Home', 'the old deadline does not pad the previous own title');
  assert.deepEqual(seam.writes().slice(writes), ['Home'], 'no padding for the previous URL');

  seam.advance(50); // t=2050
  seam.rewriteTitle('New');
  assert.equal(seam.title(), 'New');
  assert.deepEqual(seam.writes().slice(writes), ['Home']);

  seam.advance(499); // t=2549
  assert.equal(seam.title(), 'New');
  assert.deepEqual(seam.writes().slice(writes), ['Home'], 'the new own title is not marked before padding');

  seam.advance(1); // t=2550
  assert.equal(seam.title(), marked(1, 'New'));
  assert.deepEqual(seam.writes().slice(writes), ['Home', ...paddingFor('New'), marked(1, 'New')]);
}

function lateUserGestureNavigation(seam) {
  const writes = seam.writes().length;

  seam.navigate('push', { urlChanged: true, userActivated: false });
  for (let elapsed = 0; elapsed < 1600; elapsed += 400) {
    seam.advance(400);
    seam.navigate('replace', { urlChanged: false, userActivated: false });
  }
  seam.advance(200); // t=1800
  assert.deepEqual(seam.writes().slice(writes), ['Home']);

  seam.navigate('replace', { urlChanged: false, userActivated: true });
  assert.equal(seam.title(), 'Home');
  assert.deepEqual(seam.writes().slice(writes), ['Home']);

  seam.advance(300); // t=2100, past the old deadline
  assert.equal(seam.title(), 'Home', 'the old deadline does not pad the previous own title');
  assert.deepEqual(seam.writes().slice(writes), ['Home']);

  seam.advance(199); // t=2299
  assert.equal(seam.title(), 'Home');
  seam.advance(1); // t=2300
  assert.equal(seam.title(), marked(1, 'Home'));
  assert.deepEqual(seam.writes().slice(writes), ['Home', ...paddingFor('Home'), marked(1, 'Home')]);
}

function lateNavigationFreshMaximum(seam) {
  const writes = seam.writes().length;

  seam.navigate('push', { urlChanged: true, userActivated: false });
  for (let elapsed = 0; elapsed < 1600; elapsed += 400) {
    seam.advance(400);
    seam.navigate('replace', { urlChanged: false, userActivated: false });
  }
  seam.advance(200); // t=1800
  assert.equal(seam.title(), '0');
  assert.deepEqual(seam.writes().slice(writes), ['0']);

  seam.navigate('push', { urlChanged: true, userActivated: false });
  for (let i = 1; i <= 6; i++) {
    seam.advance(300);
    seam.rewriteTitle(String(i));
  }
  // t=3600, 1800 ms after the late navigation.
  seam.advance(199); // t=3799
  assert.equal(seam.title(), '6', 'still held just before the fresh 2 s maximum');
  assert.deepEqual(seam.writes().slice(writes), ['0']);

  seam.advance(1); // t=3800
  assert.equal(seam.title(), marked(1, '6'));
  assert.deepEqual(seam.writes().slice(writes), ['0', ...paddingFor('6'), marked(1, '6')]);
}

function newMarkDuringPlainReplaceState(seam) {
  const writes = seam.writes().length;

  seam.navigate('replace', { urlChanged: false, userActivated: false });
  seam.advance(200);
  seam.setPosition(1, signed('1.'));
  assert.equal(seam.title(), 'Feed', 'the new mark takes the old one off at once');
  assert.deepEqual(seam.writes().slice(writes), ['Feed'], 'no marked title is written before padding');

  seam.advance(300);
  assert.equal(seam.title(), `${signed('1.')}Feed`);
  assert.deepEqual(
    seam.writes().slice(writes),
    ['Feed', ...paddingFor('Feed'), `${signed('1.')}Feed`],
  );
}

function newPositionDuringPlainReplaceState(seam) {
  const writes = seam.writes().length;

  seam.navigate('replace', { urlChanged: false, userActivated: false });
  seam.advance(200);
  assert.equal(seam.title(), marked(1, 'Feed'), 'the mark stays while nothing needs writing');

  seam.setPosition(3);
  assert.equal(seam.title(), 'Feed', 'the new position takes the mark off at once');
  assert.deepEqual(seam.writes().slice(writes), ['Feed'], 'no marked title is written before padding');

  seam.advance(299);
  assert.equal(seam.title(), 'Feed');
  assert.deepEqual(seam.writes().slice(writes), ['Feed']);

  seam.advance(1);
  assert.equal(seam.title(), marked(3, 'Feed'), 'the latest position is marked once padding is done');
  assert.deepEqual(seam.writes().slice(writes), ['Feed', ...paddingFor('Feed'), marked(3, 'Feed')]);
}

function pageStripsMarkDuringPlainReplaceState(seam) {
  const writes = seam.writes().length;

  seam.navigate('replace', { urlChanged: false, userActivated: false });
  seam.rewriteTitle('Feed');
  assert.equal(seam.title(), 'Feed', "the page's own unmarked title is left alone");
  assert.deepEqual(seam.writes().slice(writes), [], 'no marked title is written before padding');

  seam.advance(500);
  assert.equal(seam.title(), marked(1, 'Feed'));
  assert.deepEqual(seam.writes().slice(writes), [...paddingFor('Feed'), marked(1, 'Feed')]);
}

function pageAppendsToMarkedTitleDuringPlainReplaceState(seam) {
  const writes = seam.writes().length;

  seam.navigate('replace', { urlChanged: false, userActivated: false });
  seam.rewriteTitle(marked(1, 'Feed •'));
  assert.equal(seam.title(), 'Feed •', 'the mark comes off before padding');
  assert.deepEqual(seam.writes().slice(writes), ['Feed •']);

  seam.advance(500);
  assert.equal(seam.title(), marked(1, 'Feed •'));
  assert.deepEqual(seam.writes().slice(writes), ['Feed •', ...paddingFor('Feed •'), marked(1, 'Feed •')]);
}

function nullPositionDuringPlainReplaceState(seam) {
  const writes = seam.writes().length;

  seam.navigate('replace', { urlChanged: false, userActivated: false });
  seam.advance(200);
  seam.setPosition(null);
  assert.equal(seam.title(), 'Feed', 'the seeded mark comes off at once');
  assert.deepEqual(seam.writes().slice(writes), ['Feed']);

  seam.advance(300);
  assert.equal(seam.title(), 'Feed', 'the tab stays unmarked after padding');
  assert.deepEqual(seam.writes().slice(writes), ['Feed', ...paddingFor('Feed')]);
}

module.exports = {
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
};
