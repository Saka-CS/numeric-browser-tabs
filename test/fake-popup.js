'use strict';
// The settings editing module as an open popup has it, against in-memory
// storage and an in-memory background. Not a test file itself.
const { createSettingsEditing } = require('../settings-editing.js');

const copy = (value) => JSON.parse(JSON.stringify(value));
const settle = () => new Promise(setImmediate);

// `popup.stored` is what storage holds. Reads and writes finish by themselves
// unless held: with holdWrites() or holdReads(), each one waits in
// `popup.writes` or `popup.reads` until the test calls its finish() or fail().
// A held read finishes with what storage held when it began, as the browser runs
// storage calls in the order they were made. failReads and failWrites make them
// fail by themselves. holdFirstRead gives the popup before its settings are read.
// `popup.written` lists every write asked for.
async function openPopup(settings = {}, { failReads = false, holdFirstRead = false } = {}) {
  let connection = null; // the background's end: its last report, and onDisconnect
  let holdsReads = holdFirstRead;
  let holdsWrites = false;
  const operation = (run, held, waiting, fails) => new Promise((resolve, reject) => {
    const op = {
      finish: () => { resolve(run()); return settle(); },
      fail: () => { reject(new Error('storage failed')); return settle(); },
    };
    if (held) waiting.push(op);
    else if (fails) op.fail();
    else op.finish();
  });

  const popup = {
    stored: copy(settings),
    failReads,
    failWrites: false,
    reads: [],
    writes: [],
    written: [],
    changes: 0,
    holdReads: () => { holdsReads = true; },
    holdWrites: () => { holdsWrites = true; },
    settle,
    // What the background would save if the popup closed now, or null.
    report: () => connection?.report ?? null,
    isConnected: () => connection !== null,
    // The browser stops an idle background, which forgets the report.
    async stopBackground() {
      const { onDisconnect } = connection;
      connection = null;
      onDisconnect();
      await settle();
    },
    // The popup going away: writes still held are lost, and the background saves
    // the last report, as background.js does.
    close() {
      if (connection?.report) Object.assign(popup.stored, connection.report);
      return popup.stored;
    },
  };

  popup.editing = createSettingsEditing({
    readSettings() {
      const found = copy(popup.stored);
      return operation(() => found, holdsReads, popup.reads, popup.failReads);
    },
    writeSettings(changes) {
      const written = copy(changes);
      popup.written.push(written);
      return operation(() => { Object.assign(popup.stored, written); }, holdsWrites, popup.writes, popup.failWrites);
    },
    connect(onDisconnect) {
      const opened = { report: null, onDisconnect };
      connection = opened;
      return (report) => { opened.report = copy(report); };
    },
    onChange: () => { popup.changes++; },
  });
  popup.state = popup.editing.state;
  // The user typing in a field that is shown.
  popup.type = (...typed) => popup.editing.typeText(popup.state().editing, ...typed);
  const loading = popup.editing.load();
  if (!holdFirstRead) await loading;
  return popup;
}

module.exports = { openPopup };
