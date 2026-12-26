'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { openPopup } = require('./fake-popup.js');

const NINE = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'];
const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨'];
const nineWith = (first) => [first, ...NINE.slice(1)];
const custom = { markStyle: 'custom', customTexts: NINE };
const customWithList = { ...custom, markEveryTab: true, customList: { texts: ['x', 'y'] } };

// Styles and options.

test('a style is shown and saved at once', async () => {
  const popup = await openPopup();
  assert.equal(popup.state().style, 'circled');
  popup.holdWrites();
  popup.editing.choose({ markStyle: 'dotted' });
  await popup.settle();
  assert.equal(popup.state().style, 'dotted');
  assert.deepEqual(popup.written, [{ markStyle: 'dotted' }]);
});

test('a style that cannot be saved goes back, and says so until the next change', async () => {
  const popup = await openPopup({ markStyle: 'plain' });
  popup.failWrites = true;
  await popup.editing.choose({ markStyle: 'dotted' });
  assert.equal(popup.state().style, 'plain');
  assert.equal(popup.state().problem, 'Your choice could not be saved. Try again.');
  popup.failWrites = false;
  await popup.editing.choose({ markStyle: 'dotted' });
  assert.equal(popup.state().style, 'dotted');
  assert.equal(popup.state().problem, '');
});

// What the custom style starts with.

test('the custom style starts with the texts of the style in use', async () => {
  const popup = await openPopup({ markStyle: 'circled' });
  assert.equal(popup.state().customHasTexts, false);
  assert.equal(popup.state().editing, null);
  await popup.editing.choose({ markStyle: 'custom' });
  assert.deepEqual(popup.stored, { markStyle: 'custom', customTexts: CIRCLED });
  assert.equal(popup.state().editing, 'customTexts');
  assert.deepEqual(popup.state().customTexts, CIRCLED);
});

test('the custom list starts with the first of the nine texts, saved with the choice', async () => {
  const popup = await openPopup(custom);
  await popup.editing.choose({ markEveryTab: true });
  assert.deepEqual(popup.stored, { ...custom, markEveryTab: true, customList: { texts: ['a'] } });
  assert.equal(popup.state().editing, 'customList');
});

test('choosing the custom style again keeps its texts', async () => {
  const popup = await openPopup({ ...customWithList, markStyle: 'plain' });
  await popup.editing.choose({ markStyle: 'custom' });
  assert.deepEqual(popup.stored, customWithList);
});

test('a choice made while a text is being saved is saved at once and builds on that text', async () => {
  const popup = await openPopup(custom);
  popup.holdWrites();
  popup.type(1, 'new');
  popup.editing.applyTexts();
  popup.editing.choose({ markEveryTab: true });
  await popup.settle();
  assert.equal(popup.writes.length, 2, 'the choice does not wait for the text');
  assert.deepEqual(popup.written[1].customList, { texts: ['new'] });
  assert.deepEqual(popup.written[1].customTexts, nineWith('new'));
});

// Typing.

test('typed text is shown as typed, and saved tidied only when applied', async () => {
  const popup = await openPopup(custom);
  popup.type(1, ' new  text ');
  await popup.settle();
  assert.deepEqual(popup.state().customTexts, nineWith(' new  text '));
  assert.deepEqual(popup.written, []);
  popup.editing.applyTexts();
  await popup.settle();
  assert.deepEqual(popup.state().customTexts, nineWith('new text'));
  assert.deepEqual(popup.stored.customTexts, nineWith('new text'));
});

test('leaving a field whose text is unchanged saves nothing', async () => {
  const popup = await openPopup(custom);
  popup.type(1, 'a ');
  popup.editing.applyTexts();
  await popup.settle();
  assert.deepEqual(popup.written, []);
  assert.deepEqual(popup.state().customTexts, NINE);
});

test('text in the list never changes the nine texts', async () => {
  const popup = await openPopup(customWithList);
  popup.type(2, 'new');
  popup.editing.applyTexts();
  await popup.settle();
  assert.deepEqual(popup.stored, { ...customWithList, customList: { texts: ['x', 'new'] } });
});

// Adding to and removing from the list.

test('tabs are added to the end of the list and removed from it, each saved at once', async () => {
  const popup = await openPopup(customWithList);
  popup.editing.addTab();
  await popup.settle();
  assert.deepEqual(popup.stored.customList, { texts: ['x', 'y', ''] });
  popup.editing.removeTab();
  popup.editing.removeTab();
  await popup.settle();
  assert.deepEqual(popup.stored.customList, { texts: ['x'] });
  popup.editing.removeTab();
  await popup.settle();
  assert.deepEqual(popup.stored.customList, { texts: ['x'] }, 'tab 1 stays');
});

