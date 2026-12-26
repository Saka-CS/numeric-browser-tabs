// Settings editing: what happens to the settings as the user changes them in the
// popup, no DOM and no browser APIs. It decides what is saved and when, what a
// failed save undoes, what the custom style's texts start as, and what to report
// so that text still being typed survives the popup closing.
// Loads as a classic script in the popup, after core.js (`NumericTabsSettingsEditing`
// on the global), and via require in Node.
(function (root) {
  'use strict';

  const {
    CUSTOM_MARK_STYLE, markStyleInUse, marksEveryTab, customStyleTexts, customList, cleanCustomText,
  } = typeof require === 'function' ? require('./core.js') : root.NumericTabsCore;

  const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // The custom style's two sets of texts, each by the setting it is saved in:
  // the value the settings give it, and a typed value as it is to be saved. They
  // never touch each other's setting.
  const TEXT_SETS = {
    customTexts: {
      saved: customStyleTexts,
      clean: (texts) => texts.map(cleanCustomText),
    },
    customList: {
      saved: customList,
      clean: ({ texts, lastTab }) => ({
        texts: texts.map(cleanCustomText),
        ...(lastTab !== undefined && { lastTab: cleanCustomText(lastTab) }),
      }),
    },
  };

  // readSettings() and writeSettings(changes) are the browser's storage, each a
  // promise that rejects on failure. connect(onDisconnect) opens a connection to
  // the background and gives the function that sends it a report: the settings to
  // save if the popup closes. onChange() is called whenever state() may differ.
  function createSettingsEditing({ readSettings, writeSettings, connect, onChange }) {
    // The settings as storage has them, or null until they have been read, and the
    // changes being saved, oldest first, each { changes, isSaved }.
    let stored = null;
    const saving = [];
    const typed = {}; // each text set as typed, by its setting, until it is saved so
    let problem = '';

    // The settings with the changes being saved, so a choice made before a save ends
    // builds on it.
    const current = () => stored && Object.assign({}, stored, ...saving.map(({ changes }) => changes));

    const textsOf = (key) => typed[key] ?? TEXT_SETS[key].saved(current());
    const typedChange = (key) => ({ [key]: TEXT_SETS[key].clean(textsOf(key)) });
    const hasUnappliedTexts = (key) => !isSame(typedChange(key)[key], TEXT_SETS[key].saved(current()));
    const setInUse = () => (marksEveryTab(current()) ? 'customList' : 'customTexts');

    async function read() {
      try {
        stored ??= await readSettings();
      } catch {
        // Unread settings are shown as the defaults.
      }
    }

    // Saves changed settings in one write, and says whether that worked. The write
    // starts at once, since the popup may close at any moment. If it fails, only
    // its own changes are undone.
    async function save(changes) {
      problem = '';
      const change = { changes, isSaved: false };
      if (stored) saving.push(change);
      try {
        await writeSettings(changes);
        change.isSaved = true;
        // Text typed since then, if only a space, stays as typed.
        for (const key of Object.keys(TEXT_SETS)) {
          if (isSame(typed[key], changes[key])) delete typed[key];
        }
      } catch {
        if (saving.includes(change)) saving.splice(saving.indexOf(change), 1);
        problem = 'Your choice could not be saved. Try again.';
      }
      // An older change still being saved must not end up over a newer one.
      while (saving[0]?.isSaved) Object.assign(stored, saving.shift().changes);
      onChange();
      return change.isSaved;
    }

    // What the custom style starts with, to save along with a choice that brings up
    // its nine texts or its list for the first time, so a later change to the one
    // never changes the other.
    function customStart(change) {
      const settings = current();
      const chosen = { ...settings, ...change };
      // If the settings cannot be read, saved custom texts must not be replaced.
      if (!settings || chosen.markStyle !== CUSTOM_MARK_STYLE.id) return {};
      const customTexts = customStyleTexts(settings);
      return marksEveryTab(chosen) ? { customTexts, customList: customList(settings) } : { customTexts };
    }

    // Half-typed text only goes to the background, which saves it if the popup
    // closes before it is applied here. A report is the setting as it is to be
    // saved, so it says which set of texts it is for. An idle background is stopped
    // by the browser, ending the connection, so a new one repeats the last report
    // while something is still unapplied.
    let send = null;
    let reported = null;

    function report(key) {
      reported = { key, change: typedChange(key) };
      sendReport();
    }

    function sendReport() {
      send ??= connect(() => {
        send = null;
        if (hasUnappliedTexts(reported.key)) sendReport();
      });
      send(reported.change);
    }

    function applyTexts() {
      const key = setInUse();
      if (hasUnappliedTexts(key)) save(typedChange(key));
      typed[key] = typedChange(key)[key];
      onChange();
    }

    // Saves the list after a text was added or removed. It is reported too, or
    // closing the popup would save an earlier report over it.
    function changeList(list) {
      typed.customList = list;
      report('customList');
      applyTexts();
    }

    return {
      async load() {
        await read();
        onChange();
      },

      // Saves a new style or option.
      async choose(change) {
        if (!stored) await read();
        const isSaved = save({ ...change, ...customStart(change) });
        if (stored) onChange();
        if (await isSaved && stored) return;
        await read();
        onChange();
      },

      // The user typed in a field of the set being edited: the one for a shortcut
      // position or tab number, or 'last' for the list's last-tab text. Text an
      // input method is still composing is not reported.
      typeText(field, text, { composing = false } = {}) {
        const key = setInUse();
        const texts = textsOf(key);
        if (key === 'customTexts') typed[key] = texts.with(field - 1, text);
        else if (field === 'last') typed[key] = { ...texts, lastTab: text };
        else typed[key] = { ...texts, texts: texts.texts.with(field - 1, text) };
        if (!composing) report(key);
        onChange();
      },

      // Saves the typed texts, on Enter or on leaving a field. They are only
      // tidied now, never while typing, so an input method composing a character
      // is not disturbed.
      applyTexts,

      addTab() {
        const list = textsOf('customList');
        changeList({ ...list, texts: [...list.texts, ''] });
      },

      // Only the highest-numbered text can be removed, and never tab 1's.
      removeTab() {
        const list = textsOf('customList');
        if (list.texts.length > 1) changeList({ ...list, texts: list.texts.slice(0, -1) });
      },

      // The last tab's text starts as the one the nine have for it.
      addLastTab() {
        changeList({ ...textsOf('customList'), lastTab: customStyleTexts(current()).at(-1) });
      },

      removeLastTab() {
        changeList({ texts: textsOf('customList').texts });
      },

      // What the popup shows: the settings, the style in use, both text sets as
      // typed and which of them is being edited (its setting, or null for
      // neither), whether the custom style has texts yet, and what went wrong.
      state() {
        const settings = current();
        const style = markStyleInUse(settings).id;
        const isCustom = style === CUSTOM_MARK_STYLE.id;
        return {
          settings: settings ?? {},
          style,
          editing: isCustom ? setInUse() : null,
          customHasTexts: isCustom || settings?.customTexts !== undefined,
          customTexts: textsOf('customTexts'),
          customList: textsOf('customList'),
          problem,
        };
      },
    };
  }

  const api = { createSettingsEditing };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.NumericTabsSettingsEditing = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
