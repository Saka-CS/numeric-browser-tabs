// Toolbar popup (glue): shows the mark styles and saves the one picked, and
// switches between the Marks and About tabs. It never messages browser tabs:
// the background reacts to the saved setting changing.
'use strict';

const { PRESET_MARK_STYLES, markStyleInUse } = globalThis.NumericTabsCore;

const styles = document.getElementById('styles');
const problem = document.getElementById('problem');

function exampleTab(text) {
  const tab = document.createElement('span');
  tab.className = 'tab';
  tab.textContent = `${text} GitHub`;
  return tab;
}

// One row: a radio button named after the style and described by its examples.
function styleRow({ id, name, texts }) {
  const radio = document.createElement('input');
  radio.type = 'radio';
  radio.name = 'markStyle';
  radio.value = id;
  radio.setAttribute('aria-label', name);
  radio.setAttribute('aria-description', `First tab: ${texts[0]} GitHub. Last tab: ${texts[8]} GitHub.`);

  const choice = document.createElement('span');
  choice.className = 'choice';
  choice.append(radio, name);

  const row = document.createElement('label');
  row.className = 'style';
  row.append(choice, exampleTab(texts[0]), exampleTab(texts[8]));
  return row;
}

async function showStyleInUse() {
  const { id } = markStyleInUse(await chrome.storage.local.get().catch(() => ({})));
  for (const radio of styles.querySelectorAll('input')) radio.checked = radio.value === id;
}

styles.append(...PRESET_MARK_STYLES.map(styleRow));
styles.addEventListener('change', async (event) => {
  problem.textContent = '';
  try {
    await chrome.storage.local.set({ markStyle: event.target.value });
  } catch {
    problem.textContent = 'Your choice could not be saved. Try again.';
    await showStyleInUse();
  }
});
showStyleInUse();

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
