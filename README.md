# Numeric Browser Tabs

<p>
  <a href="https://github.com/sponsors/Saka-CS"><img src="icons/github-sponsors.png" alt="Sponsor on GitHub" height="36"></a>
  <a href="https://ko-fi.com/saka404"><img src="icons/ko-fi.png" alt="Support me on Ko-fi" height="36"></a>
</p>

A local Brave/Chromium extension that puts a mark before each tab's title for
the Ctrl+digit shortcut that selects it. By default the mark is the circled digit
(`① GitHub`, `② Docs`, and `⑨` on the last tab of a window with 9 or more tabs);
it can also be any text you choose. Each mark also carries invisible characters by
which the extension recognises it. See `CONTEXT.md` for the vocabulary.

Plain JavaScript, Manifest V3, no build step, no dependencies.

## Choose how marks look

Click the extension's toolbar icon to open its popup, and pick a mark style:

| Style | First tab | Last tab (9) |
|---|---|---|
| Circled (default) | `① GitHub` | `⑨ GitHub` |
| Superscript | `¹ GitHub` | `⁹ GitHub` |
| Plain | `1 GitHub` | `9 GitHub` |
| Dotted | `1. GitHub` | `9. GitHub` |
| Bracketed | `[1] GitHub` | `[9] GitHub` |
| Custom | your own text | your own text |

Open tabs change at once, and the choice is remembered on this device. A
sleeping tab changes when it wakes.

**Custom** lets you write the text for each of the nine shortcut positions:
letters, words, symbols or emoji, with or without the digit, and the same text
more than once if you like. The first time, the fields hold the texts of the
style you were using. The example title at the top follows your typing, and your
tabs change when you press Enter, leave the field or close the popup. Each text can
have up to 10 visible characters (an emoji counts as one); spaces at the ends and
line breaks are removed. A blank field leaves that position's tab without a mark. Your
custom style is kept while you use another one.

**Which tabs get a mark**, below the styles, starts as **Tabs with a shortcut**.
Choose **Every tab** to mark tabs past the 8th too. A mark then shows the tab number,
counted from 1 in each window, so a window with 12 tabs shows `① … ⑧ ⑨ ⑩ ⑪ ⑫`,
with `⑫` on the last tab instead of `⑨`.

**Keep the Ctrl+9 mark on the last tab**, shown below it while every tab is
marked in any style but Custom and also off by default, puts `⑨` back on the last
tab, so 12 tabs show `① … ⑧ ⑨ ⑩ ⑪ ⑨`. With 9 tabs or fewer it makes no
difference.

**Mark the active tab**, below those and off by default, marks the tab you are on
too. While it is off, each window's active tab shows its title without a mark, and
the other tabs keep their numbers: with tab 3 active, tabs 1 to 4 show
`① GitHub`, `② Docs`, `Mail`, `④ News`. This holds in every mark style, for the
last tab too.

The shortcuts themselves do not change: Ctrl+1 to Ctrl+8 select tabs 1–8, Ctrl+9
selects the last tab, and the tabs between have none. Tabs in a collapsed group
are not marked or counted. Circled uses plain numbers from 51.

If you turn on `chrome://flags/#tab-groups-focusing` and focus a tab group, the
shortcuts count only pinned tabs and that group's tabs, but the marks still count
every visible tab. The browser does not tell extensions that a group is focused.

With **Custom**, marking every tab replaces the nine texts with a list you build.
It starts with one text, for tab 1, filled with the first of the nine. **Add tab**
adds the next tab number, as many as you like, and the **×** beside the highest
one removes it. Tabs you don't add, or leave blank, get no mark.

**Add last tab** adds a text for the window's last tab, however many tabs are
open, filled with the ninth of the nine. It wins over that tab's numbered text:
with 3 tabs open, tab 3 shows it. Leave it blank for no mark on the last tab, or
remove it with its own **×** to give that tab its numbered text again.

The list's texts follow the same rules as the nine, and the two are kept
separately: choosing **Tabs with a shortcut** again brings your nine texts back.

## Pause the marks

**Pause**, at the bottom of the popup, removes the marks from every tab in every
window. Turn it off to put them back. **Alt+Shift+M** does the same while the
browser has the focus. While paused, the toolbar icon is grey and its tooltip says
"(paused)". The pause lasts until you end it, even if you restart the browser.

- You can still change the mark style and the other options while paused. Tabs show
  the changes when you end the pause.
- A sleeping tab keeps its old mark until it wakes, because removing it would mean
  reloading the page.
- After a pause, a tab that is still loading or has just changed page gets its mark
  back a moment later than the others.

The popup shows the key next to the switch. If another extension already uses that
key, the browser sets none, and the popup shows **Set a key** instead. That button
opens `chrome://extensions/shortcuts`, where you can also change the key. If your
system switches keyboard layouts with Alt+Shift, choose a different one.

## Where the mark still gets saved

The mark is part of the page's title, so anything that saves the title can save
the mark. The extension keeps it out of history, bookmarks, the Reading list and
the names of installed apps. It cannot clean these, because no extension can
change them once saved. Both save the active tab's title, so they get the mark only
while **Mark the active tab** is on:

