# Numeric Browser Tabs

A local Brave/Chromium extension that marks each tab's title with the number of the Ctrl+digit shortcut that selects it, so the shortcut can be read off the tab strip.

## Language

**Shortcut position**:
The digit (1–9) whose Ctrl+digit shortcut selects a given tab: tabs 1–8 by their place among the window's visible tabs (a **Hidden tab** is skipped and has no position), and 9 for the window's last visible tab when it is the 9th or later. The shortcut's behaviour is the sole authority; visual tab order, pinning and groups only matter insofar as the shortcut honours them. One exception: while a tab group is focused (an experimental browser feature, off by default), the shortcut counts only pinned tabs and that group's, but positions still count every visible tab, because the browser does not reveal the focus.
_Avoid_: Index, rank

**Tab number**:
A tab's count among the window's visible tabs: 1, 2, 3 and so on, with no upper limit. Tab 9 of 12 has tab number 9 but no **Shortcut position**; tab 12 of 12 has tab number 12 and shortcut position 9.
_Avoid_: Place, index, position

**Mark every tab**:
The user's choice, off by default, to mark tabs by their **Tab number** rather than only those with a **Shortcut position**. The popup offers it as **Every tab**, against **Tabs with a shortcut**. In a preset style every visible tab is then marked (the **Active tab** only under **Mark the active tab**), and the last tab shows its tab number unless the user keeps the **Last-tab mark** on it. In the **Custom style** the **Custom list** decides which tabs are marked.

**Active tab**:
The one selected tab of a window, whether or not that window has the focus, so every window has its own. In split view it is the pane last used; of several selected tabs, only one is active.
_Avoid_: Current tab, focused tab, selected tab

**Mark the active tab**:
The user's choice, off by default, to let each window's **Active tab** carry a **Mark** like any other tab. While it is off, the active tab carries none, whatever the other choices about marks say. It still keeps its **Shortcut position** and **Tab number**, so the marks around it show a gap rather than shifting, and it is marked again as soon as another tab becomes active.

**Mark**:
The text the current **Mark style** gives a tab's shortcut position (or its **Tab number**, under **Mark every tab**), followed by one normal space, prepended to its title (`① GitHub`). A tab carries at most one mark; a tab the mark style gives no text, or a blank one, carries none, and neither does the **Active tab** unless the user chose to **Mark the active tab**. Without **Mark every tab**, that includes every tab without a shortcut position. While marks are **Paused**, no tab is given one.
_Avoid_: Badge, prefix, label, number, marker

**Paused**:
The user's choice, off by default, that no tab in any window carries a **Mark**, whatever the other choices about marks say. It lasts until the user ends it, across browser restarts too. Tabs keep their **Shortcut position** and **Tab number**, and the other choices can still be changed, to show once the pause ends. A **Sleeping tab** keeps the mark it fell asleep with until it wakes.
_Avoid_: Disabled, off, hidden marks

**Placement**:
A tab's **Shortcut position** and the **Mark** to show for it, always decided and sent together. Either can be absent.

**Mark style**:
The user's choice of what marks look like: one text for each shortcut position 1–9, and under **Mark every tab** the texts for tab numbers too. One style applies to every tab at a time. It is either a preset, or the **Custom style**.
_Avoid_: Theme, format, marker type

**Custom style**:
The mark style whose texts the user writes: nine, one for each shortcut position, or the **Custom list** under **Mark every tab**. The two are kept separately. The texts need not contain the digit.

**Custom list**:
The custom style's texts under **Mark every tab**: one for each tab number from 1 up to as many as the user adds, and optionally one for the window's last visible tab, whatever its number, which wins over that tab's numbered text. A tab not in the list carries no mark.

**Unapplied text**:
A text of the **Custom style** that the user has typed but that is not yet saved, so no tab shows it. It is applied when the user presses Enter, leaves its field, makes another choice or closes the popup. If saving fails, it stays unapplied.
_Avoid_: Draft, pending text, dirty text

**Signature**:
The invisible characters every mark carries so it can be recognised as a mark whatever its style, and never confused with a page's own text that looks the same. Text without a signature is never a mark.

**Last-tab mark**:
The mark for shortcut position 9 (`⑨` in the default style), carried by the window's last visible tab when that tab is the 9th or later and may be marked (see **Mark the active tab**). Under **Mark every tab** a preset style shows it only if the user keeps it. If the strip ends in a collapsed group, that is the tab just before the group.

**Own title**:
The title the page itself sets, without any mark. When a page rewrites its title, the rewrite becomes the new own title and is marked again.
_Avoid_: Original title, real title

**Unmarkable tab**:
A tab whose title the extension cannot change: browser-internal pages, the New Tab page, the web store, the built-in PDF viewer, and similar. It keeps its shortcut position and tab number, so neighbouring marks show a gap rather than shifting.

**Hidden tab**:
A tab inside a collapsed group, which Ctrl+digit skips. It has no shortcut position, no tab number and no mark, and leaves no gap: visible tabs are numbered as if it were absent. Expanding the group gives its tabs their positions, numbers and marks again.
_Avoid_: Collapsed tab, grouped tab

**Sleeping tab**:
A tab the browser has discarded to save memory. It is marked once it wakes, never woken just to be marked.
_Avoid_: Discarded tab, frozen tab

**History padding**:
The burst of unmarked title writes a tab makes after each navigation, ending on the mark, so the browser's history records the own title and never the mark. A tab that already shows a mark keeps it through immediate padding until an authoritative shortcut position refreshes it. While a tab is not padded it never writes a marked title: a full load stays unmarked until its padding is done and its position is known, and after a same-document navigation it stays unmarked too. A title-committing same-document navigation (new URL or user gesture) cancels any pending padding and starts a fresh settling window (500 ms of title quiet, 2 s at most from that navigation's own time), so a late navigation is padded with its own page's title rather than the previous one. A plain replaceState (same URL, no user gesture) records no title at commit, so the tab keeps its displayed mark while nothing needs writing; it continues the current settling window by resetting the 500 ms quiet timer while keeping the 2 s deadline, and starts a fresh window once padding has completed. If a new shortcut position or mark arrives before the padding, or a page title rewrite would carry a mark (including when the page appends to the marked title), the mark comes off at once by writing the own title; if the page already sets its own title without the mark, nothing is written before padding. The mark returns only after the padding. A same-document navigation during a full load or while awaiting a first title does not start or move a settling window; the load, its fallback, or the arrival of the first title stays in control.

**Contested tab**:
A tab whose page keeps undoing its mark. The extension stops re-marking it until the page reloads, or the tab's shortcut position or the mark it should show changes, any of which grants one fresh attempt.
_Avoid_: Hostile tab, stubborn tab
