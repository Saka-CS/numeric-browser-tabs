'use strict';
// The page seam: runs the real, unmodified content script and core as classic
// scripts in an isolated context against a fake page and fake browser, the way
// background.test.js runs the real service worker. Not a test file itself.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { fakeClock, fakeTimers } = require('./fakes.js');
const { defaultMark } = require('./title-helpers.js');

const ROOT = path.join(__dirname, '..');
const readScript = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

// A stand-in for an EventTarget: listeners added, removed and dispatched by
// the test, with `once` honoured as a browser honours it. Kept custom rather
// than using Node's EventTarget so tests dispatch plain event objects
// synchronously and a throwing listener fails at the dispatch site instead of
// surfacing later as an uncaught exception.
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

// A title as document.title reads it back in Chromium (checked in 159): runs of
// spaces and control characters, U+000B aside, become one space, and none is
// left at the ends.
const readBack = (title) => title.replace(/[\u0000-\u000a\u000c-\u0020\u007f]+/g, ' ').replace(/^ | $/g, '');

// The page the content script sees: a title that records the extension's
// writes, document and window events, navigation entries, and title mutation
// observation whose notices wait for the test to flush them. Its head holds only
// application-name tags: `appNames` are the page's own, and `hasHead` is false
// for a document without a head, such as an SVG image.
function createFakePage({
  title = '', readyState = 'complete', url = 'https://example.com/', appNames = [], hasHead = true,
} = {}) {
  const document = eventTarget();
  const window = eventTarget();
  const navigation = eventTarget();
  const navigator = { userActivation: { isActive: false } };
  const writes = [];
  const observers = new Set();
  let currentTitle = title;
  let loadState = readyState;
  let currentUrl = url;

  // Every title or tag change, the extension's or the page's own, is a mutation the
  // observer notices only when the test flushes it, as a browser delivers
  // MutationObserver callbacks asynchronously rather than inside the write.
  function titleMutated() {
    for (const observer of observers) {
      if (observer.connected) observer.pending += 1;
    }
  }

  let headTags = [];
  const createTag = (fields = {}) => {
    const tag = {
      ...fields,
      get isConnected() { return headTags.includes(tag); },
      remove() {
        headTags = headTags.filter((other) => other !== tag);
        titleMutated();
      },
    };
    return tag;
  };
  document.createElement = () => createTag();
  document.head = hasHead ? {
    append: (tag) => { headTags.push(tag); titleMutated(); },
    // The one query made: the tags that give the page an app name. Like the
    // browser, it passes over a blank one.
    querySelectorAll: () => headTags.filter(({ name, content }) => name === 'application-name' && content),
  } : null;
  const addAppName = (content) => {
    headTags.push(createTag({ name: 'application-name', content }));
    titleMutated();
  };
  appNames.forEach(addAppName);

  Object.defineProperties(document, {
    title: {
      get: () => readBack(currentTitle),
      set: (value) => {
        currentTitle = value;
        writes.push(value);
        titleMutated();
      },
    },
    readyState: { get: () => loadState },
  });
  navigation.currentEntry = { url: currentUrl };

  // The content script observes the whole document; the fake only has a
  // title to change, so each connected observer queues one notice per change.
  class MutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.connected = false;
      this.pending = 0;
      observers.add(this);
    }

    observe() {
      this.connected = true;
    }

    disconnect() {
      this.connected = false;
      this.pending = 0;
    }
  }

  // Delivers each observer's queued notices once. Returns whether anything
  // was delivered.
  function flushTitleChanges() {
    let delivered = false;
    for (const observer of observers) {
      if (!observer.connected || observer.pending === 0) continue;
      const records = Array.from({ length: observer.pending }, () => ({ type: 'title' }));
      observer.pending = 0;
      observer.callback(records, observer);
      delivered = true;
    }
    return delivered;
  }

  // Flushes until no title notice is left, for tests that do not control the
  // timing by hand. The content script's own writes settle without more writes.
  function settle() {
    for (let rounds = 0; flushTitleChanges(); rounds++) {
      if (rounds > 100) throw new Error('the content script keeps reacting to its own changes');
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
      return readBack(currentTitle);
    },
    get pendingTitleChanges() {
      let pending = 0;
      for (const observer of observers) if (observer.connected) pending += observer.pending;
      return pending;
    },
    // The application names in the page's head, in order, and the page adding
    // one of its own or emptying its head.
    get appNames() {
      return headTags.map(({ content }) => content);
    },
    addAppName,
    clearHead() {
      headTags = [];
      titleMutated();
    },
    // The page writing its app name into the first tag it finds. An attribute
    // change, which the content script does not observe.
    editAppName(content) {
      headTags[0].content = content;
    },
    // A change elsewhere in the document.
    changeBody: titleMutated,
    flushTitleChanges,
    settle,
    // The page setting its own title: a real mutation, but not a title write
    // made by the extension, so it is not recorded in `writes`.
    setTitle(value) {
      currentTitle = value;
      titleMutated();
    },
    setReadyState(state) {
      loadState = state;
    },
    // A document finishing parsing: the state becomes interactive and
    // DOMContentLoaded fires at the document.
    domContentLoaded() {
      loadState = 'interactive';
      document.dispatch('DOMContentLoaded', { type: 'DOMContentLoaded' });
    },
    // Every resource loaded: the state becomes complete and load fires at the
    // window.
    load() {
      loadState = 'complete';
      window.dispatch('load', { type: 'load' });
    },
    // A page coming back from the back/forward cache: pageshow fires at the
    // window with persisted set.
    restoreFromCache() {
      window.dispatch('pageshow', { type: 'pageshow', persisted: true });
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
    // navigation.updateCurrentEntry: the current entry's state changes without
    // a navigation, reported with no navigation type, the same URL, and no
    // active user gesture.
    updateCurrentEntry() {
      const from = { url: currentUrl };
      navigator.userActivation.isActive = false;
      navigation.dispatch('currententrychange', { navigationType: null, from });
    },
  };
}