- **Save and share → Create shortcut…** names the shortcut after the marked title.
  Type the name over in the dialog.
- **Brave's sidebar** saves the marked title of a site you add. Right-click the
  item and choose **Edit…** to rename it.

Replace the whole name rather than deleting the visible part of the mark, which
also has invisible characters. An app installed under a marked name by an earlier version keeps it
until you install it again.

## Privacy

Everything happens inside your browser; the extension sends no data anywhere.
The popup's **About** tab shows the version and links to the GitHub Sponsors and
Ko-fi pages. Its **Privacy, license and help** page says what the extension does and
what data it uses, and shows the license, with links to the
[privacy policy](PRIVACY.md), the issue tracker, the license and the source code.

## Load it unpacked

1. Open `brave://extensions` (or `chrome://extensions`).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and pick this folder.

Optional: turn on **Allow in Incognito** and **Allow access to file URLs** on
the extension's details page to get marks there too.

## Reload after edits

There is no build step. After editing a file, click the reload icon on the
extension's card in `brave://extensions`, then reload the pages you want to
see re-marked.

## Run the tests

```sh
node --test
```

The tests cover `core.js`, including the unified `createTabTitle` module that
owns all title state, timers, history padding, the pre-padding hold and contest
tracking and is the only writer of the page title, and `background.js`'s
bookmark and Reading list handling, messages to tabs, injection into open tabs and
pausing against a fake browser. `content.js` is thin event and timer wiring, plus the app
name it gives a marked page; its page seam is
tested automatically by running the real content script and core against a fake
page and browser. `settings-editing.js` is tested against in-memory storage whose
reads and writes can fail or end in any order. The rest of the popup, which only
displays, is checked by hand.

## Files

- `core.js`: pure decisions (shortcut positions, tab numbers, which mark each
  tab gets, the preset mark styles, the custom list, cleaning custom texts,
  marking, own titles, history padding) and the unified `createTabTitle`
  module, which owns all title state, timers, padding, hold and contest tracking
  and is the only title writer.
  Loads as a classic content script, via `importScripts` in the service worker,
  and via `require` in Node.
- `background.js`: service worker; answers "what is my shortcut position?" with
  the position and the mark to show, and pushes both when tabs open, close,
  move, change windows or become active, and to every tab when a saved setting changes;
  saves unapplied custom text when the popup closes; pauses or ends the pause on the
  keyboard shortcut, and shows a pause on the toolbar button;
  injects the content script into already-open (non-sleeping) tabs on install,
  extension reload, browser start-up and being turned on; strips the mark
  from every new bookmark (synced and imported ones too) and every renamed one,
  keeping the rest of the name (the Ctrl+D bubble writes the marked name back
  when it closes, edited or not). Names without a mark, a hand-typed `¹ Notes`
  included, are left alone. Reading list entries lose a mark too, when they are added or changed, and all at once
  on install, update and being turned on.
- `settings-editing.js`: what happens to the settings as the user changes them in
  the popup, or outside it while it is open, without the DOM or browser APIs: what is saved and when, what a
  failed save undoes, what the custom texts and the custom list start as, and what
  to report so that unapplied text survives the popup closing. Loaded by the popup,
  and via `require` in Node.
- `popup.html`, `popup.css`, `popup.js`: the toolbar popup, with its Marks and
  About tabs. It passes what the user does to `settings-editing.js` and shows the
  state that gives back; `background.js` sees the saved settings change and
  re-marks every tab. It passes on a pause made with the keyboard shortcut, and
  shows the key the browser has for it. Unapplied text is reported to `background.js`, which saves
  it if the popup closes first.
- `fonts/`: the popup's two typefaces, stored here so that opening it contacts no
  server, each with its license.
- `content.js`: runs in each page's top frame; thin event and timer wiring
  that reports page and browser events to `createTabTitle`. It makes no title
  decisions and performs no title writes. While a page shows a mark and has no app
  name of its own, it also gives the page one, its own title, in an
  `application-name` tag, so installing it as an app saves a clean name.
- `test/`: `node --test` suite for `core.js`, for `settings-editing.js` against
  in-memory storage, for `background.js` bookmark and Reading list handling,
  messages to tabs, injection into open tabs and pausing against a fake browser, and
  automated page-seam tests for `content.js` against a fake page and browser.

## License

Copyright (C) 2026 Saka404 ([Saka-CS](https://github.com/Saka-CS)).

Numeric Browser Tabs is free software: you can redistribute it and/or modify it
under the terms of the [GNU General Public License](LICENSE), version 3 or (at
your option) any later version. It comes with no warranty.

The license covers everything in this repository, icons and docs included, except
`icons/github-sponsors.png` and `icons/ko-fi.png`, which show the logos of GitHub and
Ko-fi and belong to their owners, and the typefaces in `fonts/`, which are under the
SIL Open Font License. The license also covers every commit in the repository's
history, with the same exceptions. Copies
made before the license was added carry no license file; Saka404 grants the same
license for their own work in those too.
