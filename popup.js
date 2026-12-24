// Toolbar popup (glue): shows the mark styles, saves the one picked, the custom
// style's nine texts and its custom list, and the options for marking every tab,
// and switches between the Marks and About tabs. It never messages browser tabs:
// the background reacts to the saved settings changing.
'use strict';

const {
  LAST_TAB_POSITION, CUSTOM_TEXT_LIMIT, PRESET_MARK_STYLES, CUSTOM_MARK_STYLE,
  markStyleInUse, markStyleById, marksEveryTab, showsLastTabMark, customStyleTexts, customList,
  cleanCustomText,
} = globalThis.NumericTabsCore;

const styles = document.getElementById('styles');
const custom = document.getElementById('custom');
const fields = document.getElementById('fields');
const listGroup = document.getElementById('list');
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

// The settings as last read, with any changes being saved, or null until they
// have been read.
let settings = null;

// The tabs whose texts are each style's two examples: the first, and the last
// tab while it shows the last-tab mark, or else one with a two-digit tab number.
const FIRST_TAB = { number: 1, position: 1, isLast: false };
const LAST_TAB = { number: LAST_TAB_POSITION, position: LAST_TAB_POSITION, isLast: true };
const TWELFTH_TAB = { number: 12, position: null, isLast: false };
const secondExample = () => (showsLastTabMark(settings)
  ? { tab: LAST_TAB, name: 'Last tab', heading: `Last tab (${LAST_TAB_POSITION})` }
  : { tab: TWELFTH_TAB, name: '12th tab', heading: '12th tab' });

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

// The custom style has no texts until it is first chosen.
const customHasTexts = () =>
  markStyleInUse(settings).id === CUSTOM_MARK_STYLE.id || settings?.customTexts !== undefined;

// Shows a style's two examples under the given settings, or a hint for a custom
// style without texts.
function showExamples(id, shownSettings) {
  const radio = styles.querySelector(`[value="${id}"]`);
  const row = radio.closest('.style');
  const [, ...old] = row.children;
  for (const example of old) example.remove();
  let description = 'Your own text or emoji';
  if (id !== CUSTOM_MARK_STYLE.id || customHasTexts()) {
    const { textForTab } = markStyleById(id, shownSettings);
    const { tab, name } = secondExample();
    const [first, second] = [textForTab(FIRST_TAB), textForTab(tab)];
    row.append(exampleTab(first), exampleTab(second));
    description = `First tab: ${exampleTitle(first)}. ${name}: ${exampleTitle(second)}.`;
  } else {
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = description;
    row.append(hint);
  }
  radio.setAttribute('aria-description', description);
}

const MARK_STYLES = [...PRESET_MARK_STYLES, CUSTOM_MARK_STYLE];

function showAllExamples() {
  document.getElementById('second-example').textContent = secondExample().heading;
  for (const { id } of MARK_STYLES) showExamples(id, settings);
}

styles.append(...MARK_STYLES.map(styleRow));
showAllExamples();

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
  lastTabInput: null, // the last tab's field, while added
  previewed: null,
  key: 'customList',
  saved: () => customList(settings),
  typed() {
    const { inputs, lastTabInput } = listTexts;
    const texts = typedTexts(inputs);
    return lastTabInput ? { texts, lastTab: cleanCustomText(lastTabInput.value) } : { texts };
  },
};

const typedChange = (set) => ({ [set.key]: set.typed() });
const setInUse = () => (marksEveryTab(settings) ? listTexts : nineTexts);
const setOfField = (field) => [nineTexts, listTexts].find(
  ({ inputs, lastTabInput }) => inputs.includes(field) || field === lastTabInput);

// One field of the list, in a box that also has room for a remove button.
function listItem({ input, label }) {
  const item = document.createElement('div');
  item.append(label);
  return { input, item };
}

function removeButton(name, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = '×';
  button.setAttribute('aria-label', name);
  button.addEventListener('click', onClick);
  return button;
}

const itemOf = (input) => input.closest('#list-fields > *');

// Adds the list's field for the next tab number, before the last tab's.
function addNumberedField() {
  const number = listTexts.inputs.length + 1;
  const { input, item } = listItem(textField(`Tab ${number}`, `tab ${number}`));
  const { lastTabInput } = listTexts;
  listFields.insertBefore(item, lastTabInput && itemOf(lastTabInput));
  listTexts.inputs.push(input);
  placeRemoveTab();
}