test('the last-tab text starts as the ninth text, and can be written and removed', async () => {
  const popup = await openPopup(customWithList);
  popup.editing.addLastTab();
  await popup.settle();
  assert.deepEqual(popup.stored.customList, { texts: ['x', 'y'], lastTab: 'i' });
  popup.type('last', '');
  popup.editing.applyTexts();
  await popup.settle();
  assert.deepEqual(popup.stored.customList, { texts: ['x', 'y'], lastTab: '' });
  popup.editing.removeLastTab();
  await popup.settle();
  assert.deepEqual(popup.stored.customList, { texts: ['x', 'y'] });
});

// Closing the popup.

test('unapplied text is saved when the popup closes', async () => {
  const popup = await openPopup(custom);
  popup.type(1, 'ne');
  popup.type(1, 'new ');
  assert.deepEqual(popup.close(), { ...custom, customTexts: nineWith('new') });
});

test('a popup in which nothing was typed opens no connection', async () => {
  const popup = await openPopup(custom);
  popup.editing.applyTexts();
  await popup.editing.choose({ markStyle: 'plain' });
  assert.equal(popup.isConnected(), false);
});

test('text an input method is composing is shown but not reported', async () => {
  const popup = await openPopup(custom);
  popup.type(1, 'n');
  popup.type(1, 'nい', { composing: true });
  assert.deepEqual(popup.state().customTexts, nineWith('nい'));
  assert.deepEqual(popup.report(), { customTexts: nineWith('n') });
  popup.type(1, 'n意');
  assert.deepEqual(popup.report(), { customTexts: nineWith('n意') });
});

test('closing after a tab was removed does not bring its text back', async () => {
  const popup = await openPopup(customWithList);
  popup.type(2, 'typed');
  popup.holdWrites();
  popup.editing.removeTab();
  assert.deepEqual(popup.close().customList, { texts: ['x'] });
});

test('a background that was stopped is told the unapplied text again', async () => {
  const popup = await openPopup(custom);
  popup.type(1, 'new');
  await popup.stopBackground();
  assert.deepEqual(popup.report(), { customTexts: nineWith('new') });
});

test('a background that was stopped is left alone when every text is applied', async () => {
  const popup = await openPopup(custom);
  popup.type(1, 'new');
  popup.editing.applyTexts();
  await popup.settle();
  await popup.stopBackground();
  assert.equal(popup.isConnected(), false);
});

// Settings that cannot be read.

test('a choice made while the settings cannot be read never replaces saved texts', async () => {
  const popup = await openPopup({ ...custom, markStyle: 'plain' }, { failReads: true });
  await popup.editing.choose({ markStyle: 'custom' });
  assert.deepEqual(popup.written, [{ markStyle: 'custom' }]);
});

test('a choice tries to read the settings again first', async () => {
  const popup = await openPopup({ ...custom, markStyle: 'plain' }, { failReads: true });
  popup.failReads = false;
  await popup.editing.choose({ markStyle: 'custom' });
  assert.deepEqual(popup.stored, custom);
  assert.deepEqual(popup.state().customTexts, NINE);
});

// Saves that fail.

test('typed text that could not be saved stays, whatever choice is made or fails next', async () => {
  const popup = await openPopup(custom);
  popup.failWrites = true;
  popup.type(1, 'new');
  popup.editing.applyTexts();
  await popup.settle();
  assert.deepEqual(popup.state().customTexts, nineWith('new'));
  await popup.editing.choose({ markStyle: 'plain' });
  assert.equal(popup.state().style, 'custom');
  assert.deepEqual(popup.state().customTexts, nineWith('new'));
  popup.failWrites = false;
  popup.editing.applyTexts();
  await popup.settle();
  assert.deepEqual(popup.stored.customTexts, nineWith('new'));
});

test('text typed while an earlier one is being saved is kept as typed', async () => {
  const popup = await openPopup(custom);
  popup.holdWrites();
  popup.type(1, 'new');
  popup.editing.applyTexts();
  popup.type(1, 'new ');
  await popup.writes[0].finish();
  assert.deepEqual(popup.state().customTexts, nineWith('new '));
});

test('undoing a change that failed never undoes a newer one', async () => {
  const popup = await openPopup({ ...custom, markStyle: 'plain' });
  popup.holdWrites();
  popup.holdReads();
  popup.editing.choose({ markEveryTab: true });
  await popup.writes[0].fail();
  popup.editing.choose({ markStyle: 'dotted' });
  await popup.writes[1].finish();
  for (const read of popup.reads) await read.finish();
  assert.equal(popup.state().settings.markEveryTab, undefined, 'the failed option goes back');
  assert.equal(popup.state().style, 'dotted');
});

