// Toolbar popup (glue): shows the mark styles, saves the one picked, the custom
// style's nine texts and its custom list, and the options for marking every tab,
// and switches between the Marks and About tabs. It never messages browser tabs:
// the background reacts to the saved settings changing.
'use strict';

const {
  LAST_TAB_POSITION, CUSTOM_TEXT_LIMIT, PRESET_MARK_STYLES, CUSTOM_MARK_STYLE,
  markStyleInUse, marksEveryTab, keepsLastTabMark, customStyleTexts, customList, cleanCustomText,
} = globalThis.NumericTabsCore;

const styles = document.getElementById('styles');
const custom = document.getElementById('custom');
const fields = document.getElementById('fields');
const list = document.getElementById('list');
const listFields = document.getElementById('list-fields');
const addTab = document.getElementById('add-tab');
const addLastTab = document.getElementById('add-last-tab');
const everyTabHint = document.getElementById('every-tab-hint');
const everyTabBox = document.getElementById('mark-every-tab');
const keepLast = document.getElementById('keep-last');
const keepLastBox = document.getElementById('keep-last-tab-mark');
const problem = document.getElementById('problem');

document.getElementById('limit').textContent =
  `Up to ${CUSTOM_TEXT_LIMIT} characters each. Leave one blank for no mark.`;

const exampleTitle = (text) => (text ? `${text} GitHub` : 'GitHub');

function exampleTab(text) {
  const tab = document.createElement('span');
  tab.className = 'tab';
  tab.textContent = exampleTitle(text);
  return tab;
}

// The settings as last read or saved, or null until they have been read.
let settings = null;

// The second example of each style: the last tab, or a tab with a two-digit
// number while tabs are counted straight through.
const EXAMPLE_TAB_NUMBER = 12;
const countsStraightThrough = () => marksEveryTab(settings) && !keepsLastTabMark(settings);
const secondExampleName = () => (countsStraightThrough() ? `${EXAMPLE_TAB_NUMBER}th tab` : 'Last tab');

// One row: a radio button named after the style and described by its examples.
function styleRow({ id, name }) {
  const radio = document.createElement('input');
  radio.type = 'radio';
  radio.name = 'markStyle';
  radio.value = id;
  radio.setAttribute('aria-label', name);

  const choice = document.createElement('span');
  choice.className = 'choice';
  choice.append(radio, name);

  const row = document.createElement('label');
  row.className = 'style';
  row.append(choice);
  return row;
}

// Shows a style's two example texts, or a hint for the custom style, which has
// no texts until it is first chosen.
function showExamples(row, texts) {
  const [choice, ...old] = row.children;
  for (const example of old) example.remove();
  let description = 'Your own text or emoji';
  if (texts) {
    const [first, second] = texts;
    row.append(exampleTab(first), exampleTab(second));
    description = `First tab: ${exampleTitle(first)}. ${secondExampleName()}: ${exampleTitle(second)}.`;
  } else {
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = description;
    row.append(hint);
  }
  choice.querySelector('input').setAttribute('aria-description', description);
}

function showPresetExamples() {
  const straight = countsStraightThrough();
  document.getElementById('second-example').textContent =
    straight ? secondExampleName() : `${secondExampleName()} (${LAST_TAB_POSITION})`;
  PRESET_MARK_STYLES.forEach(({ textFor }, i) => {
    showExamples(styles.children[i], [textFor(1), textFor(straight ? EXAMPLE_TAB_NUMBER : LAST_TAB_POSITION)]);
  });
}

// The nine texts or the custom list: texts are those of the one in use, or null
// for none yet. A list may have no text for the example tab, and its last-tab
// text, if added, is the one for a last tab.
function showCustomExamples(texts, lastTab) {
  showExamples(customRow, texts && [
    texts[0],
    countsStraightThrough() ? texts[EXAMPLE_TAB_NUMBER - 1] : lastTab ?? texts[LAST_TAB_POSITION - 1],
  ]);
}

styles.append(...[...PRESET_MARK_STYLES, CUSTOM_MARK_STYLE].map(styleRow));
const customRow = styles.lastElementChild;
showPresetExamples();
showCustomExamples(null);

// A labelled text field, and what the preview calls it.
function textField(name, previewName) {
  const input = document.createElement('input');
  input.type = 'text';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-describedby', 'limit');
  input.dataset.previewName = previewName;
  const label = document.createElement('label');
  label.append(name, input);
  return { input, label };
}

