'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const core = require('../core.js');

test('core loads as a classic script and exposes NumericTabsCore on the global', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'core.js'), 'utf8');
  const context = vm.createContext({});
  vm.runInContext(source, context);
  assert.equal(context.NumericTabsCore.markTitle('GitHub', 1), '¹ GitHub');
});

test('a window with 3 tabs gives shortcut positions 1, 2, 3', () => {
  assert.deepEqual(core.shortcutPositionsForWindow(3), [1, 2, 3]);
});

test('a window with 12 tabs marks 1-8, nothing for tabs 9-11, and 9 on the last tab', () => {
  assert.deepEqual(core.shortcutPositionsForWindow(12),
    [1, 2, 3, 4, 5, 6, 7, 8, null, null, null, 9]);
});

for (const [count, expected] of [
  [0, []],
  [1, [1]],
  [8, [1, 2, 3, 4, 5, 6, 7, 8]],
  [9, [1, 2, 3, 4, 5, 6, 7, 8, 9]],
  [10, [1, 2, 3, 4, 5, 6, 7, 8, null, 9]],
]) {
  test(`a window with ${count} tabs gives shortcut positions [${expected}]`, () => {
    assert.deepEqual(core.shortcutPositionsForWindow(count), expected);
  });
}

test('a tab with a shortcut position shows its mark before its own title', () => {
  assert.equal(core.markTitle('GitHub', 1), '¹ GitHub');
});

test('the last-tab mark and the non-contiguous superscripts render correctly', () => {
  assert.equal(core.markTitle('Docs', 3), '³ Docs');
  assert.equal(core.markTitle('Docs', 4), '⁴ Docs');
  assert.equal(core.markTitle('Mail', 9), '⁹ Mail');
});

test('a tab without a shortcut position shows its own title unchanged', () => {
  assert.equal(core.markTitle('GitHub', null), 'GitHub');
});

test('the own title of a marked title is the title without its mark', () => {
  assert.equal(core.ownTitleOf('¹ GitHub'), 'GitHub');
  assert.equal(core.ownTitleOf('⁹ (4) Slack'), '(4) Slack');
});

test('an unmarked title is its own title', () => {
  assert.equal(core.ownTitleOf('GitHub'), 'GitHub');
});

test('a title starting with a superscript digit but no following space is not marked', () => {
  assert.equal(core.ownTitleOf('²nd place'), '²nd place');
  assert.equal(core.ownTitleOf('¹'), '¹');
});

test('a superscript digit followed by two spaces loses only the mark', () => {
  assert.equal(core.ownTitleOf('¹  GitHub'), ' GitHub');
});

test('an empty title is its own title, and marks to just the mark', () => {
  assert.equal(core.ownTitleOf(''), '');
  assert.equal(core.markTitle('', 2), '² ');
  assert.equal(core.ownTitleOf(core.markTitle('', 2)), '');
  assert.equal(core.markTitle('', null), '');
});

test('marking an already-marked title never stacks marks', () => {
  assert.equal(core.markTitle('¹ GitHub', 1), '¹ GitHub');
  assert.equal(core.markTitle('¹ GitHub', 3), '³ GitHub');
  assert.equal(core.markTitle('¹ GitHub', null), 'GitHub');
});
