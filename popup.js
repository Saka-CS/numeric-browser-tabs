// Toolbar popup (glue): shows the mark styles, the custom style's nine texts and
// its custom list, the options for marking every tab and the active tab, and the
// pause switch with its key, and switches between the Marks and About tabs. Every
// change goes to the settings editing module, which decides what to save, and the
// popup shows the module's state. A pause made with the keyboard shortcut is passed
// to it too. The popup never messages browser tabs: the background reacts to the
// saved settings changing.
'use strict';

const {
  LAST_TAB_POSITION, CUSTOM_TEXT_LIMIT, PRESET_MARK_STYLES, CUSTOM_MARK_STYLE,
  markStyleById, marksEveryTab, marksActiveTab, showsLastTabMark, cleanCustomText, isPaused,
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
const activeTabBox = document.getElementById('mark-active-tab');
const pauseSwitch = document.getElementById('pause');
const problem = document.getElementById('problem');

document.getElementById('limit').textContent =
  `Up to ${CUSTOM_TEXT_LIMIT} characters each. Leave one blank for no mark.`;

const exampleTitle = (text) => (text ? `${text} GitHub` : 'GitHub');

function exampleTab(text) {
  const tab = document.createElement('span');
  tab.className = 'tab';
  tab.dir = 'auto'; // as the browser lays out a tab's title
  tab.textContent = exampleTitle(text);
  return tab;
}

// The tabs whose texts are each style's two examples: the first, and the last
// tab while it shows the last-tab mark, or else one with a two-digit tab number.
const FIRST_TAB = { number: 1, position: 1, isLast: false };
const LAST_TAB = { number: LAST_TAB_POSITION, position: LAST_TAB_POSITION, isLast: true };
const TWELFTH_TAB = { number: 12, position: null, isLast: false };
const secondExample = (settings) => (showsLastTabMark(settings)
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

const MARK_STYLES = [...PRESET_MARK_STYLES, CUSTOM_MARK_STYLE];
styles.append(...MARK_STYLES.map(styleRow));

// Shows a style's two examples, or a hint for a custom style without texts.
// Unchanged ones are left alone, so a click on them is never interrupted.
function showExamples(id, { settings, customHasTexts, customTexts, customList }) {
  const radio = styles.querySelector(`[value="${id}"]`);
  let description = 'Your own text or emoji';
  let examples;
  if (id !== CUSTOM_MARK_STYLE.id || customHasTexts) {
    // The custom style is shown with its texts as typed.
    const { textForTab } = markStyleById(id, { ...settings, customTexts, customList });
    const { tab, name } = secondExample(settings);
    const [first, second] = [textForTab(FIRST_TAB), textForTab(tab)];
    examples = [exampleTab(first), exampleTab(second)];
    description = `First tab: ${exampleTitle(first)}. ${name}: ${exampleTitle(second)}.`;
  } else {
    const hint = document.createElement('span');
    hint.className = 'hint';
    hint.textContent = description;
    examples = [hint];
  }
  if (radio.getAttribute('aria-description') === description) return;
  radio.setAttribute('aria-description', description);
  const row = radio.closest('.style');
  const [, ...old] = row.children;
  for (const example of old) example.remove();
  row.append(...examples);
}

// A labelled text field, and what the preview calls it. `set` and `field` are
// what the settings editing module knows it by.
function textField(set, field, name, previewName) {
  const input = document.createElement('input');
  input.type = 'text';
  input.dir = 'auto';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-describedby', 'limit');
  input.dataset.set = set;
  input.dataset.field = field;
  input.dataset.previewName = previewName;
  const label = document.createElement('label');
  label.append(name, input);
  return { input, label };
}

// The fields of the custom style's two sets of texts, by setting, each with the
// field to preview (the one last used).
const nineTexts = {
  inputs: Array.from({ length: LAST_TAB_POSITION }, (_, i) => {
    const position = i + 1;
    const { input, label } = textField(
      'customTexts', position, position === LAST_TAB_POSITION ? `${position} (last tab)` : String(position), String(position));
    fields.append(label);
    return input;
  }),
  previewed: null,
};
const listTexts = {
  inputs: [],
  lastTabInput: null, // the last tab's field, while added
  previewed: null,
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
  const { input, item } = listItem(textField('customList', number, `Tab ${number}`, `tab ${number}`));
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
  const { input, item } = listItem(textField('customList', 'last', 'Last tab', 'last tab'));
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

// Takes a list field out of the popup, and out of the preview.
function forget(input) {
  itemOf(input).remove();
  if (listTexts.previewed === input) listTexts.previewed = null;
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

// Shows how a tab will look with the text in the field last used.
function showPreview(key) {
  const { previewed, inputs } = textSets[key];
  const input = previewed ?? inputs[0];
  document.getElementById('preview-label').textContent = `Preview of ${input.dataset.previewName}`;
  document.getElementById('preview').textContent = exampleTitle(cleanCustomText(input.value));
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
  everyTabBox.checked = everyTab;
  everyTabHint.textContent = isCustom
    ? 'Uses a list of your own texts, one for each tab you add.'
    : 'Marks tabs without a shortcut too, by their tab number.';
  keepLast.hidden = !everyTab || isCustom;
  keepLastBox.checked = showsLastTabMark(settings);
  activeTabBox.checked = marksActiveTab(settings);
  document.getElementById('second-example').textContent = secondExample(settings).heading;
  for (const { id } of MARK_STYLES) showExamples(id, state);
  pauseSwitch.checked = isPaused(settings);
  problem.textContent = state.problem;
  showTexts(state);
  if (state.editing) showPreview(state.editing);
}

show();

styles.addEventListener('change', ({ target }) => editing.choose({ markStyle: target.value }));
everyTabBox.addEventListener('change', () => editing.choose({ markEveryTab: everyTabBox.checked }));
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
  textSets[set].previewed = target;
  showPreview(set);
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
