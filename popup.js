// Toolbar popup (glue): shows the mark styles, an example title with its mark, the
// custom style's nine texts and its custom list, which tabs get a mark, and the
// pause switch with its key, and switches between the Marks and About tabs. Every
// change goes to the settings editing module, which decides what to save, and the
// popup shows the module's state. A pause made with the keyboard shortcut is passed
// to it too. The popup never messages browser tabs: the background reacts to the
// saved settings changing.
'use strict';

const {
  LAST_TAB_POSITION, CUSTOM_TEXT_LIMIT, shortcutPosition, PRESET_MARK_STYLES, CUSTOM_MARK_STYLE,
  markStyleById, marksEveryTab, marksActiveTab, showsLastTabMark, isPaused,
} = globalThis.NumericTabsCore;

const editing = globalThis.NumericTabsSettingsEditing.createSettingsEditing({
  readSettings: () => chrome.storage.local.get(),
  writeSettings: (changes) => chrome.storage.local.set(changes),
  connect(onDisconnect) {
    const port = chrome.runtime.connect({ name: 'popup' });
    port.onDisconnect.addListener(onDisconnect);
    return (report) => port.postMessage(report);
  },
  onChange: show,
});

const exampleMark = document.getElementById('example-mark');
const exampleNote = document.getElementById('example-note');
const styles = document.getElementById('styles');
const custom = document.getElementById('custom');
const fields = document.getElementById('fields');
const listGroup = document.getElementById('list');
const listFields = document.getElementById('list-fields');
const addTab = document.getElementById('add-tab');
const addLastTab = document.getElementById('add-last-tab');
const everyTabHint = document.getElementById('every-tab-hint');
const scope = document.getElementById('scope');
const keepLast = document.getElementById('keep-last');
const keepLastBox = document.getElementById('keep-last-tab-mark');
const activeTabBox = document.getElementById('mark-active-tab');
const pauseSwitch = document.getElementById('pause');
const problem = document.getElementById('problem');

document.getElementById('limit').textContent =
  `Up to ${CUSTOM_TEXT_LIMIT} characters each. Leave one blank for no mark.`;

// One choice: a radio button named after the style, with the style's mark for the
// first tab.
function styleBox({ id, name }) {
  const radio = document.createElement('input');
  radio.type = 'radio';
  radio.name = 'markStyle';
  radio.value = id;
  radio.setAttribute('aria-label', name);

  const mark = document.createElement('b');
  mark.dir = 'auto'; // as the browser lays out a tab's title

  const label = document.createElement('span');
  label.textContent = name;

  const box = document.createElement('label');
  box.className = `box ${id}`;
  box.append(radio, mark, label);
  return box;
}

const MARK_STYLES = [...PRESET_MARK_STYLES, CUSTOM_MARK_STYLE];
styles.append(...MARK_STYLES.map(styleBox));

// A mark style's text for a tab, with the custom style's texts as typed.
const textForTab = (id, tab, { settings, customTexts, customList }) =>
  markStyleById(id, { ...settings, customTexts, customList }).textForTab(tab) || '';

// The tab with a given tab number, in a window with more tabs than that.
const numberedTab = (number) => ({ number, position: shortcutPosition(number, Infinity), isLast: false });
const FIRST_TAB = numberedTab(1);
const LAST_TAB = { number: LAST_TAB_POSITION, position: LAST_TAB_POSITION, isLast: true };

// Whether a style is the custom one before it has texts, or while they are unknown.
const isUnset = (id, { customHasTexts }) => id === CUSTOM_MARK_STYLE.id && !customHasTexts;
const UNSET_TEXT = 'Your text';

// Shows a style's mark, or a hint for a custom style without texts.
function showStyleMark(id, state) {
  const radio = styles.querySelector(`[value="${id}"]`);
  const mark = radio.nextElementSibling;
  const unset = isUnset(id, state);
  const text = unset ? UNSET_TEXT : textForTab(id, FIRST_TAB, state);
  mark.textContent = text;
  mark.className = unset ? 'hint' : '';
  radio.setAttribute('aria-description', unset ? 'Your own text or emoji' : `First tab: ${text || 'no mark'}`);
}

