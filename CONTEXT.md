# Numeric Browser Tabs

A local Brave/Chromium extension that marks each tab's title with the number of the Ctrl+digit shortcut that selects it, so the shortcut can be read off the tab strip.

## Language

**Shortcut position**:
The digit (1–9) whose Ctrl+digit shortcut selects a given tab: tabs 1–8 by their place among the window's visible tabs (a **Hidden tab** is skipped and has no position), and 9 for the window's last visible tab when it is the 9th or later. The shortcut's behaviour is the sole authority; visual tab order, pinning and groups only matter insofar as the shortcut honours them.
_Avoid_: Index, rank, tab number

**Mark**:
The text the current **Mark style** gives a tab's shortcut position, followed by one normal space, prepended to its title (`¹ GitHub`). A tab carries at most one mark; a tab without a shortcut position, or whose position has a blank text in the **Custom style**, carries none.
_Avoid_: Badge, prefix, label, number, marker

**Mark style**:
The user's choice of what marks look like: one text for each shortcut position 1–9. One style applies to every tab at a time. It is either a preset, or the **Custom style**.
_Avoid_: Theme, format, marker type

**Custom style**:
The mark style whose nine texts the user writes. The texts need not contain the digit.

**Signature**:
The invisible characters every mark carries so it can be recognised as a mark whatever its style, and never confused with a page's own text that looks the same. A plain superscript digit and space without a signature, as written by earlier versions, still counts as a mark.

**Last-tab mark**:
The mark for shortcut position 9 (`⁹` in the default style), carried by the window's last visible tab when that tab is the 9th or later. If the strip ends in a collapsed group, that is the tab just before the group.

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
The burst of unmarked title writes a tab makes after each navigation, ending on the mark, so the browser's history records the own title and never the mark. A tab that already shows a mark keeps it through immediate padding until an authoritative shortcut position refreshes it. While a tab is not padded it never writes a marked title: a full load stays unmarked until its padding is done and its position is known, and after a same-document navigation it stays unmarked too. A title-committing same-document navigation (new URL or user gesture) cancels any pending padding and starts a fresh settling window (500 ms of title quiet, 2 s at most from that navigation's own time), so a late navigation is padded with its own page's title rather than the previous one. A plain replaceState (same URL, no user gesture) records no title at commit, so the tab keeps its displayed mark while nothing needs writing; it continues the current settling window by resetting the 500 ms quiet timer while keeping the 2 s deadline, and starts a fresh window once padding has completed. If a new shortcut position or mark arrives before the padding, or a page title rewrite would carry a mark (including when the page appends to the marked title), the mark comes off at once by writing the own title; if the page already sets its own title without the mark, nothing is written before padding. The mark returns only after the padding. A same-document navigation during a full load or while awaiting a first title does not start or move a settling window; the load, its fallback, or the arrival of the first title stays in control.

**Contested tab**:
A tab whose page keeps undoing its mark. The extension stops re-marking it until the page reloads, the tab's shortcut position changes or the mark style changes, any of which grants one fresh attempt.
_Avoid_: Hostile tab, stubborn tab
