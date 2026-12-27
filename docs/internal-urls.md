# Why internal pages say loafer://

Loafer's own pages are `loafer://settings`, `loafer://history` and so on, in the
address, the suggestions, bookmarks and anything you copy. Inside, they're still
Chromium's `chrome://` pages. This is why, and where it happens.

## The rule

**`chrome://` is what loads and what every security check sees. `loafer://` is
what a person sees, copies, saves and types.**

Chromium decides what an internal page may do by its scheme, in over a hundred
places. Making `loafer://` a scheme of its own, or changing the address Chromium
keeps for a page, would mean getting every one of those right again at every
upgrade. Changing only what is shown gives the same result without touching them.

## Where it happens

All from `scripts/lib/gen-internal-urls.py` and `scripts/lib/gen-scheme.py`, with
one helper, `url_formatter::BrandInternalUrl`, and the name from `config.sh`:

| What | Chromium file |
|---|---|
| Every address shown as text | `components/url_formatter/url_formatter.cc` |
| Copying the address | `components/omnibox/browser/omnibox_text_util.cc` |
| Bookmarks | `chrome/browser/ui/bookmarks/bookmark_utils.cc` |
| Suggestions | `chrome_autocomplete_provider_client.cc` |
| History, which keeps no internal pages | `chrome/browser/history/history_utils.cc` |
| Typing a `loafer://` address | `profile_io_data.cc`, `url_fixer.cc` |

`loafer://history` is the exception: it opens Loafer's own history page, not
Chromium's, which is still at `chrome://history`. And in a window with the
sidebar, `loafer://settings` opens the Settings window.

## Where it still says chrome://

On purpose: DevTools, `view-source:`, `document.URL` inside the pages, and links
in their own code. Typing `chrome://settings` works and shows `loafer://settings`.

`scripts/verify-internal-urls.sh` checks all of this in a running browser.