test('a change that fails after a newer one was saved leaves the newer one', async () => {
  const popup = await openPopup({ markStyle: 'plain' });
  popup.holdWrites();
  popup.editing.choose({ markStyle: 'dotted' });
  popup.editing.choose({ markStyle: 'bracketed' });
  await popup.writes[1].finish();
  await popup.writes[0].fail();
  assert.equal(popup.state().style, 'bracketed');
});

test('the newest of two choices is shown, whichever is saved first', async () => {
  const popup = await openPopup();
  popup.holdWrites();
  popup.editing.choose({ markStyle: 'dotted' });
  popup.editing.choose({ markStyle: 'plain' });
  await popup.writes[1].finish();
  await popup.writes[0].finish();
  assert.equal(popup.state().style, 'plain');
});

test('closing saves the unapplied texts of both sets', async () => {
  const popup = await openPopup(custom);
  popup.holdWrites();
  popup.type(1, 'new');
  popup.editing.applyTexts();
  await popup.writes[0].fail();
  popup.editing.choose({ markEveryTab: true }); // its save never ends
  popup.type(1, 'listed');
  const { customTexts, customList } = popup.close();
  assert.deepEqual(customTexts, nineWith('new'));
  assert.deepEqual(customList, { texts: ['listed'] });
});

test('nothing is left to save on closing once every text is saved', async () => {
  const popup = await openPopup(custom);
  popup.holdWrites();
  popup.type(1, 'new');
  popup.editing.applyTexts();
  assert.deepEqual(popup.report(), { customTexts: nineWith('new') }, 'the save may not get out in time');
  await popup.writes[0].finish();
  assert.deepEqual(popup.report(), {});
});

test('text changed back while its save is under way is still reported', async () => {
  const popup = await openPopup(custom);
  popup.holdWrites();
  popup.type(1, 'new');
  popup.editing.applyTexts();
  popup.type(1, 'a');
  assert.deepEqual(popup.report(), { customTexts: NINE });
});

test('a choice that failed is not made when the popup closes', async () => {
  const popup = await openPopup(custom);
  popup.failWrites = true;
  popup.type(1, 'new');
  await popup.editing.choose({ markStyle: 'plain' });
  assert.deepEqual(popup.close(), { ...custom, customTexts: nineWith('new') });
});

test('a new connection while an input method is composing repeats the last report', async () => {
  const popup = await openPopup(custom);
  popup.type(1, 'n');
  popup.type(1, 'nい', { composing: true });
  await popup.stopBackground();
  assert.deepEqual(popup.report(), { customTexts: nineWith('n') });
});

test('text typed again while two saves are under way is not taken for the first one saved', async () => {
  const popup = await openPopup(custom);
  popup.holdWrites();
  for (const text of ['x', 'y']) {
    popup.type(1, text);
    popup.editing.applyTexts();
  }
  popup.type(1, 'x');
  await popup.writes[0].finish();
  assert.deepEqual(popup.state().customTexts, nineWith('x'));
  await popup.writes[1].finish();
  assert.deepEqual(popup.close().customTexts, nineWith('x'));
});

// Choices made while a text is unapplied.

test('a choice saves the unapplied text too, and a new list starts from it', async () => {
  const popup = await openPopup(custom);
  popup.failWrites = true;
  popup.type(1, 'new');
  popup.editing.applyTexts();
  await popup.settle();
  popup.failWrites = false;
  await popup.editing.choose({ markEveryTab: true });
  assert.deepEqual(popup.stored, {
    markStyle: 'custom', markEveryTab: true, customTexts: nineWith('new'), customList: { texts: ['new'] },
  });
  assert.equal(popup.written.length, 2, 'in the same write');
});

test('choosing a preset saves the unapplied text too', async () => {
  const popup = await openPopup(custom);
  popup.type(1, 'new ');
  await popup.editing.choose({ markStyle: 'plain' });
  assert.deepEqual(popup.stored, { markStyle: 'plain', customTexts: nineWith('new') });
  assert.deepEqual(popup.state().customTexts, nineWith('new'));
});

test('the last-tab text starts as the ninth text as typed', async () => {
  const popup = await openPopup(custom);
  popup.failWrites = true;
  popup.type(9, 'end');
  popup.editing.applyTexts();
  popup.holdWrites();
  popup.editing.choose({ markEveryTab: true });
  popup.editing.addLastTab();
  assert.equal(popup.state().customList.lastTab, 'end');
});

test('settings that cannot be read are said to be, until they are', async () => {
  const popup = await openPopup({ markStyle: 'plain' }, { failReads: true });
  assert.equal(popup.state().problem, 'Your settings could not be read.');
  assert.equal(popup.state().style, 'circled');
  popup.failReads = false;
  await popup.editing.choose({ keepLastTabMark: true });
  assert.equal(popup.state().problem, '');
  assert.equal(popup.state().style, 'plain');
});

