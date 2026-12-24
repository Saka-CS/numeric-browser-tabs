// Toolbar popup (glue): shows the mark styles, saves the one picked, the custom
// style's texts and the options for marking every tab, and switches between the
// Marks and About tabs. It never messages browser tabs: the background reacts to
// the saved settings changing.
'use strict';

const {
  LAST_TAB_POSITION, CUSTOM_TEXT_LIMIT, PRESET_MARK_STYLES, CUSTOM_MARK_STYLE,
  markStyleInUse, marksEveryTab, keepsLastTabMark, customStyleTexts, cleanCustomText,
} = globalThis.NumericTabsCore;

const styles = document.getElementById('styles');
const custom = document.getElementById('custom');
const fields = document.getElementById('fields');
const everyTab = document.getElementById('every-tab');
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

// The custom style only has texts for shortcut positions, so it gives the 12th
// tab none.
function showCustomExamples(texts) {
  showExamples(customRow, texts && [texts[0], countsStraightThrough() ? '' : texts.at(-1)]);
}

styles.append(...[...PRESET_MARK_STYLES, CUSTOM_MARK_STYLE].map(styleRow));
const customRow = styles.lastElementChild;
showPresetExamples();
showCustomExamples(null);

// The custom style's fields, one for each shortcut position.
const inputs = Array.from({ length: LAST_TAB_POSITION }, (_, i) => {
  const position = i + 1;
  const input = document.createElement('input');
  input.type = 'text';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('aria-describedby', 'limit');
  const label = document.createElement('label');
  label.append(position === LAST_TAB_POSITION ? `${position} (last tab)` : String(position), input);
  fields.append(label);
  return input;
});

const typedTexts = () => inputs.map((input) => cleanCustomText(input.value));

// Shows how a tab will look with the text in the field last used.
let previewed = 0;
function showPreview() {
  const texts = typedTexts();
  document.getElementById('preview-label').textContent = `Preview of ${previewed + 1}`;
  document.getElementById('preview').textContent = exampleTitle(texts[previewed]);
  showCustomExamples(texts);
}

async function readSettings() {
  settings ??= await chrome.storage.local.get();
}

function showSettings() {
  const { id } = markStyleInUse(settings);
  for (const radio of styles.querySelectorAll('input')) radio.checked = radio.value === id;
  custom.hidden = id !== CUSTOM_MARK_STYLE.id;
  everyTab.hidden = !custom.hidden;
  everyTabBox.checked = marksEveryTab(settings);
  keepLast.hidden = !marksEveryTab(settings);
  keepLastBox.checked = keepsLastTabMark(settings);
  showPresetExamples();
  if (settings?.customTexts === undefined) return;
  customStyleTexts(settings).forEach((text, i) => { inputs[i].value = text; });
  showPreview();
}

// Saves changed settings in one write.
async function write(changes) {
  problem.textContent = '';
  try {
    await chrome.storage.local.set(changes);
    if (settings) settings = { ...settings, ...changes };
  } catch {
    problem.textContent = 'Your choice could not be saved. Try again.';
  }
}

styles.addEventListener('change', async ({ target }) => {
  const changes = { markStyle: target.value };
  if (target.value === CUSTOM_MARK_STYLE.id) {
    // If the settings cannot be read, saved custom texts must not be replaced.
    await readSettings().catch(() => {});
    if (settings) changes.customTexts = customStyleTexts(settings);
  }
  await write(changes);
  await readSettings().catch(() => {});
  showSettings();
});

async function saveOption(changes) {
  await write(changes);
  await readSettings().catch(() => {});
  showSettings();
}

everyTabBox.addEventListener('change', () => saveOption({ markEveryTab: everyTabBox.checked }));
keepLastBox.addEventListener('change', () => saveOption({ keepLastTabMark: keepLastBox.checked }));

fields.addEventListener('focusin', ({ target }) => {
  previewed = inputs.indexOf(target);
  showPreview();
});

// Half-typed text only goes to the background, which saves it if the popup
// closes before it is applied here. An idle background is stopped by the
// browser, ending the connection, so a new one repeats the last report while
// something is still unapplied. Text an input method is still composing is not
// reported.
let port = null;
let reported = null;

function report(customTexts) {
  reported = customTexts;
  if (!port) {
    port = chrome.runtime.connect({ name: 'popup' });
    port.onDisconnect.addListener(() => {
      port = null;
      if (hasUnappliedTexts()) report(reported);
    });
  }
  port.postMessage({ customTexts });
}

const hasUnappliedTexts = () => typedTexts().some((text, i) => text !== settings.customTexts[i]);

fields.addEventListener('input', (event) => {
  showPreview();
  if (!event.isComposing) report(typedTexts());
});
// The input event that commits a composition still counts as composing.
fields.addEventListener('compositionend', () => report(typedTexts()));

// Applies the typed texts, on Enter or on leaving a field. A field is only
// tidied now, never while typing, so an input method composing a character is
// not disturbed.
function applyTexts({ target }) {
  if (hasUnappliedTexts()) write({ customTexts: typedTexts() });
  const clean = cleanCustomText(target.value);
  if (target.value !== clean) target.value = clean;
}

fields.addEventListener('focusout', applyTexts);
fields.addEventListener('keydown', (event) => {
  // While composing, Enter belongs to the input method.
  if (event.key === 'Enter' && !event.isComposing) applyTexts(event);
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
