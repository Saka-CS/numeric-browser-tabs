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

// Pushes: which tabs of a window need their shortcut position sent, given the
// window's tab ids in order and the position last pushed to each tab.

test('a window whose tabs were never pushed gets every shortcut position pushed', () => {
  assert.deepEqual(core.shortcutPositionPushes(['a', 'b', 'c'], new Map()),
    [['a', 1], ['b', 2], ['c', 3]]);
});

test('opening a tab in the middle pushes the new tab and shifts every later mark up by one', () => {
  const pushed = new Map([['a', 1], ['b', 2], ['c', 3]]);
  assert.deepEqual(core.shortcutPositionPushes(['a', 'new', 'b', 'c'], pushed),
    [['new', 2], ['b', 3], ['c', 4]]);
});

test('closing a tab shifts every later mark down by one', () => {
  const pushed = new Map([['a', 1], ['b', 2], ['c', 3], ['d', 4]]);
  assert.deepEqual(core.shortcutPositionPushes(['a', 'c', 'd'], pushed),
    [['c', 2], ['d', 3]]);
});

test('moving a tab within a window pushes every tab whose position changed', () => {
  const pushed = new Map([['a', 1], ['b', 2], ['c', 3], ['d', 4], ['e', 5]]);
  assert.deepEqual(core.shortcutPositionPushes(['a', 'd', 'b', 'c', 'e'], pushed),
    [['d', 2], ['b', 3], ['c', 4]]);
});

test('a tab dragged out into a new window becomes 1', () => {
  const pushed = new Map([['moved', 3]]);
  assert.deepEqual(core.shortcutPositionPushes(['moved'], pushed), [['moved', 1]]);
});

test('a tab moved from position 1 to 12 of a 13-tab window loses its mark; the last tab keeps 9', () => {
  const before = ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10', 't11', 't12', 't13'];
  const pushed = new Map(before.map((id, index) =>
    [id, [1, 2, 3, 4, 5, 6, 7, 8, null, null, null, null, 9][index]]));
  const after = ['t2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10', 't11', 't12', 't1', 't13'];
  assert.deepEqual(core.shortcutPositionPushes(after, pushed), [
    ['t2', 1], ['t3', 2], ['t4', 3], ['t5', 4], ['t6', 5], ['t7', 6], ['t8', 7], ['t9', 8],
    ['t1', null],
  ]);
});

test('growing a window from 8 to 9 tabs gives the last tab 9; shrinking back restores its ordinary mark', () => {
  const eight = new Map([['a', 1], ['b', 2], ['c', 3], ['d', 4], ['e', 5], ['f', 6], ['g', 7], ['h', 8]]);
  const nine = ['new', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  assert.deepEqual(core.shortcutPositionPushes(nine, eight), [
    ['new', 1], ['a', 2], ['b', 3], ['c', 4], ['d', 5], ['e', 6], ['f', 7], ['g', 8], ['h', 9],
  ]);

  const pushedAtNine = new Map(nine.map((id, index) => [id, index + 1]));
  assert.deepEqual(
    core.shortcutPositionPushes(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'], pushedAtNine),
    [['a', 1], ['b', 2], ['c', 3], ['d', 4], ['e', 5], ['f', 6], ['g', 7], ['h', 8]],
  );
});

test('a tab without a mark that stays without one is not pushed again', () => {
  const ids = ['t1', 't2', 't3', 't4', 't5', 't6', 't7', 't8', 't9', 't10', 't11'];
  const pushed = new Map(ids.map((id, index) =>
    [id, [1, 2, 3, 4, 5, 6, 7, 8, null, null, 9][index]]));
  assert.deepEqual(core.shortcutPositionPushes([...ids, 't12'], pushed),
    [['t11', null], ['t12', 9]]);
});