// A text field with a short visible name and a full one. `set` and `field` are what
// the settings editing module knows it by.
function textField(set, field, shortName, name) {
  const input = document.createElement('input');
  input.type = 'text';
  input.dir = 'auto';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-label', name);
  input.setAttribute('aria-describedby', 'limit');
  input.dataset.set = set;
  input.dataset.field = field;
  const caption = document.createElement('span');
  caption.className = 'cap';
  caption.textContent = shortName;
  const label = document.createElement('label');
  label.append(caption, input);
  return { input, label };
}

// The fields of the custom style's two sets of texts, by setting, each with the
// field whose tab is the example (the one last used).
const nineTexts = {
  inputs: Array.from({ length: LAST_TAB_POSITION }, (_, i) => {
    const position = i + 1;
    const isLast = position === LAST_TAB_POSITION;
    const { input, label } = textField(
      'customTexts', position, isLast ? `${position} last` : String(position), isLast ? `${position} last tab` : `Tab ${position}`);
    fields.append(label);
    return input;
  }),
  lastUsed: null,
};
const listTexts = {
  inputs: [],
  lastTabInput: null, // the last tab's field, while added
  lastUsed: null,
};
const textSets = { customTexts: nineTexts, customList: listTexts };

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
  const { input, item } = listItem(textField('customList', number, String(number), `Tab ${number}`));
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
  editing.removeTab();
  listTexts.inputs.at(-1).focus();
});

function placeRemoveTab() {
  const number = listTexts.inputs.length;
  removeTab.remove();
  if (number < 2) return;
  removeTab.setAttribute('aria-label', `Remove tab ${number}`);
  itemOf(listTexts.inputs.at(-1)).append(removeTab);
}

function addLastTabField() {
  const { input, item } = listItem(textField('customList', 'last', 'Last', 'Last tab'));
  item.append(removeButton('Remove last tab text', () => {
    editing.removeLastTab();
    addLastTab.focus();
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

// Takes a list field out of the popup, and out of the example.
function forget(input) {
  itemOf(input).remove();
  if (listTexts.lastUsed === input) listTexts.lastUsed = null;
}

// Puts a text in its field. A field that already has it is left alone, so an
// input method composing a character is not disturbed.
function fill(input, text) {
  if (input.value !== text) input.value = text;
}

function showTexts({ customTexts, customList: { texts, lastTab } }) {
  customTexts.forEach((text, i) => fill(nineTexts.inputs[i], text));
  while (listTexts.inputs.length < texts.length) addNumberedField();
  while (listTexts.inputs.length > texts.length) removeNumberedField();
  texts.forEach((text, i) => fill(listTexts.inputs[i], text));
  if (lastTab === undefined) {
    if (listTexts.lastTabInput) removeLastTabField();
  } else {
    if (!listTexts.lastTabInput) addLastTabField();
    fill(listTexts.lastTabInput, lastTab);
  }
}

// Shows a page title with the mark in use, and the key that opens its tab: the first
// tab, or while custom texts are edited, the tab of the field last used.
const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
function showExample(state) {
  if (!state.style) return; // the settings are not read yet
  const { lastUsed, inputs } = textSets[state.editing] ?? {};
  const field = (lastUsed ?? inputs?.[0])?.dataset.field ?? '1';
  const isLast = field === 'last' || (state.editing === 'customTexts' && Number(field) === LAST_TAB_POSITION);
  const tab = isLast ? LAST_TAB : numberedTab(Number(field));
  const text = isUnset(state.style, state) ? UNSET_TEXT : textForTab(state.style, tab, state);
  const length = [...characters.segment(text)].length;
  exampleMark.textContent = text;
  // Smaller sizes, so that up to CUSTOM_TEXT_LIMIT characters fit beside the title.
  exampleMark.className = length > 6 ? 'long' : length > 3 ? 'medium' : '';
  if (isPaused(state.settings)) exampleNote.textContent = 'Marks are paused';
  else if (!text) exampleNote.textContent = isLast ? 'The last tab gets no mark' : `Tab ${tab.number} gets no mark`;
  else if (isLast) exampleNote.textContent = `Ctrl+${LAST_TAB_POSITION} opens the last tab`;
  else if (tab.position) exampleNote.textContent = `Ctrl+${tab.position} opens this tab`;
  else exampleNote.textContent = `Tab ${tab.number}: no key unless it is last`;
}

function show() {
  const state = editing.state();
  const { settings, style } = state;
  const isCustom = style === CUSTOM_MARK_STYLE.id;
  const everyTab = marksEveryTab(settings);
  for (const radio of styles.querySelectorAll('input')) radio.checked = radio.value === style;
  custom.hidden = state.editing === null;
  fields.hidden = state.editing !== 'customTexts';
  listGroup.hidden = state.editing !== 'customList';
  for (const radio of scope.querySelectorAll('input')) radio.checked = radio.value === String(everyTab);
  everyTabHint.textContent = isCustom ? 'From your own list' : '1, 2, 3 and so on';
  keepLast.hidden = !everyTab || isCustom;
  keepLastBox.checked = showsLastTabMark(settings);
  activeTabBox.checked = marksActiveTab(settings);
  for (const { id } of MARK_STYLES) showStyleMark(id, state);
  pauseSwitch.checked = isPaused(settings);
  document.body.classList.toggle('paused', isPaused(settings));
  problem.textContent = state.problem;
  showTexts(state);
  showExample(state);
}

show();

styles.addEventListener('change', ({ target }) => editing.choose({ markStyle: target.value }));
scope.addEventListener('change', ({ target }) => editing.choose({ markEveryTab: target.value === 'true' }));
keepLastBox.addEventListener('change', () => editing.choose({ keepLastTabMark: keepLastBox.checked }));
activeTabBox.addEventListener('change', () => editing.choose({ markActiveTab: activeTabBox.checked }));

pauseSwitch.addEventListener('change', () => editing.choose({ paused: pauseSwitch.checked }));

// The keyboard shortcut can pause marks while the popup is open.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.paused) editing.settingsChanged({ paused: changes.paused.newValue });
});

// The key the browser has for pausing, which the user may have changed. The
// browser leaves it unset, without saying so, if another extension has it.
chrome.commands.getAll().then((commands) => {
  const key = commands.find(({ name }) => name === 'toggle-pause')?.shortcut;
  const pauseKey = document.getElementById('pause-key');
  const setKey = document.getElementById('set-pause-key');
  pauseKey.textContent = key;
  pauseKey.hidden = !key;
  setKey.hidden = Boolean(key);
  // A link cannot open a browser page.
  setKey.addEventListener('click', () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }));
}).catch(() => {});