// The custom style's two sets of texts, each with its numbered fields in order,
// the field to preview (the one last used), and its setting: the name, and the
// value as saved and as typed. They never touch each other's setting.
const typedTexts = (inputs) => inputs.map((input) => cleanCustomText(input.value));
const nineTexts = {
  inputs: Array.from({ length: LAST_TAB_POSITION }, (_, i) => {
    const position = i + 1;
    const { input, label } = textField(
      position === LAST_TAB_POSITION ? `${position} (last tab)` : String(position), String(position));
    fields.append(label);
    return input;
  }),
  previewed: null,
  key: 'customTexts',
  saved: () => customStyleTexts(settings),
  typed: () => typedTexts(nineTexts.inputs),
};
const listTexts = {
  inputs: [],
  lastTab: null, // the last tab's field, while added
  previewed: null,
  key: 'customList',
  saved: () => customList(settings),
  typed() {
    const list = { texts: typedTexts(listTexts.inputs) };
    return listTexts.lastTab ? { ...list, lastTab: cleanCustomText(listTexts.lastTab.value) } : list;
  },
};

const typedChange = (set) => ({ [set.key]: set.typed() });
const setInUse = () => (marksEveryTab(settings) ? listTexts : nineTexts);
const setOfField = (field) => [nineTexts, listTexts].find(
  ({ inputs, lastTab }) => inputs.includes(field) || field === lastTab);

// One field of the list, with a remove button if it is given a name for one.
function listItem({ input, label }, removeName) {
  const item = document.createElement('div');
  item.append(label);
  if (removeName) {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '×';
    remove.setAttribute('aria-label', removeName);
    item.append(remove);
  }
  return item;
}

// Adds the list's field for the next tab number, before the last tab's. Every
// field but the first has a remove button, which the style sheet shows on the
// highest-numbered one only.
function addNumberedField() {
  const number = listTexts.inputs.length + 1;
  const field = textField(`Tab ${number}`, `tab ${number}`);
  const item = listItem(field, number > 1 && `Remove tab ${number}`);
  listFields.insertBefore(item, listTexts.lastTab?.closest('.last-tab') ?? null);
  listTexts.inputs.push(field.input);
}

function removeNumberedField() {
  forget(listTexts.inputs.pop());
}

function addLastTabField() {
  const field = textField('Last tab', 'last tab');
  const item = listItem(field, 'Remove last tab text');
  item.className = 'last-tab';
  listFields.append(item);
  listTexts.lastTab = field.input;
  addLastTab.hidden = true;
}

function removeLastTabField() {
  forget(listTexts.lastTab);
  listTexts.lastTab = null;
  addLastTab.hidden = false;
}

// Takes a list field out of the popup, and out of the preview.
function forget(input) {
  input.closest('#list-fields > *').remove();
  if (listTexts.previewed === input) listTexts.previewed = null;
}

// Shows how a tab will look with the text in the field last used.
function showPreview() {
  const set = setInUse();
  const field = set.previewed ?? set.inputs[0];
  document.getElementById('preview-label').textContent = `Preview of ${field.dataset.previewName}`;
  document.getElementById('preview').textContent = exampleTitle(cleanCustomText(field.value));
  showCustomExamples(typedTexts(set.inputs), listTexts === set ? listTexts.typed().lastTab : undefined);
}

async function readSettings() {
  settings ??= await chrome.storage.local.get();
}

function showSettings() {
  const { id } = markStyleInUse(settings);
  const isCustom = id === CUSTOM_MARK_STYLE.id;
  const everyTab = marksEveryTab(settings);
  for (const radio of styles.querySelectorAll('input')) radio.checked = radio.value === id;
  custom.hidden = !isCustom;
  fields.hidden = everyTab;
  list.hidden = !everyTab;
  everyTabBox.checked = everyTab;
  everyTabHint.textContent = isCustom
    ? 'Uses a list of your own texts, one for each tab you add.'
    : 'Numbers every tab, including tabs without a shortcut.';
  keepLast.hidden = !everyTab || isCustom;
  keepLastBox.checked = keepsLastTabMark(settings);
  showPresetExamples();
  if (!isCustom && settings?.customTexts === undefined) return;
  nineTexts.saved().forEach((text, i) => { nineTexts.inputs[i].value = text; });
  const { texts, lastTab } = listTexts.saved();
  while (listTexts.inputs.length < texts.length) addNumberedField();
  while (listTexts.inputs.length > texts.length) removeNumberedField();
  texts.forEach((text, i) => { listTexts.inputs[i].value = text; });
  if (lastTab === undefined) {
    if (listTexts.lastTab) removeLastTabField();
  } else {
    if (!listTexts.lastTab) addLastTabField();
    listTexts.lastTab.value = lastTab;
  }
  showPreview();
}

// Saves changed settings in one write. `writing` ends when the last write does.
let writing = Promise.resolve();

function write(changes) {
  writing = save(changes);
  return writing;
}

async function save(changes) {
  problem.textContent = '';
  try {
    await chrome.storage.local.set(changes);
    if (settings) settings = { ...settings, ...changes };
  } catch {
    problem.textContent = 'Your choice could not be saved. Try again.';
  }
}

