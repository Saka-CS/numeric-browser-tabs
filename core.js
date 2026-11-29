// Core: every marking decision, no browser APIs.
// Loads as a classic content script, via importScripts in a classic service
// worker (both expose `NumericTabsCore` on the global), and via require in Node.
(function (root) {
  'use strict';

  const LAST_TAB_POSITION = 9;
  const NUMBERED_TABS = 8;

  // Shortcut position (1-9) for each tab index, or null where no Ctrl+digit
  // reaches the tab. Positions are raw tab indexes, so unmarkable tabs count.
  function shortcutPositionsForWindow(tabCount) {
    const positions = [];
    for (let index = 0; index < tabCount; index++) {
      if (index < NUMBERED_TABS) {
        positions.push(index + 1);
      } else if (index === tabCount - 1) {
        positions.push(LAST_TAB_POSITION);
      } else {
        positions.push(null);
      }
    }
    return positions;
  }

  // Not contiguous in Unicode: ¹²³ are U+00B9, U+00B2, U+00B3; ⁴-⁹ are U+2074-U+2079.
  const SUPERSCRIPT_DIGITS = ['¹', '²', '³', '⁴', '⁵', '⁶', '⁷', '⁸', '⁹'];

  // Title to display for an own title at a shortcut position (or null).
  // A title that already carries a mark is stripped first, so marks never stack.
  function markTitle(ownTitle, position) {
    const own = ownTitleOf(ownTitle);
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

  // [tabId, position] pairs to send for a window, given its tab ids in tab
  // order and a Map of the position last pushed to each tab id.
  function shortcutPositionPushes(tabIds, pushed) {
    const positions = shortcutPositionsForWindow(tabIds.length);
    return tabIds
      .map((tabId, index) => [tabId, positions[index]])
      .filter(([tabId, position]) => pushed.get(tabId) !== position);
  }

  // Keeps one tab's title marked. The glue supplies title access and reports
  // the tab's shortcut position and every observed title change. Re-marks the
  // page forces are fed to a contest tracker; once the tab is contested it is
  // left with its own title until its shortcut position changes.
  function createTabMarker({ readTitle, writeTitle, now = Date.now }) {
    let position = null;
    let positionKnown = false;
    const contest = createContestTracker({ now });

    // The single re-mark path: whatever the title is now, its unmarked text is
    // the own title, and the mark for the current position is put back on it.
    // A write that already matches is skipped, so the observer seeing the
    // extension's own write ends here instead of looping.
    function remark(forcedByPage) {
      if (!positionKnown || contest.isContested()) return;
      const wanted = markTitle(readTitle(), position);
      if (readTitle() === wanted) return;
      if (forcedByPage) {
        contest.recordRemark();
        if (contest.isContested()) {
          const own = ownTitleOf(readTitle());
          if (readTitle() !== own) writeTitle(own);
          return;
        }
      }
      writeTitle(wanted);
    }

    return {
      setPosition(newPosition) {
        // Only a different position earns a fresh attempt; a resend of the
        // same one (the background waking up) does not.
        if (positionKnown && newPosition !== position) contest.reset();
        position = newPosition;
        positionKnown = true;
        remark(false);
      },
      titleChanged() {
        remark(true);
      },
    };
  }

  // Counts re-marks the page forced. More than `limit` within `windowMs`
  // makes the tab contested, and it stays contested until reset().
  function createContestTracker({ now, limit = 10, windowMs = 2000 }) {
    let remarks = [];
    let contested = false;
    return {
      recordRemark() {
        const time = now();
        remarks = remarks.filter((at) => time - at < windowMs);
        remarks.push(time);
        if (remarks.length > limit) contested = true;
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

  // Bookmark rename decision: the own title to rename a new bookmark to, or
  // null to leave it alone.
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
    shortcutPositionsForWindow, markTitle, ownTitleOf, createTabMarker, shortcutPositionPushes,
    bookmarkRenameDecision, createContestTracker,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.NumericTabsCore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