function removeNumberedField() {
  forget(listTexts.inputs.pop());
  placeRemoveTab();
}

// Only the highest-numbered field can be removed, and never tab 1's, so the
// numbered fields share one remove button, which moves to that field.
const removeTab = removeButton('', () => {
  removeNumberedField();
  listFieldsChanged(listTexts.inputs.at(-1));
});

function placeRemoveTab() {
  const number = listTexts.inputs.length;
  removeTab.remove();
  if (number < 2) return;
  removeTab.setAttribute('aria-label', `Remove tab ${number}`);
  itemOf(listTexts.inputs.at(-1)).append(removeTab);
}

function addLastTabField() {
  const { input, item } = listItem(textField('Last tab', 'last tab'));
  item.append(removeButton('Remove last tab text', () => {
    removeLastTabField();
    listFieldsChanged(addLastTab);
  }));
  listFields.append(item);
  listTexts.lastTabInput = input;
  addLastTab.hidden = true;
}

function removeLastTabField() {
  forget(listTexts.lastTabInput);
  listTexts.lastTabInput = null;
  addLastTab.hidden = false;
}

// Takes a list field out of the popup, and out of the preview.
function forget(input) {
  itemOf(input).remove();
  if (listTexts.previewed === input) listTexts.previewed = null;
}

// Shows how a tab will look with the text in the field last used.
function showPreview() {
  const set = setInUse();
  const field = set.previewed ?? set.inputs[0];
  document.getElementById('preview-label').textContent = `Preview of ${field.dataset.previewName}`;
  document.getElementById('preview').textContent = exampleTitle(cleanCustomText(field.value));
  showExamples(CUSTOM_MARK_STYLE.id, { ...settings, ...typedChange(set) });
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
  listGroup.hidden = !everyTab;
  everyTabBox.checked = everyTab;
  everyTabHint.textContent = isCustom
    ? 'Uses a list of your own texts, one for each tab you add.'
    : 'Marks tabs without a shortcut too, by their tab number.';
  keepLast.hidden = !everyTab || isCustom;
  keepLastBox.checked = showsLastTabMark(settings);
  showAllExamples();
  if (!customHasTexts()) return;
  nineTexts.saved().forEach((text, i) => { nineTexts.inputs[i].value = text; });
  const { texts, lastTab } = listTexts.saved();
  while (listTexts.inputs.length < texts.length) addNumberedField();
  while (listTexts.inputs.length > texts.length) removeNumberedField();
  texts.forEach((text, i) => { listTexts.inputs[i].value = text; });
  if (lastTab === undefined) {
    if (listTexts.lastTabInput) removeLastTabField();
  } else {
    if (!listTexts.lastTabInput) addLastTabField();
    listTexts.lastTabInput.value = lastTab;
  }
  showPreview();
}

// Saves changed settings in one write, and says whether that worked. The write
// starts at once, since the popup may close at any moment, and `settings` has the
// changes at once, so a choice made before it ends builds on them. If it fails,
// they are read again.
async function save(changes) {
  problem.textContent = '';
  if (settings) settings = { ...settings, ...changes };
  try {
    await chrome.storage.local.set(changes);
    return true;
  } catch {
    settings = await chrome.storage.local.get().catch(() => settings);
    problem.textContent = 'Your choice could not be saved. Try again.';
    return false;
  }
}

// What the custom style starts with, to save along with a choice that brings up
// its nine texts or its list for the first time, so a later change to the one
// never changes the other.
function customStart(changes) {
  const chosen = { ...settings, ...changes };
  // If the settings cannot be read, saved custom texts must not be replaced.
  if (!settings || chosen.markStyle !== CUSTOM_MARK_STYLE.id) return {};
  const customTexts = customStyleTexts(settings);
  return marksEveryTab(chosen) ? { customTexts, customList: customList(settings) } : { customTexts };
}

// Saves a new style or option. Leaving a field has already put its text in
// `settings`, so the list can start from it.
async function choose(changes) {
  if (!settings) await readSettings().catch(() => {});
  const saving = save({ ...changes, ...customStart(changes) });
  if (settings) showSettings();
  if (await saving && settings) return;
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
  if (hasUnappliedTexts(set)) save(typedChange(set));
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
  save(typedChange(listTexts));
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
  listTexts.lastTabInput.value = customStyleTexts(settings).at(-1);
  listFieldsChanged(listTexts.lastTabInput);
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
