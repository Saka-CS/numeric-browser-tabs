# Numeric Browser Tabs

A local Brave/Chromium extension that prepends each tab's title with the
superscript digit of its Ctrl+digit shortcut (`¹ GitHub`, `² Docs`, and `⁹` on
the last tab of a window with 9 or more tabs). See `CONTEXT.md` for the
vocabulary and `docs/adr/` for decisions.

Plain JavaScript, Manifest V3, no build step, no dependencies.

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

The tests cover `core.js`, the pure module that holds every marking decision
(history padding's navigation handling included, with fake timers), and
`background.js`'s bookmark handling against a fake browser. The rest of
`background.js` and all of `content.js` are thin glue and are checked by hand
in the browser.

## Files

- `core.js`: pure decisions (shortcut positions, marking, own titles, history
  padding). Loads as a classic content script, via `importScripts` in the
  service worker, and via `require` in Node.
- `background.js`: service worker; answers "what is my shortcut position?" and
  pushes new positions when tabs open, close, move or change windows; injects
  the content script into already-open (non-sleeping) tabs on install,
  extension reload and browser start-up; strips the mark from every new
  bookmark (synced and imported ones too, whether or not a tab matches), and
  renames a bookmark back to its tab's own title when a rename gives it an
  open tab's marked title (the Ctrl+D bubble writes the marked name back when
  it closes). Other renames are left alone.
- `content.js`: runs in each page's top frame, applies the mark, and reports
  navigations and title changes for history padding.
- `test/`: `node --test` suite for `core.js`, plus `background.js` bookmark
  handling against a fake browser.
