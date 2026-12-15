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

  // Shortcut position (or null) for each tab of a window, as a Map by tab id.
  // Ctrl+digit skips tabs hidden in a collapsed group, so they are left out of
  // the count: they carry no position and the visible tabs number among
  // themselves.
  function shortcutPositionsByTabId(tabs, collapsedGroupIds) {
    const collapsed = new Set(collapsedGroupIds);
    const ordered = [...tabs].sort((a, b) => a.index - b.index);
    const visible = ordered.filter((tab) => !collapsed.has(tab.groupId));
    const positions = shortcutPositionsForWindow(visible.length);
    const byTabId = new Map(ordered.map((tab) => [tab.id, null]));
    visible.forEach((tab, i) => byTabId.set(tab.id, positions[i]));
    return byTabId;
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

  // Not contiguous in Unicode: ¹²³ are U+00B9, U+00B2, U+00B3; ⁴-⁹ are U+2074-U+2079.
  const SUPERSCRIPT_DIGITS = ['¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];

  // Title to display for a title at a shortcut position (or null). A title
  // that already carries a mark is stripped first, so marks never stack.
  function markTitle(title, position) {
    const own = ownTitleOf(title);
    if (position == null) return own;
    return SUPERSCRIPT_DIGITS[position - 1] + ' ' + own;
  }

  // Removes one leading mark: a superscript digit followed by exactly one space.
  function ownTitleOf(title) {
    if (SUPERSCRIPT_DIGITS.includes(title.charAt(0)) && title.charAt(1) === ' ') {
      return title.slice(2);
    }
    return title;
  }

  // Keeps one tab's title marked. The glue supplies title access and reports
  // the tab's shortcut position and every observed title change. Re-marks the
  // page forces are fed to a contest tracker; once the tab is contested it is
  // left with its own title until its shortcut position changes.
  //
  // The position arrives two ways: pushed by the background (setPosition), or
  // as the answer to a request (requestPosition). An answer may have been
  // worked out before a move whose push already arrived, so it is applied only
  // if no other position was applied since its request was made.
  function createTabMarker({ readTitle, writeTitle, now = Date.now }) {
    let position = null;
    let positionKnown = false;
    let positionsApplied = 0;
    let held = false;
    const contest = createContestTracker({ now });

    // The title the tab should show now, or null when it already shows it (so
    // the observer seeing the extension's own write ends there, not looping).
    function pendingWrite(current) {
      if (held || !positionKnown || contest.isContested()) return null;
      // A page with no title yet has nothing to mark. Writing one anyway makes
      // the browser create a <title> ahead of the page's own, which then
      // shadows it; the mark goes on once the page sets a title.
      if (ownTitleOf(current) === '') return null;
      const wanted = markTitle(current, position);
      return current === wanted ? null : wanted;
    }

    function applyPosition(newPosition) {
      // Only a different position earns a fresh attempt; a resend of the
      // same one (the background waking up) does not.
      if (positionKnown && newPosition !== position) contest.reset();
      position = newPosition;
      positionKnown = true;
      positionsApplied++;
      const current = readTitle();
      const wanted = pendingWrite(current);
      if (wanted !== null) writeTitle(wanted);
    }

    return {
      setPosition: applyPosition,
      hold() {
        held = true;
        const current = readTitle();
        const own = ownTitleOf(current);
        if (current !== own) writeTitle(own);
      },
      release() {
        held = false;
        const wanted = pendingWrite(readTitle());
        if (wanted !== null) writeTitle(wanted);
      },
      requestPosition() {
        const appliedAtRequest = positionsApplied;
        return (answeredPosition) => {
          if (positionsApplied === appliedAtRequest) applyPosition(answeredPosition);
        };
      },
      // The page changed its title: its unmarked text is the new own title,
      // and the mark is put back on it, unless the page keeps undoing it.
      titleChanged() {
        const current = readTitle();
        const wanted = pendingWrite(current);
        if (wanted === null) return;
        contest.recordRemark();
        if (!contest.isContested()) {
          writeTitle(wanted);
          return;
        }
        const own = ownTitleOf(current);
        if (current !== own) writeTitle(own);
      },
    };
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

  // History padding: the titles to write, one per call, so the browser's
  // history spends its limited count of recorded title changes on the own title
  // instead of the mark. Each write alternates the own title with the own title
  // plus an invisible zero-width space, since rewriting the same title is not a
  // change. next() returns null once `changes` titles are written and the tab
  // is back on its own title. abandon() is for a padding cut short: it returns
  // the own title to put back when the tab still shows the padding's last
  // write, so a zero-width space is never left on the page.
  const ZERO_WIDTH_SPACE = '​';

  function createHistoryPadding({ changes }) {
    let written = 0;
    let own = null;
    let lastWrite = null;
    return {
      next(current) {
        // Anything other than the padding's own last write is the page's
        // title (or the starting one), so it sets the own title.
        if (current !== lastWrite) own = ownTitleOf(current);
        // A page with no title is not padded, for the same reason it is not
        // marked (see pendingWrite).
        if (own === '') return null;
        if (written >= changes && current === own) return null;
        written++;
        lastWrite = current === own ? own + ZERO_WIDTH_SPACE : own;
        return lastWrite;
      },
      abandon(current) {
        return current === lastWrite && current !== own ? own : null;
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

  // Bookmark rename decision: the own title to rename a bookmark to when it
  // is renamed, or null to leave it alone.
  function bookmarkRenameDecision(bookmark, openTabs) {
    for (const tab of openTabs) {
      const own = ownTitleOf(tab.title);
      if (tab.url === bookmark.url && bookmark.title !== own
          && ownTitleOf(bookmark.title) === own) {
        return own;
      }
    }
    return null;
  }

  const api = {
    shortcutPositionsForWindow, shortcutPositionsByTabId, isSleeping, tabUpdateNeedsPosition,
    markTitle, ownTitleOf, createTabMarker, newBookmarkDecision, bookmarkRenameDecision,
    createContestTracker, createHistoryPadding,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.NumericTabsCore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
