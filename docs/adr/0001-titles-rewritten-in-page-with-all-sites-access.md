# Titles are rewritten inside the page, so the extension needs access to all sites

Chromium offers no API for an extension to set a tab's title, so the only way to apply a mark is a content script that sets `document.title` in the page. We accepted the "read and change all your data on all websites" host permission instead of limiting it to a chosen list of sites, because marks that appear on only some tabs would defeat the purpose. No network-capable permission is requested, and the content script never makes requests.

## Consequences

- The mark becomes the page's actual title, so it leaks into history, session restore and OS window titles. Bookmarks are the one place we actively clean up: when a new bookmark's name is an open tab's own title carrying any valid mark (not necessarily the tab's current one) and the tab has the same URL, it is renamed to that tab's own title. Bookmarks that match no open tab — synced, imported, or hand-named — are left alone.
- Unmarkable tabs (pages that refuse content scripts) and sleeping tabs are unavoidable gaps.
