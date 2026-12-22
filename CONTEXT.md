# Numeric Browser Tabs

A local Brave/Chromium extension that marks each tab's title with the number of the Ctrl+digit shortcut that selects it, so the shortcut can be read off the tab strip.

## Language

**Shortcut position**:
The digit (1–9) whose Ctrl+digit shortcut selects a given tab: tabs 1–8 by their place among the window's visible tabs (a **Hidden tab** is skipped and has no position), and 9 for the window's last visible tab when it is the 9th or later. The shortcut's behaviour is the sole authority; visual tab order, pinning and groups only matter insofar as the shortcut honours them.
_Avoid_: Index, rank, tab number

**Mark**:
The superscript digit of a tab's shortcut position followed by one normal space, prepended to its title (`¹ GitHub`). A tab carries at most one mark; a tab without a shortcut position carries none.
_Avoid_: Badge, prefix, label, number

**Last-tab mark**:
The `⁹` mark, carried by the window's last visible tab when that tab is the 9th or later. If the strip ends in a collapsed group, that is the tab just before the group.

**Own title**:
The title the page itself sets, without any mark. When a page rewrites its title, the rewrite becomes the new own title and is marked again.
_Avoid_: Original title, real title

**Unmarkable tab**:
A tab whose title the extension cannot change: browser-internal pages, the New Tab page, the web store, the built-in PDF viewer, and similar. It keeps its shortcut position, so neighbouring marks show a gap rather than shifting.

**Hidden tab**:
A tab inside a collapsed group, which Ctrl+digit skips. It has no shortcut position and no mark, and leaves no gap: visible tabs are numbered as if it were absent. Expanding the group gives its tabs positions and marks again.
_Avoid_: Collapsed tab, grouped tab

**Sleeping tab**:
A tab the browser has discarded to save memory. It is marked once it wakes, never woken just to be marked.
_Avoid_: Discarded tab, frozen tab

**History padding**:
The burst of unmarked title writes a tab makes after each navigation, ending on the mark, so the browser's history records the own title and never the mark. A tab that already shows a mark keeps it through immediate padding until an authoritative shortcut position refreshes it. A full load stays unmarked until its padding is done and its position is known; after a same-document navigation it stays unmarked too, unless the navigation kept the URL without a user gesture, in which case it keeps its mark unless the page changes its own title first.

**Contested tab**:
A tab whose page keeps undoing its mark. The extension stops re-marking it until the page reloads or the tab's shortcut position changes, either of which grants one fresh attempt.
_Avoid_: Hostile tab, stubborn tab