// The browser side: the extension the content script talks to. Position
// requests stay pending until the test answers them, so the title can be
// asserted while the reply is held. Replies and pushes carry the default
// style's mark for the position unless the test gives another.
function createFakeBrowser({ sendsFail = false } = {}) {
  const pendingReplies = [];
  const messageListeners = [];
  let identityLost = false;
  let callsFail = sendsFail;
  const runtime = {
    // An extension reload leaves the old copy without a runtime identity: its
    // `chrome.runtime.id` is gone, so it can no longer reach the extension.
    get id() {
      return identityLost ? undefined : 'fake-extension';
    },
    lastError: undefined,
    sendMessage(message, callback) {
      // An invalidated extension context makes calls into it throw.
      if (callsFail) throw new Error('Extension context invalidated.');
      pendingReplies.push({
        message,
        reply(position, mark = defaultMark(position)) {
          callback({ position, mark });
        },
      });
    },
    onMessage: {
      addListener(fn) {
        messageListeners.push(fn);
      },
    },
  };

  function pushMessage(message) {
    for (const fn of messageListeners) fn(message);
  }

  return {
    chrome: { runtime },
    runtime,
    pendingReplies,
    becomeOrphan() {
      identityLost = true;
    },
    pushMessage,
    pushPosition(position, mark = defaultMark(position)) {
      pushMessage({ type: 'shortcutPosition', position, mark });
    },
    releaseNext(position, mark) {
      pendingReplies.shift()?.reply(position, mark);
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
  const browser = createFakeBrowser(options.browser);
  // The content script's core time budget reads Date.now; it must advance
  // with the same fake clock as the timers the script schedules through.
  class FakeDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(clock.now());
      else super(...args);
    }

    static now() {
      return clock.now();
    }
  }
  const context = vm.createContext({
    chrome: browser.chrome,
    document: page.document,
    window: page.window,
    navigator: page.navigator,
    navigation: page.navigation,
    setTimeout: timers.setTimer,
    clearTimeout: timers.clearTimer,
    MutationObserver: page.MutationObserver,
    Date: FakeDate,
  });
  const runScript = (file) => vm.runInContext(readScript(file), context, { filename: file });
  runScript('core.js');
  runScript('content.js');

  return {
    page,
    browser,
    clock,
    timers,
    context,
    // Runs content.js again in the same global context, as a re-injection
    // does: the new copy finds the takeover handle and stops the previous one.
    reinject: () => runScript('content.js'),
    // Simulates an extension reload: the next copy injected talks to a fresh
    // extension context, while the previous copy keeps the runtime it had.
    // Returns the new fake browser.
    reloadExtension() {
      const next = createFakeBrowser();
      context.chrome = next.chrome;
      return next;
    },
    flushTitleChanges: () => page.flushTitleChanges(),
    settle: () => page.settle(),
  };
}

module.exports = { loadPage, createFakePage, createFakeBrowser };
