// Core: every marking decision, no browser APIs.
// Loads as a classic content script, via importScripts in a classic service
// worker (both expose `NumericTabsCore` on the global), and via require in Node.
(function (root) {
  'use strict';

  const LAST_TAB_POSITION = 9;
  const MARKED_BY_INDEX = 8; // tabs 1-8 are reached by their index

  // Shortcut position (1-9) for each tab index, or null where no Ctrl+digit
  // reaches the tab. Positions are raw tab indexes, so unmarkable tabs count.
  function shortcutPositionsForWindow(tabCount) {
    const positions = [];
    for (let index = 0; index < tabCount; index++) {
      if (index < MARKED_BY_INDEX) {
        positions.push(index + 1);
      } else if (index === tabCount - 1) {
        positions.push(LAST_TAB_POSITION);
      } else {
        positions.push(null);
      }
    }
    return positions;
  }

  // Tab number (or null) for each tab of a window, as a Map by tab id in strip
  // order. Ctrl+digit skips tabs hidden in a collapsed group, so they are left
  // out of the count and the visible tabs number among themselves.
  function tabNumbersByTabId(tabs, collapsedGroupIds) {
    const collapsed = new Set(collapsedGroupIds);
    const ordered = [...tabs].sort((a, b) => a.index - b.index);
    let count = 0;
    return new Map(ordered.map((tab) => [tab.id, collapsed.has(tab.groupId) ? null : ++count]));
  }

  // Shortcut position (or null) for each tab of a window, as a Map by tab id,
  // from their tab numbers. Hidden tabs have neither.
  function shortcutPositionsByTabId(tabNumbers) {
    const visibleCount = [...tabNumbers.values()].filter((number) => number !== null).length;
    const positions = shortcutPositionsForWindow(visibleCount);
    return new Map([...tabNumbers].map(
      ([tabId, number]) => [tabId, number === null ? null : positions[number - 1]]));
  }

  // A sleeping tab is never woken just to be marked.
  function isSleeping(tab) {
    return tab.discarded === true || tab.status === 'unloaded';
  }

  // Whether a tab update (a tabs.onUpdated change) means the tab should be sent
  // its shortcut position: it finished loading, or woke from sleep.
  function tabUpdateNeedsPosition(change) {
    return change.status === 'complete' || change.discarded === false;
  }

  // Unicode has circled numbers up to 50, in three separate ranges: ①-⑳ from
  // U+2460, ㉑-㉟ from U+3251 and ㊱-㊿ from U+32B1. Later numbers are plain.
  function circledNumber(number) {
    if (number <= 20) return String.fromCodePoint(0x2460 + number - 1);
    if (number <= 35) return String.fromCodePoint(0x3251 + number - 21);
    if (number <= 50) return String.fromCodePoint(0x32b1 + number - 36);
    return String(number);
  }

  // Superscripts are not contiguous in Unicode: ¹²³ are U+00B9, U+00B2, U+00B3;
  // ⁴-⁹ are U+2074-U+2079.
  const superscriptNumber = (number) =>
    String(number).replace(/\d/g, (digit) => '⁰¹²³⁴⁵⁶⁷⁸⁹'[digit]);

  // A preset: textFor gives its text for any number, and texts those for the
  // shortcut positions 1-9, in order.
  function presetMarkStyle(id, name, textFor) {
    const texts = Array.from({ length: LAST_TAB_POSITION }, (_, i) => textFor(i + 1));
    return { id, name, texts, textFor };
  }

  // The preset mark styles on offer. A style's id is what the settings save.
  // The first is the default.
  const PRESET_MARK_STYLES = [
    presetMarkStyle('circled', 'Circled', circledNumber),
    presetMarkStyle('superscript', 'Superscript', superscriptNumber),
    presetMarkStyle('plain', 'Plain', (number) => `${number}`),
    presetMarkStyle('dotted', 'Dotted', (number) => `${number}.`),
    presetMarkStyle('bracketed', 'Bracketed', (number) => `[${number}]`),
  ];

  // The signature: an invisible separator on each side of a mark's text, by
  // which a mark of any style is recognised (ADR-0002).
  const SIGNATURE = '\u2063';

  // The one style whose texts the user writes.
  const CUSTOM_MARK_STYLE = { id: 'custom', name: 'Custom' };

  // A custom style's text as saved and shown, or '' for a blank one: without
  // signature characters, line breaks or other control characters, trimmed, and
  // cut to 10 visible characters (an emoji of several code points is one). Runs
  // of spaces and tabs become one space. document.title reads runs of spaces and
  // control characters back as one space, so a mark holding any would never
  // match the title written, and the tab would become contested.
  // A text with nothing visible in it is blank too; invisible characters in any
  // other text stay, since emoji are built with them.
  const CUSTOM_TEXT_LIMIT = 10;
  const NOTHING_VISIBLE = /^[\s\p{Default_Ignorable_Code_Point}\u2800\ufff9-\ufffb]*$/u;

  function cleanCustomText(text) {
    const clean = text
      .replaceAll(SIGNATURE, '')
      .replace(/(?!\t)[\p{Cc}\u2028\u2029]/gu, '')
      .replace(/[\t ]+/g, ' ')
      .trim();
    const characters = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(clean);
    const cut = Array.from(characters, ({ segment }) => segment).slice(0, CUSTOM_TEXT_LIMIT).join('').trimEnd();
    return NOTHING_VISIBLE.test(cut) ? '' : cut;
  }

  const isListOfTexts = (texts) => Array.isArray(texts) && texts.every((text) => typeof text === 'string');

  // The nine saved custom texts, or null when missing or invalid.
  function savedCustomTexts(settings) {
    const texts = settings?.customTexts;
    const valid = isListOfTexts(texts) && texts.length === LAST_TAB_POSITION;
    return valid ? texts.map(cleanCustomText) : null;
  }

  // Whether tabs are marked by their tab number rather than only those with a
  // shortcut position.
  function marksEveryTab(settings) {
    return settings?.markEveryTab === true;
  }

  function presetInUse(settings) {
    return PRESET_MARK_STYLES.find((style) => style.id === settings?.markStyle)
      ?? PRESET_MARK_STYLES[0];
  }

  // Whether the window's last tab, when it is the 9th or later, shows the
  // last-tab mark. While every tab is marked, only a preset can keep it: the
  // custom list has its own text for the last tab.
  function showsLastTabMark(settings) {
    return !marksEveryTab(settings)
      || (settings.keepLastTabMark === true && settings.markStyle !== CUSTOM_MARK_STYLE.id);
  }

  // What a mark style, by its id, looks like under the saved settings, in use or
  // not: textForTab gives its text for a tab, blank or missing for none. A tab is
  // { number: its tab number, position: its shortcut position, isLast: whether it
  // is the window's last visible tab }, the first two null for none.
  function markStyleById(id, settings) {
    const everyTab = marksEveryTab(settings);
    if (id === CUSTOM_MARK_STYLE.id) {
      if (everyTab) {
        const { texts, lastTab } = customList(settings);
        return { id, textForTab: ({ number, isLast }) => (isLast ? lastTab : undefined) ?? texts[number - 1] };
      }
      const texts = customStyleTexts(settings);
      return { id, textForTab: ({ position }) => texts[position - 1] };
    }
    const { textFor } = PRESET_MARK_STYLES.find((style) => style.id === id);
    const keepsLast = showsLastTabMark(settings);
    return {
      id,
      textForTab({ number, position, isLast }) {
        const shown = everyTab && !(isLast && keepsLast) ? number : position;
        return shown === null ? null : textFor(shown);
      },
    };
  }

  // The mark style to use for the saved settings, as read from storage:
  // { markStyle: id, markEveryTab: boolean, keepLastTabMark: boolean,
  // customTexts: the custom style's nine texts, customList: its custom list }.
  // Missing or invalid settings give the default.
  function markStyleInUse(settings) {
    const isCustom = settings?.markStyle === CUSTOM_MARK_STYLE.id
      && (marksEveryTab(settings) || savedCustomTexts(settings) !== null);
    return markStyleById(isCustom ? CUSTOM_MARK_STYLE.id : presetInUse(settings).id, settings);
  }

  // The nine texts the custom style has, or starts from if it was never saved:
  // those of the preset in use.
  function customStyleTexts(settings) {
    return savedCustomTexts(settings) ?? presetInUse(settings).texts;
  }

  // The custom list, in the shape it is saved in: { texts: one for each tab
  // number from 1, lastTab: the last tab's text }. Without a lastTab, that text
  // was not added; a blank one was, and leaves the last tab without a mark. A
  // missing or invalid list gives the one it starts as: a text for tab 1 only,
  // the first of the nine.
  function customList(settings) {
    const { texts, lastTab } = settings?.customList ?? {};
    const validLastTab = lastTab === undefined || typeof lastTab === 'string';
    if (isListOfTexts(texts) && texts.length > 0 && validLastTab) {
      const list = { texts: texts.map(cleanCustomText) };
      return lastTab === undefined ? list : { ...list, lastTab: cleanCustomText(lastTab) };
    }
    return { texts: customStyleTexts(settings).slice(0, 1) };
  }

  // A leading mark: a signed text of any kind, or the unsigned superscript
  // digit and space that earlier versions wrote. A signed mark counts even
  // without its space, which browsers trim when no title follows it.
  const LEADING_MARK = new RegExp(`^(?:${SIGNATURE}[^${SIGNATURE}]+${SIGNATURE} ?|[¹²³⁴⁵⁶⁷⁸⁹] )`);

  // The mark with a given text, ready to go before a title, or null for a
  // blank or missing text.
  function markOfText(text) {
    return text ? SIGNATURE + text + SIGNATURE + ' ' : null;
  }

  // The mark a style's texts give a shortcut position, or null for a tab
  // without a position or a position whose text is blank.
  function markFor(texts, position) {
    return markOfText(texts[position - 1]);
  }

  // What to tell each tab of a window, as a Map by tab id: its shortcut
  // position and the mark to show for it, each null for none.
  function placementsByTabId(tabs, collapsedGroupIds, settings) {
    const style = markStyleInUse(settings);
    const numbers = tabNumbersByTabId(tabs, collapsedGroupIds);
    const lastNumber = Math.max(...numbers.values());
    const placements = new Map();
    for (const [tabId, position] of shortcutPositionsByTabId(numbers)) {
      const number = numbers.get(tabId);
      const text = style.textForTab({ number, position, isLast: number === lastNumber });
      placements.set(tabId, { position, mark: markOfText(text) });
    }
    return placements;
  }

  // The mark a title starts with, exactly as written, or null.
  function markOf(title) {
    return LEADING_MARK.exec(title)?.[0] ?? null;
  }

  // Removes one leading mark.
  function ownTitleOf(title) {
    return title.slice(markOf(title)?.length ?? 0);
  }

  // Title to display for a title and the mark to show (or null). A title that
  // already carries a mark is stripped first, so marks never stack.
  function markTitle(title, mark) {
    return (mark ?? '') + ownTitleOf(title);
  }

  // Counts re-marks the page forced. More than 10 within 2 seconds makes the
  // tab contested, and it stays contested until reset().
  const CONTEST_LIMIT = 10;
  const CONTEST_WINDOW_MS = 2000;

  function createContestTracker({ now }) {
    let remarks = [];
    let contested = false;
    return {
      recordRemark() {
        const time = now();
        remarks = remarks.filter((at) => time - at < CONTEST_WINDOW_MS);
        remarks.push(time);
        if (remarks.length > CONTEST_LIMIT) contested = true;
      },
      isContested() {
        return contested;
      },
      reset() {
        remarks = [];
        contested = false;
      },
    };
  }

  // History padding: the titles to write, all in one go, so the browser's
  // history spends its limited count of recorded title changes on the own
  // title instead of the mark. The writes alternate the own title with the own
  // title plus an invisible zero-width space, since rewriting the same title is
  // not a change, and end on the own title. A page with no title is not padded,
  // for the same reason it is not marked (see pendingWrite).
  const ZERO_WIDTH_SPACE = '\u200b';

  function historyPaddingTitles(title, changes) {
    const own = ownTitleOf(title);
    if (own === '') return [];
    const titles = [];
    let current = title;
    while (titles.length < changes || current !== own) {
      current = current === own ? own + ZERO_WIDTH_SPACE : own;
      titles.push(current);
    }
    return titles;
  }

  // Keeping the mark out of history. Chromium records at most 10 title changes
  // into history per navigation (kMaxTitleChanges), counting from the commit
  // of every main-frame navigation, same-document ones included (a pushState
  // or replaceState, even a state-only one). After a full load it records them
  // only until 5 s past the load. After a same-document navigation there is
  // no time limit, and the title at commit (still marked) is recorded at once
  // unless the navigation kept the URL and had no user gesture (a plain
  // replaceState). So after each navigation the tab is padded, and any mark
  // recorded before the padding is overwritten by it.
  //
  // - A full load is held unmarked from the start, so a tab left before it
  //   loads never had its mark recorded, and is padded once it has loaded (or
  //   10 s after DOMContentLoaded if the load never comes), so history keeps
  //   the title the page had then.
  // - A same-document navigation is padded once the page's title has been
  //   quiet for 500 ms (2 s at most), so history keeps the page's new title.
  //   One whose commit records the title (a new URL or a user gesture) cancels
  //   any pending padding, is held unmarked from the navigation until the
  //   padding, and gets a fresh 500 ms quiet / 2 s maximum window from its own
  //   time, so a late navigation is padded with its own page's title rather
  //   than the previous one and its own title is padded before being marked.
  //   The unmarked title replaces the marked commit-time title at once, so
  //   leaving early leaves no mark. A plain replaceState keeps its displayed
  //   mark, continues the current settling window (resetting the 500 ms quiet
  //   timer while keeping the 2 s deadline), and starts a fresh window once
  //   padding has completed. While a tab is not padded it never writes a
  //   marked title: a new position or mark, or a page rewrite that would carry a
  //   mark, takes any displayed mark off first by writing the own title (if
  //   the page already set its own unmarked title, nothing is written); the
  //   mark returns only after the padding, so none of the later recorded
  //   changes carry the mark. A same-document
  //   navigation during a full load or while awaiting a first title does not
  //   start or move a settling window.
  // - A page restored from the back/forward cache (or a content script
  //   injected into a loaded page) is padded at once.
  // - A page with no title when its padding is due is held until it has one,
  //   then padded once that title settles.
  //
  // The glue reports page events and every observed title change, and supplies
  // timers.
  const HISTORY_TITLE_CHANGES = 12; // above kMaxTitleChanges, for margin
  const TITLE_SETTLE_MS = 500;
  const TITLE_SETTLE_MAX_MS = 2000; // a title that never settles is padded anyway
  const LOAD_FALLBACK_MS = 10000; // after DOMContentLoaded, if load never comes

  // One module owns all of a tab's title state and is the only writer of the
  // page title. It keeps the mark out of history by holding the mark back
  // during loads and same-document navigations and padding history when due.
  function createTabTitle({ readTitle, writeTitle, setTimer, clearTimer, now = Date.now }) {
    // What to show. The mark is shown as given, whatever its style. A mark the
    // title already carries at the start (a takeover, or a session-restored
    // title) is kept exactly as it is until an authoritative position arrives;
    // the position stays undefined until then.
    let mark = markOf(readTitle());
    let markKnown = mark !== null;
    let position;
    let positionsApplied = 0;
    let stopped = false;
    const contest = createContestTracker({ now });

    // The state is also the hold: only 'padded' may write a marked title.
    // 'loading': a full load, held until it has loaded.
    // 'settling': waiting for the title to settle after a same-document
    //   navigation, or for a title that arrived while held.
    // 'awaitingTitle': held, padding due as soon as there is a title.
    // 'padded': padding done for this navigation; the mark may be written.
    let state = 'padded';
    let settleTimer = null;
    let fallbackTimer = null;
    let settleDeadline = 0;
    let ownAtNavigation = null;
    let ownBeingSettled = null;

    const own = () => ownTitleOf(readTitle());

    // The title the tab should show now, or null when it already shows it (so
    // the observer seeing the extension's own write ends there, not looping).
    // While the tab is not padded, it never writes a marked title: history
    // would record the mark before the padding could overwrite it.
    function pendingWrite(current) {
      if (state !== 'padded') return null;
      if (!markKnown || contest.isContested()) return null;
      // A page with no title yet has nothing to mark. Writing one anyway makes
      // the browser create a <title> ahead of the page's own, which then
      // shadows it; the mark goes on once the page sets a title.
      if (ownTitleOf(current) === '') return null;
      const wanted = markTitle(current, mark);
      return current === wanted ? null : wanted;
    }

    // Takes a shortcut position and the mark to show for it, each null for none.
    function applyPosition(newPosition, newMark) {
      if (stopped) return;
      // Confirming the mark a title started with is not a change.
      const changed = !markKnown || newMark !== mark
        || (position !== undefined && newPosition !== position);
      // Only a different position or mark earns a fresh attempt; a resend of
      // the same ones (the background waking up) does not.
      if (changed) contest.reset();
      position = newPosition;
      mark = newMark;
      markKnown = true;
      positionsApplied++;
      // Before padding, a changed position or mark is never written: take
      // the displayed mark off at once so leaving early cannot record it, and
      // let the padding apply the latest mark when it is due.
      if (state !== 'padded') {
        if (changed) unmark();
        return;
      }
      const current = readTitle();
      const wanted = pendingWrite(current);
      if (wanted !== null) writeTitle(wanted);
    }

    // A held tab never writes a marked title. Take a displayed mark off at
    // once, writing the own title; if the page already shows its own title,
    // nothing needs writing before padding.
    function unmark() {
      const current = readTitle();
      const ownTitle = ownTitleOf(current);
      if (current !== ownTitle) writeTitle(ownTitle);
    }

    // Entering 'padded' releases the hold: apply the mark if the tab qualifies.
    function release() {
      const wanted = pendingWrite(readTitle());
      if (wanted !== null) writeTitle(wanted);
    }

    function reapplyPageTitle() {
      const current = readTitle();
      const wanted = pendingWrite(current);
      if (wanted === null) return;
      contest.recordRemark();
      if (!contest.isContested()) {
        writeTitle(wanted);
        return;
      }
      const ownTitle = ownTitleOf(current);
      if (current !== ownTitle) writeTitle(ownTitle);
    }

    function clearTimers() {
      if (settleTimer !== null) clearTimer(settleTimer);
      if (fallbackTimer !== null) clearTimer(fallbackTimer);
      settleTimer = null;
      fallbackTimer = null;
    }

    function pad() {
      if (stopped) return;
      clearTimers();
      const titles = historyPaddingTitles(readTitle(), HISTORY_TITLE_CHANGES);
      if (titles.length === 0) {
        state = 'awaitingTitle';
        unmark();
        return;
      }
      for (const title of titles) writeTitle(title);
      state = 'padded';
      release();
    }

    function waitForQuiet() {
      ownBeingSettled = own();
      if (settleTimer !== null) clearTimer(settleTimer);
      const wait = Math.min(TITLE_SETTLE_MS, Math.max(0, settleDeadline - now()));
      settleTimer = setTimer(() => {
        settleTimer = null;
        pad();
      }, wait);
    }

    function startSettling() {
      state = 'settling';
      settleDeadline = now() + TITLE_SETTLE_MAX_MS;
      ownAtNavigation = own();
      waitForQuiet();
    }

    return {
      setPosition: applyPosition,
      requestPosition() {
        const appliedAtRequest = positionsApplied;
        return (answeredPosition, answeredMark) => {
          if (stopped) return;
          if (positionsApplied === appliedAtRequest) applyPosition(answeredPosition, answeredMark);
        };
      },
      // The page changed its title: the title module holds or pads for a
      // navigation first, then re-marks the new own title unless the page keeps
      // undoing it.
      titleChanged() {
        if (stopped) return;
        if (state === 'settling') {
          const current = own();
          if (current !== ownAtNavigation) unmark();
          if (current !== ownBeingSettled) waitForQuiet();
        } else if (state === 'awaitingTitle' && own() !== '') {
          startSettling();
        }
        reapplyPageTitle();
      },
      // A full load has begun (or is still going when the script arrives).
      loading() {
        if (stopped) return;
        clearTimers();
        state = 'loading';
        unmark();
      },
      domContentLoaded() {
        if (stopped || state !== 'loading') return;
        fallbackTimer = setTimer(() => {
          fallbackTimer = null;
          pad();
        }, LOAD_FALLBACK_MS);
      },
      loaded() {
        if (!stopped && state === 'loading') pad();
      },
      // A back/forward-cache restore, or a script arriving in a loaded page.
      restored() {
        if (!stopped) pad();
      },
      // navigation's currententrychange, with whether the URL changed and
      // whether the user had just acted (Chromium's user gesture). A null
      // navigationType is a state-only update (updateCurrentEntry), which the
      // browser does not see as a navigation.
      currentEntryChanged(navigationType, { urlChanged = true, userActivated = false } = {}) {
        if (stopped || navigationType == null) return;
        if (state === 'loading' || state === 'awaitingTitle') return;
        if (urlChanged || userActivated) {
          // A navigation that commits the title supersedes any pending
          // padding: cancel it, hold the tab unmarked, and start a fresh
          // settling window from this navigation's own time.
          clearTimers();
          startSettling();
          unmark();
        } else if (state === 'settling') {
          // A plain replaceState continues the current settling window,
          // resetting only the quiet timer and keeping the 2 s deadline.
          waitForQuiet();
        } else {
          // Once padding has completed, a plain replaceState starts a fresh
          // settling window.
          startSettling();
        }
      },
      stop() {
        stopped = true;
        clearTimers();
      },
    };
  }

  // New bookmark decision: the name to give a newly created bookmark, or null
  // to leave it alone. Any leading mark is stripped, whether or not an open tab
  // matches: nobody types a mark by hand, so a marked name
  // came from a marked tab (here, or synced or imported from elsewhere). A
  // name that is only a mark is stripped to no name at all.
  function newBookmarkDecision(title) {
    const own = ownTitleOf(title);
    return own === title ? null : own;
  }

  // Bookmark rename decision: the name to give a bookmark that was just renamed,
  // or null to leave it alone. Only a signed mark is stripped: a plain
  // superscript digit and space may have been typed by hand.
  function bookmarkRenameDecision(title) {
    return title.startsWith(SIGNATURE) ? newBookmarkDecision(title) : null;
  }

  const api = {
    LAST_TAB_POSITION, CUSTOM_TEXT_LIMIT,
    shortcutPositionsForWindow, tabNumbersByTabId, shortcutPositionsByTabId, isSleeping, tabUpdateNeedsPosition,
    PRESET_MARK_STYLES, CUSTOM_MARK_STYLE, markStyleInUse, markStyleById, marksEveryTab, showsLastTabMark,
    customStyleTexts, customList,
    cleanCustomText, markFor, placementsByTabId, markOf, markTitle, ownTitleOf, createTabTitle, newBookmarkDecision,
    bookmarkRenameDecision,
    createContestTracker, historyPaddingTitles,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.NumericTabsCore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