// The custom style's area also holds buttons, which have no field name.
const isTextField = (target) => target.dataset.field !== undefined;

custom.addEventListener('focusin', ({ target }) => {
  if (!isTextField(target)) return;
  const { set } = target.dataset;
  textSets[set].lastUsed = target;
  showExample(editing.state());
});

function typed({ target }, composing) {
  const { set, field } = target.dataset;
  editing.typeText(set, field, target.value, { composing });
}

custom.addEventListener('input', (event) => typed(event, event.isComposing));
// The input event that commits a composition still counts as composing.
custom.addEventListener('compositionend', (event) => typed(event, false));

custom.addEventListener('focusout', ({ target }) => {
  if (isTextField(target)) editing.applyTexts();
});
custom.addEventListener('keydown', ({ key, isComposing, target }) => {
  // While composing, Enter belongs to the input method.
  if (key === 'Enter' && !isComposing && isTextField(target)) editing.applyTexts();
});

addTab.addEventListener('click', () => {
  editing.addTab();
  listTexts.inputs.at(-1).focus();
});
addLastTab.addEventListener('click', () => {
  editing.addLastTab();
  listTexts.lastTabInput.focus();
});

editing.load();

// Marks and About tabs, following the ARIA tabs pattern: one Tab stop, and the
// arrow keys, Home and End move between tabs and show the one they land on.
const tabList = document.getElementById('tabs');
const tabButtons = [...tabList.children];

function showSection(chosen) {
  showDetails(false);
  for (const button of tabButtons) {
    const isChosen = button === chosen;
    button.setAttribute('aria-selected', String(isChosen));
    button.tabIndex = isChosen ? 0 : -1;
    document.getElementById(button.getAttribute('aria-controls')).hidden = !isChosen;
  }
}

// About's own page of details, which About always opens without.
const aboutMain = document.getElementById('about-main');
const details = document.getElementById('details');
const openDetails = document.getElementById('open-details');
const closeDetails = document.getElementById('close-details');

function showDetails(isShown) {
  details.hidden = !isShown;
  aboutMain.hidden = isShown;
}

openDetails.addEventListener('click', () => {
  showDetails(true);
  closeDetails.focus();
});
closeDetails.addEventListener('click', () => {
  showDetails(false);
  openDetails.focus();
});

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
