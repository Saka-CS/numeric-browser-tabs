'use strict';
// The page seam: runs the real, unmodified content script and core as classic
// scripts in an isolated context against a fake page and fake browser, the way
// background.test.js runs the real service worker. Not a test file itself.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { fakeClock, fakeTimers } = require('./fakes.js');

const ROOT = path.join(__dirname, '..');
const readScript = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

// A stand-in for an EventTarget: listeners added, removed and dispatched by
// the test, with `once` honoured as a browser honours it.
function eventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, fn, options = {}) {
      const list = listeners.get(type) ?? [];
      list.push({ fn, once: options?.once === true });
      listeners.set(type, list);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (list) listeners.set(type, list.filter((listener) => listener.fn !== fn));
    },
    dispatch(type, event = {}) {
      const list = listeners.get(type) ?? [];
      listeners.set(type, list.filter((listener) => !listener.once));
      for (const { fn } of list) fn(event);
    },
  };
}

// The page the content script sees: a title that records every write, document
// and window events, navigation entries, and the extension's message listener.
function createFakePage({ title = '', readyState = 'complete', url = 'https://example.com/' } = {}) {
  const document = eventTarget();
  const window = eventTarget();
  const navigation = eventTarget();
  const navigator = { userActivation: { isActive: false } };
  const writes = [];
  const observers = new Set();
  let currentTitle = title;
  let loadState = readyState;
  let currentUrl = url;

  Object.defineProperties(document, {
    title: {
      get: () => currentTitle,
      set: (value) => {
        currentTitle = value;
        writes.push(value);
      },
    },
    readyState: { get: () => loadState },
  });
  navigation.currentEntry = { url: currentUrl };

  // The content script observes the whole document; the fake only has a
  // title to change, so an observer that accepts observe() is enough here.
  class MutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.connected = false;
      observers.add(this);
    }

    observe() {
      this.connected = true;
    }

    disconnect() {
      this.connected = false;
    }
  }

  return {
    document,
    window,
    navigation,
    navigator,
    MutationObserver,
    writes,
    get title() {
      return currentTitle;
    },
    setTitle(value) {
      document.title = value;
    },
    setReadyState(state) {
      loadState = state;
    },
    dispatchDocument(type, event) {
      document.dispatch(type, event);
    },
    dispatchWindow(type, event) {
      window.dispatch(type, event);
    },
    navigate({ navigationType = 'push', url: nextUrl = currentUrl, userActivated = false } = {}) {
      const from = { url: currentUrl };
      currentUrl = nextUrl;
      navigation.currentEntry.url = currentUrl;
      navigator.userActivation.isActive = userActivated;
      navigation.dispatch('currententrychange', { navigationType, from });
    },
  };
}

// The browser side: the extension the content script talks to. Position
// requests stay pending until the test answers them, so the title can be
// asserted while the reply is held.
function createFakeBrowser() {
  const pendingReplies = [];
  const messageListeners = [];
  const runtime = {
    id: 'fake-extension',
    lastError: undefined,
    sendMessage(message, callback) {
      pendingReplies.push({
        message,
        reply(position) {
          callback({ position });
        },
      });
    },
    onMessage: {
      addListener(fn) {
        messageListeners.push(fn);
      },
    },
  };

  return {
    chrome: { runtime },
    runtime,
    pendingReplies,
    pushPosition(position) {
      for (const fn of messageListeners) fn({ type: 'shortcutPosition', position });
    },
    releaseNext(position) {
      pendingReplies.shift()?.reply(position);
    },
  };
}

// Runs core.js and content.js in a fresh context over a fake page and browser.
// The returned clock and timers are the shared fakes the history-padding tests
// use; the test drives page and browser events through `page` and `browser`.
function loadPage(options = {}) {
  const clock = fakeClock();
  const timers = fakeTimers(clock);
  const page = createFakePage(options);
  const browser = createFakeBrowser();
  const context = vm.createContext({
    chrome: browser.chrome,
    document: page.document,
    window: page.window,
    navigator: page.navigator,
    navigation: page.navigation,
    setTimeout: timers.setTimer,
    clearTimeout: timers.clearTimer,
    MutationObserver: page.MutationObserver,
  });
  const runScript = (file) => vm.runInContext(readScript(file), context, { filename: file });
  runScript('core.js');
  runScript('content.js');

  return { page, browser, clock, timers, context };
}

module.exports = { loadPage, createFakePage, createFakeBrowser };
