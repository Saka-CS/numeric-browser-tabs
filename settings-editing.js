// Settings editing: what happens to the settings as the user changes them in the
// popup, or outside it while it is open, no DOM and no browser APIs. It decides what is saved and when, what a
// failed save undoes, what the custom style's texts start as, and what to report
// so that unapplied text survives the popup closing.
// Loads as a classic script in the popup, after core.js (`NumericTabsSettingsEditing`
// on the global), and via require in Node.
(function (root) {
  'use strict';

  const {
    CUSTOM_MARK_STYLE, markStyleInUse, marksEveryTab, customStyleTexts, customList, cleanCustomText,
  } = typeof require === 'function' ? require('./core.js') : root.NumericTabsCore;

  const isSame = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  // The custom style's two sets of texts, each by the setting it is saved in:
  // the value the settings give it, a typed value as it is to be saved, and a value
  // with the text of one field changed. A field is a shortcut position or tab
  // number, or 'last' for the list's last-tab text. The sets never touch each
  // other's setting.
  const TEXT_SETS = {
    customTexts: {
      saved: customStyleTexts,
      clean: (texts) => texts.map(cleanCustomText),
      withText: (texts, field, text) => texts.with(field - 1, text),
    },
    customList: {
      saved: customList,
      clean: ({ texts, lastTab }) => ({
        texts: texts.map(cleanCustomText),
        ...(lastTab !== undefined && { lastTab: cleanCustomText(lastTab) }),
      }),
      withText: (list, field, text) => (field === 'last'
        ? { ...list, lastTab: text }
        : { ...list, texts: list.texts.with(field - 1, text) }),
    },
  };

  // readSettings() and writeSettings(changes) are the browser's storage, each a
  // promise that rejects on failure. connect(onDisconnect) opens a connection to
  // the background and gives the function that sends it a report: the settings to
  // save if the popup closes. onChange() is called whenever state() may differ.
  function createSettingsEditing({ readSettings, writeSettings, connect, onChange }) {
    // The settings as storage has them, or until they have been read only those
    // saved here or changed elsewhere, and the changes being saved, oldest first, each
    // { changes, isSaved }.
    let stored = {};
    let isRead = false;
    const saving = [];
    const typed = {}; // each text set as typed, by its setting, until it is saved so
    let readFailed = false;
    let saveFailed = false;

    // The settings with the changes being saved, so a choice made before a save ends
    // builds on it.
    const current = () => Object.assign({}, stored, ...saving.map(({ changes }) => changes));

    const textsOf = (key) => typed[key] ?? TEXT_SETS[key].saved(current());

    // The typed texts, as they are to be saved, that differ from those in any of
    // the given settings, by setting.
    function typedChanges(...settings) {
      const changes = {};
      for (const [key, { saved, clean }] of Object.entries(TEXT_SETS)) {
        if (!typed[key]) continue;
        const texts = clean(typed[key]);
        if (settings.some((given) => !isSame(texts, saved(given)))) changes[key] = texts;
      }
      return changes;
    }

    const setInUse = () => (marksEveryTab(current()) ? 'customList' : 'customTexts');

    // Every value storage may have for a setting once the saves under way have
    // ended, whichever of them fail.
    const possible = () => [stored, ...saving.map(({ changes }) => ({ ...stored, ...changes }))];

    // Reads the settings, or waits for a read under way, so that choices made
    // before they are read stay in order.
    let reading = null;
    function read() {
      reading ??= readOnce().finally(() => { reading = null; });
      return reading;
    }

    async function readOnce() {
      try {
        const found = await readSettings();
        stored = { ...found, ...stored }; // anything already here is newer
        isRead = true;
        readFailed = false;
      } catch {
        readFailed = true;
      }
    }

    // Saves changed settings in one write. The write starts at once, since the
    // popup may close at any moment. If it fails, only its own changes are undone.
    async function save(changes) {
      saveFailed = false;
      const change = { changes: { ...changes }, isSaved: false };
      saving.push(change);
      try {
        await writeSettings(changes);
        change.isSaved = true;
      } catch {
        saving.splice(saving.indexOf(change), 1);
        saveFailed = true;
      }
      // An older change still being saved must not end up over a newer one.
      while (saving[0]?.isSaved) Object.assign(stored, saving.shift().changes);
      // Text typed since then, if only a space, stays as typed.
      for (const [key, { saved }] of Object.entries(TEXT_SETS)) {
        if (possible().every((settings) => isSame(typed[key], saved(settings)))) delete typed[key];
      }
      if (send) report();
      onChange();
    }

    // What the custom style starts with under the given settings, to save along
    // with a choice that brings up its nine texts or its list for the first time,
    // so a later change to the one never changes the other.
    function customStart(change, settings) {
      const chosen = { ...settings, ...change };
      // If the settings cannot be read, saved custom texts must not be replaced.
      if (!isRead || chosen.markStyle !== CUSTOM_MARK_STYLE.id) return {};
      const customTexts = customStyleTexts(settings);
      return marksEveryTab(chosen) ? { customTexts, customList: customList(settings) } : { customTexts };
    }

    // Unapplied text is also reported to the background, which saves it if the
    // popup closes first. A report is every typed text that storage does not have yet,
    // as it is to be saved, since a save under way may fail or not get out in
    // time. An idle background is stopped by the browser, ending the connection, so
    // a new one repeats the last report unless it was empty. Text an input method
    // is still composing is not reported.
    let send = null;
    let reported = {};
    let isComposing = false;

    function report() {
      if (!isComposing) reported = typedChanges(...possible());
      sendReport();
    }

    function sendReport() {
      send ??= connect(() => {
        send = null;
        if (Object.keys(reported).length > 0) sendReport();
      });
      send(reported);
    }

    function tidyTexts() {
      isComposing = false;
      for (const [key, { clean }] of Object.entries(TEXT_SETS)) {
        if (typed[key]) typed[key] = clean(typed[key]);
      }
    }

    function applyTexts() {
      tidyTexts();
      const changes = typedChanges(current());
      if (Object.keys(changes).length > 0) save(changes);
      onChange();
    }

    // Saves the list after a text was added or removed. It is reported too, or
    // closing the popup would save an earlier report over it.
    function changeList(list) {
      typed.customList = list;
      isComposing = false;
      report();
      applyTexts();
    }

    return {
      async load() {
        await read();
        onChange();
      },

      // Saves a new style or option, along with any text storage does not have
      // yet, which a new list can start from.
      async choose(change) {
        if (!isRead) await read();
        tidyTexts();
        const texts = typedChanges(...possible());
        const start = customStart(change, { ...current(), ...texts });
        const saved = save({ ...change, ...texts, ...start });
        onChange();
        await saved;
        if (isRead) return;
        await read();
        onChange();
      },

      // Storage changed, possibly from outside the popup: the keyboard shortcut
      // pauses marks while the popup is open. Storage reports changes in order, so
      // a value being saved here has now been stored, along with any older one. It
      // is forgotten, or the save ending later would put it over a newer change.
      settingsChanged(changes) {
        for (const [key, value] of Object.entries(changes)) {
          const at = saving.findIndex((change) => key in change.changes && isSame(change.changes[key], value));
          for (const change of saving.slice(0, at + 1)) delete change.changes[key];
          stored[key] = value;
        }
        onChange();
      },

      // The user typed in a field of a text set, given by its setting: the set may
      // no longer be the one being edited, since a choice that fails hides a field
      // while an input method is composing in it. `composing` says it still is.
      typeText(key, field, text, { composing = false } = {}) {
        typed[key] = TEXT_SETS[key].withText(textsOf(key), field, text);
        isComposing = composing;
        if (!composing) report();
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
        changeList({ ...textsOf('customList'), lastTab: cleanCustomText(textsOf('customTexts').at(-1)) });
      },

      removeLastTab() {
        changeList({ texts: textsOf('customList').texts });
      },

      // What the popup shows: the settings, the style in use, both text sets as
      // typed and which of them is being edited (its setting, or null for
      // neither), whether the custom style has texts yet, and what went wrong.
      // Settings that could not be read are the defaults with the choices made
      // since, and the custom style's texts are then unknown. Until the first read
      // ends, the style is null.
      state() {
        const settings = current();
        let style = markStyleInUse(settings).id;
        if (!isRead) style = settings.markStyle ?? (readFailed ? style : null);
        const isCustom = style === CUSTOM_MARK_STYLE.id;
        let problem = '';
        if (saveFailed) problem = 'Your choice could not be saved. Try again.';
        else if (readFailed) problem = 'Your settings could not be read.';
        return {
          settings,
          style,
          editing: isRead && isCustom ? setInUse() : null,
          customHasTexts: isRead && (isCustom || settings.customTexts !== undefined),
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
