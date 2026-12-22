'use strict';
// The page seam: the unmodified content script and core, run as classic
// scripts in an isolated context against a fake page and fake browser.
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage } = require('./page-seam.js');

const ZWSP = '\u200b';

// The 12-write history padding burst for "Docs": the own title alternating
// with the own title plus an invisible zero-width space, starting and ending
// on the own title.
const PADDING_DOCS = [
  `Docs${ZWSP}`, 'Docs', `Docs${ZWSP}`, 'Docs', `Docs${ZWSP}`, 'Docs',
  `Docs${ZWSP}`, 'Docs', `Docs${ZWSP}`, 'Docs', `Docs${ZWSP}`, 'Docs',
];

test('a loaded page with an unmarked title pads at once and stays unmarked until its position reply', () => {
  const { page, browser } = loadPage({ title: 'Docs' });

  assert.equal(page.title, 'Docs', 'the tab stays on its own title while the reply is held');
  assert.deepEqual(page.writes, PADDING_DOCS, 'history is padded before the position is known');
  assert.equal(browser.pendingReplies.length, 1, 'the script asked for its shortcut position');

  browser.releaseNext(1);

  assert.equal(page.title, '¹ Docs');
  assert.deepEqual(
    page.writes,
    [...PADDING_DOCS, '¹ Docs'],
    'the padding ends on the own title, then the mark follows',
  );
});
