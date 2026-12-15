'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHistoryPadding } = require('../core.js');

const ZWSP = '​';

// Runs a padding to the end against a title the page never touches, returning
// every title it writes.
function pad(title, changes) {
  const padding = createHistoryPadding({ changes });
  const writes = [];
  for (let next; (next = padding.next(title)) !== null;) {
    title = next;
    writes.push(next);
  }
  return writes;
}

test('padding changes the title the given number of times and ends on the own title', () => {
  assert.deepEqual(pad('Docs', 4), [`Docs${ZWSP}`, 'Docs', `Docs${ZWSP}`, 'Docs']);
});

test('an own title that itself ends in a zero-width space is padded around, never altered', () => {
  assert.deepEqual(pad(`A${ZWSP}`, 2), [`A${ZWSP}${ZWSP}`, `A${ZWSP}`]);
});

test('a page that retitles itself during padding has its new title padded, not overwritten', () => {
  const padding = createHistoryPadding({ changes: 4 });
  let title = 'Inbox';
  title = padding.next(title); // Inbox + ZWSP
  title = padding.next(title); // Inbox
  title = '(1) Inbox'; // the page sets a new title
  const rest = [];
  for (let next; (next = padding.next(title)) !== null;) rest.push(title = next);
  assert.deepEqual(rest, [`(1) Inbox${ZWSP}`, '(1) Inbox']);
});

test('padding starting from a marked title takes the mark off first', () => {
  assert.deepEqual(pad('² Docs', 2), ['Docs', `Docs${ZWSP}`, 'Docs']);
});

test('a page with no title yet is not padded', () => {
  assert.deepEqual(pad('', 4), []);
});

test('abandoning a padding midway gives back the own title to restore', () => {
  const padding = createHistoryPadding({ changes: 4 });
  const title = padding.next('Docs'); // Docs + ZWSP
  assert.equal(padding.abandon(title), 'Docs');
});

test('abandoning a padding after the page retitled itself leaves the page title alone', () => {
  const padding = createHistoryPadding({ changes: 4 });
  padding.next('Docs');
  assert.equal(padding.abandon('Settings'), null);
});