test('a choice saved while the settings cannot be read is shown, without the texts', async () => {
  const popup = await openPopup(custom, { failReads: true });
  await popup.editing.choose({ markStyle: 'dotted' });
  assert.equal(popup.state().style, 'dotted');
  assert.equal(popup.state().problem, 'Your settings could not be read.');
  await popup.editing.choose({ markStyle: 'custom' });
  await popup.editing.choose({ markEveryTab: true });
  assert.equal(popup.state().style, 'custom');
  assert.equal(popup.state().settings.markEveryTab, true);
  assert.equal(popup.state().editing, null);
  assert.equal(popup.state().customHasTexts, false);
});

test('a choice that cannot be saved either goes back, and that is what is said', async () => {
  const popup = await openPopup({}, { failReads: true });
  popup.failWrites = true;
  await popup.editing.choose({ markStyle: 'dotted' });
  assert.equal(popup.state().style, 'circled');
  assert.equal(popup.state().problem, 'Your choice could not be saved. Try again.');
});

// Orders in which a popup and its storage can surprise each other.

test('text that arrives for the list after its choice failed never reaches the nine texts', async () => {
  const popup = await openPopup(custom);
  popup.holdWrites();
  popup.editing.choose({ markEveryTab: true });
  popup.type(1, 'typ', { composing: true });
  await popup.writes[0].fail(); // hides the list, which ends the composition
  popup.editing.typeText('customList', 1, 'typed');
  popup.editing.typeText('customList', 'last', 'end');
  assert.deepEqual(popup.state().customTexts, NINE);
  assert.deepEqual(popup.close(), { ...custom, customList: { texts: ['typed'], lastTab: 'end' } });
});

test('text changed back is kept while an older save of another text is under way', async () => {
  const popup = await openPopup(custom);
  popup.holdWrites();
  popup.editing.choose({ keepLastTabMark: true });
  for (const text of ['x', 'a']) {
    popup.type(1, text);
    popup.editing.applyTexts();
  }
  await popup.writes[0].finish();
  assert.deepEqual(popup.report(), { customTexts: NINE });
  await popup.writes[1].finish();
  await popup.writes[2].fail();
  assert.deepEqual(popup.state().customTexts, NINE);
  assert.deepEqual(popup.close().customTexts, NINE);
});

test('no style is shown as chosen before the settings are read', async () => {
  const popup = await openPopup({ markStyle: 'plain' }, { holdFirstRead: true });
  assert.equal(popup.state().style, null);
  await popup.reads[0].finish();
  assert.equal(popup.state().style, 'plain');
});

test('choices made before the settings are read share that read and keep their order', async () => {
  const popup = await openPopup({}, { holdFirstRead: true });
  popup.editing.choose({ markStyle: 'dotted' });
  popup.editing.choose({ markStyle: 'bracketed' });
  assert.equal(popup.reads.length, 1);
  await popup.reads[0].finish();
  assert.deepEqual(popup.stored, { markStyle: 'bracketed' });
  assert.equal(popup.state().style, 'bracketed');
  assert.equal(popup.state().problem, '');
});

// Settings changed outside the popup.

test('a pause made with the keyboard shortcut shows in the open popup and keeps text being typed', async () => {
  const popup = await openPopup(custom);
  popup.type(1, 'new ');
  const changes = popup.changes;
  popup.editing.settingsChanged({ paused: true });
  assert.equal(popup.state().settings.paused, true);
  assert.equal(popup.changes, changes + 1);
  assert.deepEqual(popup.state().customTexts, nineWith('new '));
  assert.deepEqual(popup.report(), { customTexts: nineWith('new') });
});

test('a pause made with the keyboard shortcut wins over settings read before it', async () => {
  const popup = await openPopup({ paused: false }, { holdFirstRead: true });
  popup.editing.settingsChanged({ paused: true });
  await popup.reads[0].finish();
  assert.equal(popup.state().settings.paused, true);
});

test('the keyboard shortcut pressed before a pause has finished saving wins over it', async () => {
  const popup = await openPopup();
  popup.holdWrites();
  popup.editing.choose({ paused: true });
  await popup.settle();
  // Storage says so for both writes before the popup hears that its own is done.
  popup.editing.settingsChanged({ paused: true });
  popup.editing.settingsChanged({ paused: false });
  assert.equal(popup.state().settings.paused, false);
  await popup.writes[0].finish();
  assert.equal(popup.state().settings.paused, false);
});

test('storage saying an older choice was saved does not undo a newer one', async () => {
  const popup = await openPopup();
  popup.holdWrites();
  popup.editing.choose({ paused: true });
  popup.editing.choose({ paused: false });
  await popup.settle();
  popup.editing.settingsChanged({ paused: true });
  assert.equal(popup.state().settings.paused, false);
  await popup.writes[0].finish();
  await popup.writes[1].finish();
  assert.equal(popup.state().settings.paused, false);
});
