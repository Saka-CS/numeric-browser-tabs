# Numeric Browser Tabs

A local Brave/Chromium extension that marks each tab's title with the number of the Ctrl+digit shortcut that selects it, so the shortcut can be read off the tab strip.

## Language

**Shortcut position**:
The digit (1–9) whose Ctrl+digit shortcut selects a given tab: tabs 1–8 by their index in the window, and 9 for the window's last tab when it sits at index 9 or beyond. The shortcut's behaviour is the sole authority; visual tab order, pinning and groups only matter insofar as the shortcut honours them.
_Avoid_: Index, rank, tab number

**Mark**:
The superscript digit of a tab's shortcut position followed by one normal space, prepended to its title (`¹ GitHub`). A tab carries at most one mark; a tab without a shortcut position carries none.
_Avoid_: Badge, prefix, label, number

**Last-tab mark**:
The `⁹` mark, carried by the window's last tab when that tab is the 9th or later.

**Own title**:
The title the page itself sets, without any mark. When a page rewrites its title, the rewrite becomes the new own title and is marked again.
_Avoid_: Original title, real title

**Unmarkable tab**:
A tab whose title the extension cannot change: browser-internal pages, the New Tab page, the web store, the built-in PDF viewer, and similar. It keeps its shortcut position, so neighbouring marks show a gap rather than shifting.

**Sleeping tab**:
A tab the browser has discarded to save memory. It is marked once it wakes, never woken just to be marked.
_Avoid_: Discarded tab, frozen tab

**Contested tab**:
A tab whose page keeps undoing its mark. The extension stops re-marking it until the page reloads or the tab's shortcut position changes, either of which grants one fresh attempt.
_Avoid_: Hostile tab, stubborn tab
