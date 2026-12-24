// Toolbar popup (glue): shows the mark styles and saves the one picked. It
// never messages tabs: the background reacts to the saved setting changing.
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
