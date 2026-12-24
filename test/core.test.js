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
  assert.equal(context.NumericTabsCore.ownTitleOf('¹ GitHub'), 'GitHub');
});

test('core exposes createTabTitle and no longer exports the split title modules', () => {
  assert.equal(typeof core.createTabTitle, 'function');
  assert.equal(core.createTabMarker, undefined);
  assert.equal(core.createHistoryPaddingController, undefined);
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

// The Signature, spelled out here rather than taken from the core: an
// invisible separator on each side of the mark's text (ADR-0002).
const S = '\u2063';

// The texts the style in use gives the shortcut positions 1-9, in a window of 9.
function textsInUse(settings) {
  const { textForTab } = core.markStyleInUse(settings);
  return Array.from({ length: 9 }, (_, i) => textForTab({ number: i + 1, position: i + 1, isLast: i === 8 }));
}

test('the default style gives each shortcut position its circled digit, signed and followed by one space', () => {
  const texts = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨'];
  assert.deepEqual(
    texts.map((_, i) => core.markFor(textsInUse({}), i + 1)),
    texts.map((text) => `\u2063${text}\u2063 `),
  );
});

// The five presets, spelled out from the spec, by the id saved for each.
const PRESETS = {
  circled: ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨'],
  superscript: ['¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'],
  plain: ['1', '2', '3', '4', '5', '6', '7', '8', '9'],
  dotted: ['1.', '2.', '3.', '4.', '5.', '6.', '7.', '8.', '9.'],
  bracketed: ['[1]', '[2]', '[3]', '[4]', '[5]', '[6]', '[7]', '[8]', '[9]'],
};

test('the presets are offered in order, each with a name and its nine texts', () => {
  assert.deepEqual(
    core.PRESET_MARK_STYLES.map(({ id, name, texts }) => [id, name, texts]),
    [
      ['circled', 'Circled', PRESETS.circled],
      ['superscript', 'Superscript', PRESETS.superscript],
      ['plain', 'Plain', PRESETS.plain],
      ['dotted', 'Dotted', PRESETS.dotted],
      ['bracketed', 'Bracketed', PRESETS.bracketed],
    ],
  );
});

test('the saved settings name the mark style in use', () => {
  for (const [id, texts] of Object.entries(PRESETS)) {
    assert.equal(core.markStyleInUse({ markStyle: id }).id, id);
    assert.deepEqual(textsInUse({ markStyle: id }), texts);
  }
});

// Spelled out, at the edges of Unicode's ranges of circled numbers.
const PRESET_TEXTS_BY_NUMBER = {
  circled: { 1: '①', 9: '⑨', 10: '⑩', 12: '⑫', 20: '⑳', 21: '㉑', 35: '㉟', 36: '㊱', 50: '㊿', 51: '51', 100: '100' },
  superscript: { 1: '¹', 9: '⁹', 10: '¹⁰', 12: '¹²', 20: '²⁰', 21: '²¹', 35: '³⁵', 36: '³⁶', 50: '⁵⁰', 51: '⁵¹', 100: '¹⁰⁰' },
  plain: { 1: '1', 9: '9', 10: '10', 12: '12', 20: '20', 21: '21', 35: '35', 36: '36', 50: '50', 51: '51', 100: '100' },
  dotted: { 1: '1.', 9: '9.', 10: '10.', 12: '12.', 20: '20.', 21: '21.', 35: '35.', 36: '36.', 50: '50.', 51: '51.', 100: '100.' },
  bracketed: { 1: '[1]', 9: '[9]', 10: '[10]', 12: '[12]', 20: '[20]', 21: '[21]', 35: '[35]', 36: '[36]', 50: '[50]', 51: '[51]', 100: '[100]' },
};

for (const [id, texts] of Object.entries(PRESET_TEXTS_BY_NUMBER)) {
  test(`the ${id} preset has a text for any tab number`, () => {
    const { textForTab } = core.markStyleInUse({ markStyle: id, markEveryTab: true });
    for (const [number, text] of Object.entries(texts)) {
      assert.equal(textForTab({ number: Number(number), position: null, isLast: false }), text, `tab ${number}`);
    }
  });
}

test('missing or invalid saved settings give the circled style', () => {
  const broken = [undefined, null, {}, { markStyle: null }, { markStyle: 3 }, { markStyle: 'fancy' },
    { markStyle: 'toString' }, { markStyle: ['plain'] }];
  for (const settings of broken) {
    assert.equal(core.markStyleInUse(settings).id, 'circled', JSON.stringify(settings));
  }
});

test('a tab without a shortcut position has no mark', () => {
  for (const markStyle of Object.keys(PRESETS)) {
    assert.equal(core.markStyleInUse({ markStyle }).textForTab({ number: 10, position: null, isLast: false }), null);
  }
});

test('a mark is the text its style gives the position, whatever the text', () => {
  const style = ['one', '2.', '[3]', '④', '👩‍💻', 'a b', '7', '8', 'last'];
  assert.equal(core.markFor(style, 1), `${S}one${S} `);
  assert.equal(core.markFor(style, 5), `${S}👩‍💻${S} `);
  assert.equal(core.markFor(style, 9), `${S}last${S} `);
});

test('a marked title is the mark before the own title', () => {
  assert.equal(core.markTitle('GitHub', `${S}¹${S} `), `${S}¹${S} GitHub`);
  assert.equal(core.markTitle('GitHub', `${S}[1]${S} `), `${S}[1]${S} GitHub`);
});

test('a title without a mark to show is the own title', () => {
  assert.equal(core.markTitle('GitHub', null), 'GitHub');
  assert.equal(core.markTitle(`${S}¹${S} GitHub`, null), 'GitHub');
});

for (const text of ['¹', '1', '1.', '[1]', '①', '👩‍💻', 'a b', '¹ ']) {
  test(`a signed mark "${text}" is recognised by its signature`, () => {
    assert.equal(core.markOf(`${S}${text}${S} GitHub`), `${S}${text}${S} `);
    assert.equal(core.ownTitleOf(`${S}${text}${S} GitHub`), 'GitHub');
  });
}

for (const digit of ['¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹']) {
  test(`an unsigned "${digit} " written by an earlier version is recognised`, () => {
    assert.equal(core.markOf(`${digit} (4) Slack`), `${digit} `);
    assert.equal(core.ownTitleOf(`${digit} (4) Slack`), '(4) Slack');
  });
}

for (const title of [
  '1. Introduction', '[1] Notes', '① Notes', '1 Notes', 'GitHub', '', '¹', '¹Docs', 'a¹ Docs', '¹⁰ Docs',
  '⁰ Docs', `${S}1 Docs`, `${S}${S} Docs`, `Docs ${S}1${S} more`,
]) {
  test(`${JSON.stringify(title)} carries no mark and is its own title`, () => {
    assert.equal(core.markOf(title), null);
    assert.equal(core.ownTitleOf(title), title);
  });
}

// document.title and name fields drop a trailing space, so a mark with
// nothing after it can lose its own.
test('a title that is only a mark has an empty own title, with or without the space', () => {
  assert.equal(core.ownTitleOf(`${S}1.${S} `), '');
  assert.equal(core.ownTitleOf(`${S}1.${S}`), '');
  assert.equal(core.ownTitleOf('¹ '), '');
});

test('a title starting with a superscript digit but no following space is not marked', () => {
  assert.equal(core.ownTitleOf('²nd place'), '²nd place');
  assert.equal(core.ownTitleOf('¹'), '¹');
});

test('a superscript digit followed by two spaces loses only the mark', () => {
  assert.equal(core.ownTitleOf('¹  GitHub'), ' GitHub');
});

test('marking a real title that looks like a mark keeps all of it, and unmarking gives it back', () => {
  for (const title of ['1. Introduction', '[1] Notes', '① Notes']) {
    const marked = core.markTitle(title, `${S}1.${S} `);
    assert.equal(marked, `${S}1.${S} ${title}`);
    assert.equal(core.ownTitleOf(marked), title);
  }
});

test('marking an already-marked title never stacks marks, whatever the old style', () => {
  for (const old of [`${S}¹${S} `, `${S}[1]${S} `, '¹ ']) {
    assert.equal(core.markTitle(`${old}GitHub`, `${S}3.${S} `), `${S}3.${S} GitHub`);
  }
});

test('a renamed bookmark loses a signed mark only', () => {
  assert.equal(core.bookmarkRenameDecision(`${S}[1]${S} GitHub`), 'GitHub');
  assert.equal(core.bookmarkRenameDecision(`${S}1.${S}`), '');
  for (const title of ['GitHub', '¹ Notes', '1. Introduction', `${S}1 Docs`, `Docs ${S}1${S} more`, '']) {
    assert.equal(core.bookmarkRenameDecision(title), null, JSON.stringify(title));
  }
});

const positionsOf = (tabs, collapsedGroupIds) =>
  core.shortcutPositionsByTabId(core.tabNumbersByTabId(tabs, collapsedGroupIds));

// A tab's shortcut position, from its place among its window's visible tabs.
function positionsOfPlainTabs(count) {
  const tabs = Array.from({ length: count }, (_, i) => ({ id: i, index: i, groupId: -1 }));
  return positionsOf(tabs, []);
}

test('a tab dragged out into a new window becomes 1', () => {
  assert.equal(positionsOfPlainTabs(1).get(0), 1);
});

test('a tab moved to 12 of a 13-tab window has no shortcut position; the last tab keeps 9', () => {
  const positions = positionsOfPlainTabs(13);
  assert.equal(positions.get(11), null);
  assert.equal(positions.get(12), 9);
});

test('growing a window from 8 to 9 tabs gives the last tab 9', () => {
  assert.equal(positionsOfPlainTabs(8).get(7), 8);
  assert.equal(positionsOfPlainTabs(9).get(8), 9);
});

// Sleeping tabs are never woken: no injection into them.

test('a discarded or unloaded tab is sleeping; a loaded or loading tab is not', () => {
  assert.equal(core.isSleeping({ discarded: true, status: 'complete' }), true);
  assert.equal(core.isSleeping({ discarded: false, status: 'unloaded' }), true);
  assert.equal(core.isSleeping({ discarded: false, status: 'complete' }), false);
  assert.equal(core.isSleeping({ discarded: false, status: 'loading' }), false);
});

// Tab updates: which ones mean the tab should be sent its shortcut position.

test('a tab that finished loading or woke from sleep is sent its shortcut position', () => {
  assert.equal(core.tabUpdateNeedsPosition({ status: 'complete' }), true);
  assert.equal(core.tabUpdateNeedsPosition({ discarded: false }), true);
});

test('title, favicon, loading-started and going-to-sleep updates send nothing', () => {
  assert.equal(core.tabUpdateNeedsPosition({ title: '¹ GitHub' }), false);
  assert.equal(core.tabUpdateNeedsPosition({ favIconUrl: 'https://x/f.ico' }), false);
  assert.equal(core.tabUpdateNeedsPosition({ status: 'loading' }), false);
  assert.equal(core.tabUpdateNeedsPosition({ discarded: true }), false);
});

test('tabs in a collapsed group carry no position and are not counted', () => {
  const tabs = [
    { id: 10, index: 0, groupId: -1 },
    { id: 11, index: 1, groupId: 5 },
    { id: 12, index: 2, groupId: 5 },
    { id: 13, index: 3, groupId: -1 },
  ];
  const positions = positionsOf(tabs, [5]);
  assert.deepEqual([...positions], [[10, 1], [11, null], [12, null], [13, 2]]);
});

test('tabs in an expanded group are counted like any other', () => {
  const tabs = [{ id: 1, index: 0, groupId: 5 }, { id: 2, index: 1, groupId: -1 }];
  assert.deepEqual([...positionsOf(tabs, [])], [[1, 1], [2, 2]]);
});

test('the last visible tab gets 9 when collapsed tabs are skipped', () => {
  const tabs = Array.from({ length: 12 }, (_, i) => ({ id: i, index: i, groupId: i >= 2 && i < 5 ? 7 : -1 }));
  const positions = positionsOf(tabs, [7]);
  assert.equal(positions.get(11), 9);
  assert.equal(positions.get(3), null);
  assert.equal(positions.get(5), 3);
});

// Custom style texts, cleaned before they are saved or used.

test('custom text loses signature characters, line breaks and spaces at the ends', () => {
  assert.equal(core.cleanCustomText('  one  '), 'one');
  assert.equal(core.cleanCustomText('\u2063on\u2063e\u2063'), 'one');
  assert.equal(core.cleanCustomText('\r\no\nn\u2028e\r'), 'one');
});

test('custom text that is only spaces, line breaks or signature characters is blank', () => {
  for (const text of ['', '   ', '\u00a0', ' \n ', '\t', '\u2063 \u2063']) {
    assert.equal(core.cleanCustomText(text), '', JSON.stringify(text));
  }
});

test('custom text with no visible character is blank', () => {
  const invisible = ['\u200b', '\u200e', '\u2060', '\ufe0f', '\u2800', '\u3164', '\u200d', '\u00ad', '\u115f',
    '\uffa0', '\ufeff', '\u{e0020}', '\u2061', '\ufff9', '\u200b \u2800\u3164', '\u200b'.repeat(12)];
  for (const text of invisible) {
    assert.equal(core.cleanCustomText(text), '', JSON.stringify(text));
  }
  assert.equal(core.cleanCustomText('\u200b'.repeat(10) + 'a'), '', 'nothing visible is left within the limit');
});

test('invisible characters stay in a text that has a visible one', () => {
  for (const text of ['❤️', '👩‍💻', '1️⃣', 'a\u200bb', '\u200e1', '\u0600', '🏴\u{e0067}\u{e0062}\u{e007f}', 'می\u200cخواهم']) {
    assert.equal(core.cleanCustomText(text), text, JSON.stringify(text));
  }
});

// document.title reads back with these runs collapsed, so a mark holding one
// would never match what was written and the tab would become contested.
test('runs of spaces and tabs inside custom text become one space', () => {
  assert.equal(core.cleanCustomText('a   b\t\tc'), 'a b c');
  assert.equal(core.cleanCustomText('a \n b'), 'a b');
});

test('custom text is limited to 10 visible characters', () => {
  assert.equal(core.cleanCustomText('abcdefghij'), 'abcdefghij');
  assert.equal(core.cleanCustomText('abcdefghijk'), 'abcdefghij');
  assert.equal(core.cleanCustomText('   abcdefghijk'), 'abcdefghij', 'spaces at the ends do not count');
  assert.equal(core.cleanCustomText('abcdefghi jk'), 'abcdefghi', 'the cut leaves no space at the end');
});

test('an emoji of several code points counts as one character and is never cut in half', () => {
  for (const emoji of ['👩‍💻', '👨‍👩‍👧‍👦', '🇰🇪', '👍🏽', '1️⃣', '❤️', 'e\u0301']) {
    assert.equal(core.cleanCustomText(emoji.repeat(10)), emoji.repeat(10), emoji);
    assert.equal(core.cleanCustomText(emoji.repeat(12)), emoji.repeat(10), emoji);
    assert.equal(core.cleanCustomText(`abcdefghi${emoji}z`), `abcdefghi${emoji}`, emoji);
  }
});

const OWN_TEXTS = ['one', '', '🔥', '🔥', 'a b', '6', '[7]', '👩‍💻', 'last'];

test('the custom style in use gives the nine saved texts, repeats and blanks included', () => {
  const settings = { markStyle: 'custom', customTexts: OWN_TEXTS };
  assert.equal(core.markStyleInUse(settings).id, 'custom');
  assert.deepEqual(textsInUse(settings), OWN_TEXTS);
});

test('saved custom texts are cleaned again when read', () => {
  const customTexts = [' one\u2063 ', '  ', ...OWN_TEXTS.slice(2)];
  assert.deepEqual(textsInUse({ markStyle: 'custom', customTexts }), OWN_TEXTS);
});

const INVALID_TEXTS = [undefined, null, 'one', {}, [], OWN_TEXTS.slice(1), [...OWN_TEXTS, 'ten'],
  [...OWN_TEXTS.slice(1), null], [...OWN_TEXTS.slice(1), 9]];

test('a custom style whose saved texts are missing or invalid gives the circled style', () => {
  for (const customTexts of INVALID_TEXTS) {
    const style = core.markStyleInUse({ markStyle: 'custom', customTexts });
    assert.equal(style.id, 'circled', JSON.stringify(customTexts));
  }
});

test('saved custom texts do not matter while a preset is in use', () => {
  assert.deepEqual(textsInUse({ markStyle: 'dotted', customTexts: OWN_TEXTS }), PRESETS.dotted);
});

test('a blank text gives its position no mark, and the others keep theirs', () => {
  assert.equal(core.markFor(OWN_TEXTS, 1), `${S}one${S} `);
  assert.equal(core.markFor(OWN_TEXTS, 2), null);
  assert.equal(core.markFor(OWN_TEXTS, 3), `${S}🔥${S} `);
});

test('the custom style starts from the preset in use until it has been saved', () => {
  assert.deepEqual(core.customStyleTexts({ markStyle: 'bracketed' }), PRESETS.bracketed);
  assert.deepEqual(core.customStyleTexts({}), PRESETS.circled);
  for (const customTexts of INVALID_TEXTS) {
    assert.deepEqual(core.customStyleTexts({ markStyle: 'plain', customTexts }), PRESETS.plain);
  }
});

test('the custom style keeps its saved texts whichever style is in use', () => {
  for (const markStyle of [undefined, 'plain', 'custom']) {
    assert.deepEqual(core.customStyleTexts({ markStyle, customTexts: OWN_TEXTS }), OWN_TEXTS);
  }
});

test('the custom list starts as one text for tab 1, the first of the nine', () => {
  assert.deepEqual(core.customList({ markStyle: 'custom', customTexts: OWN_TEXTS }), { texts: ['one'] });
  assert.deepEqual(core.customList({ markStyle: 'plain', customTexts: OWN_TEXTS }), { texts: ['one'] });
  assert.deepEqual(core.customList({ customTexts: ['', ...OWN_TEXTS.slice(1)] }), { texts: [''] });
});

test('the custom list starts from the preset in use when the custom style was never saved', () => {
  assert.deepEqual(core.customList({ markStyle: 'bracketed', markEveryTab: true }), { texts: ['[1]'] });
  assert.deepEqual(core.customList({}), { texts: ['①'] });
  assert.deepEqual(core.customList(undefined), { texts: ['①'] });
});

test('a saved custom list can have any length, and its texts are cleaned when read', () => {
  const texts = [' one\u2063 ', '  ', 'abcdefghijk', 'a \t b'];
  assert.deepEqual(core.customList({ customList: { texts } }), { texts: ['one', '', 'abcdefghij', 'a b'] });
  assert.equal(core.customList({ customList: { texts: Array(200).fill('x') } }).texts.length, 200);
});

test('a saved last-tab text is cleaned when read, and a blank one stays apart from one not added', () => {
  for (const [lastTab, expected] of [
    [' end\u2063 ', 'end'], ['abcdefghijk', 'abcdefghij'], ['', ''], [' \n ', ''],
  ]) {
    assert.deepEqual(
      core.customList({ customList: { texts: ['a'], lastTab } }), { texts: ['a'], lastTab: expected });
  }
  assert.deepEqual(core.customList({ customList: { texts: ['a'] } }), { texts: ['a'] });
});

// What the popup asks for its examples: whether a last tab shows the last-tab
// mark, and any style's text for a tab, in use or not.

test('the last tab shows the last-tab mark unless every tab is marked, and then only if a preset keeps it', () => {
  for (const [settings, expected] of [
    [undefined, true],
    [{ keepLastTabMark: true }, true],
    [{ markStyle: 'custom' }, true],
    [{ markEveryTab: true }, false],
    [{ markEveryTab: true, keepLastTabMark: 'yes' }, false],
    [{ markEveryTab: true, keepLastTabMark: true }, true],
    [{ markEveryTab: true, keepLastTabMark: true, markStyle: 'custom' }, false],
  ]) {
    assert.equal(core.showsLastTabMark(settings), expected, JSON.stringify(settings));
  }
});

test('a style that is not in use still gives its text for a tab', () => {
  const lastOf12 = { number: 12, position: 9, isLast: true };
  const customList = { texts: ['a'], lastTab: 'end' };
  const everyTab = { markStyle: 'dotted', markEveryTab: true, customTexts: OWN_TEXTS };
  for (const [id, settings, expected] of [
    ['plain', { markStyle: 'dotted' }, '9'],
    ['plain', everyTab, '12'],
    ['plain', { ...everyTab, keepLastTabMark: true }, '9'],
    ['custom', { markStyle: 'dotted', customTexts: OWN_TEXTS }, 'last'],
    ['custom', { ...everyTab, customList }, 'end'],
  ]) {
    assert.equal(core.markStyleById(id, settings).textForTab(lastOf12), expected, `${id} ${JSON.stringify(settings)}`);
  }
});
