# Titles are rewritten inside the page, so the extension needs access to all sites

Chromium offers no API for an extension to set a tab's title, so the only way to apply a mark is a content script that sets `document.title` in the page. We accepted the "read and change all your data on all websites" host permission instead of limiting it to a chosen list of sites, because marks that appear on only some tabs would defeat the purpose. No network-capable permission is requested, and the content script never makes requests.

## Consequences

- The mark becomes the page's actual title, so it leaks into history, session restore and OS window titles. Bookmarks are the one place we actively clean up: whenever a bookmark is created or renamed and its name is an open tab's own title carrying any valid mark (not necessarily the tab's current one) and the tab has the same URL, it is renamed to that tab's own title. Renames count because Chromium's Ctrl+D / star bubble creates the bookmark first and then, when it closes, writes back its Name field, which still holds the marked title it was filled with (issue #8). This replaces the earlier rule that renames are never touched (issue #7): a bookmark renamed by hand to an open tab's marked title is cleaned up too, since that write looks the same as the bubble's. Bookmarks that match no open tab — synced, imported, or hand-named — are left alone.
- Unmarkable tabs (pages that refuse content scripts) and sleeping tabs are unavoidable gaps.