// Saves a new style or option. When that brings up the custom style's nine texts
// or its list for the first time, what they start with is saved too, so a later
// change to the one never changes the other.
async function choose(changes) {
  // Leaving a field may have just saved its text, which the list can start from.
  await writing;
  // If the settings cannot be read, saved custom texts must not be replaced.
  await readSettings().catch(() => {});
  const chosen = { ...settings, ...changes };
  if (settings && chosen.markStyle === CUSTOM_MARK_STYLE.id) {
    changes.customTexts = customStyleTexts(settings);
    if (marksEveryTab(chosen)) changes.customList = customList(settings);
  }
  await write(changes);
  await readSettings().catch(() => {});
  showSettings();
}

styles.addEventListener('change', ({ target }) => choose({ markStyle: target.value }));
everyTabBox.addEventListener('change', () => choose({ markEveryTab: everyTabBox.checked }));
keepLastBox.addEventListener('change', () => choose({ keepLastTabMark: keepLastBox.checked }));

custom.addEventListener('focusin', ({ target }) => {
  const set = setOfField(target);
  if (!set) return;
  set.previewed = target;
  showPreview();
});

// Half-typed text only goes to the background, which saves it if the popup
// closes before it is applied here. A report is the setting as it is to be
// saved, so it says which set of texts it is for. An idle background is stopped
// by the browser, ending the connection, so a new one repeats the last report
// while something is still unapplied. Text an input method is still composing is
// not reported.
let port = null;
let reported = null;

function report(set) {
  reported = { set, change: typedChange(set) };
  sendReport();
}

function sendReport() {
  if (!port) {
    port = chrome.runtime.connect({ name: 'popup' });
    port.onDisconnect.addListener(() => {
      port = null;
      if (hasUnappliedTexts(reported.set)) sendReport();
    });
  }
  port.postMessage(reported.change);
}

function hasUnappliedTexts(set) {
  return JSON.stringify(set.typed()) !== JSON.stringify(set.saved());
}

custom.addEventListener('input', (event) => {
  showPreview();
  if (!event.isComposing) report(setOfField(event.target));
});
// The input event that commits a composition still counts as composing.
custom.addEventListener('compositionend', ({ target }) => report(setOfField(target)));

// Applies the typed texts, on Enter or on leaving a field. A field is only
// tidied now, never while typing, so an input method composing a character is
// not disturbed.
function applyTexts({ target }) {
  const set = setOfField(target);
  if (!set) return; // a button
  if (hasUnappliedTexts(set)) write(typedChange(set));
  const clean = cleanCustomText(target.value);
  if (target.value !== clean) target.value = clean;
}

custom.addEventListener('focusout', applyTexts);
custom.addEventListener('keydown', (event) => {
  // While composing, Enter belongs to the input method.
  if (event.key === 'Enter' && !event.isComposing) applyTexts(event);
});

// Saves the list after a field was added or removed, and moves the focus. It is
// reported too, or closing the popup would save an earlier report over it.
function listFieldsChanged(focusOn) {
  report(listTexts);
  write(typedChange(listTexts));
  showPreview();
  focusOn.focus();
}

addTab.addEventListener('click', () => {
  addNumberedField();
  listFieldsChanged(listTexts.inputs.at(-1));
});
// The last tab's field starts with the text the nine have for it.
addLastTab.addEventListener('click', () => {
  addLastTabField();
  listTexts.lastTab.value = customStyleTexts(settings).at(-1);
  listFieldsChanged(listTexts.lastTab);
});
listFields.addEventListener('click', ({ target }) => {
  const item = target.closest('button')?.parentElement;
  if (!item) return;
  if (item.className === 'last-tab') {
    removeLastTabField();
    listFieldsChanged(addLastTab);
  } else {
    removeNumberedField();
    listFieldsChanged(listTexts.inputs.at(-1));
  }
});

readSettings().catch(() => {}).then(showSettings);

// Marks and About tabs, following the ARIA tabs pattern: one Tab stop, and the
// arrow keys, Home and End move between tabs and show the one they land on.
const tabList = document.getElementById('tabs');
const tabButtons = [...tabList.children];

function showSection(chosen) {
  for (const button of tabButtons) {
    const isChosen = button === chosen;
    button.setAttribute('aria-selected', String(isChosen));
    button.tabIndex = isChosen ? 0 : -1;
    document.getElementById(button.getAttribute('aria-controls')).hidden = !isChosen;
  }
}

tabList.addEventListener('click', (event) => {
  if (tabButtons.includes(event.target)) showSection(event.target);
});
tabList.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
  const last = tabButtons.length - 1;
  const at = tabButtons.indexOf(event.target);
  const next = {
    ArrowRight: at === last ? 0 : at + 1,
    ArrowLeft: at === 0 ? last : at - 1,
    Home: 0,
    End: last,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  tabButtons[next].focus();
  showSection(tabButtons[next]);
});

document.getElementById('version').textContent = `Version ${chrome.runtime.getManifest().version}`;
