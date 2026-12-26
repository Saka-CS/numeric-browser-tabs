'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { historyPaddingTitles } = require('../core.js');

const ZWSP = '\u200b';

test('padding changes the title the given number of times and ends on the own title', () => {
  assert.deepEqual(historyPaddingTitles('Docs', 4), [`Docs${ZWSP}`, 'Docs', `Docs${ZWSP}`, 'Docs']);
});

test('an own title that itself ends in a zero-width space is padded around, never altered', () => {
  assert.deepEqual(historyPaddingTitles(`A${ZWSP}`, 2), [`A${ZWSP}${ZWSP}`, `A${ZWSP}`]);
});

test('padding starting from a marked title takes the mark off first', () => {
  for (const mark of ['\u2063²\u2063 ', '\u2063[2]\u2063 ']) {
    assert.deepEqual(historyPaddingTitles(`${mark}Docs`, 2), ['Docs', `Docs${ZWSP}`, 'Docs']);
  }
});

test('a page with no title yet is not padded', () => {
  assert.deepEqual(historyPaddingTitles('', 4), []);
});

// History-padding behaviour through the content script is covered at the
// page seam in content-script.test.js; these are the pure title sequences.
