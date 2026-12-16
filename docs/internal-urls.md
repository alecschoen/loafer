# Why chrome:// kept coming back, and the fix that is not a bandage

Status: implemented and verified 2026-09-02 (Dev build; Release chain pending).
`scripts/verify-internal-urls.sh` passes all checks: bare `loafer`, `loafer://`
and `loafer://se` each yield only `loafer://` suggestions, Settings opened via
a `chrome://` request loads, History records no internal pages. Two sites in
section 2C were found by the verifier, not by the analysis: `IsHandledProtocol`
(`profile_io_data.cc`) and the bare-scheme default host in `url_fixer.cc`.
Screenshots (omnibox display, Ctrl+C paste) are the remaining checks.
Every file:line below was read in the vendored Chromium 152.0.7977.64 tree.
The pin has since moved to 153.0.8010.52, so individual line numbers may have
drifted; the mechanism itself was re-verified end to end on 153 by
`scripts/verify-internal-urls.sh` (8/8, 2026-09-22).

**One page is Loafer's own under Chromium's name (LOAF-283, 2026-10-17).**
The `loafer://` rewrite (`HandleProductSchemeRewrite`, `gen-scheme.py`) maps
the host `history` to `loafer-history`. So `loafer://history` loads Loafer's
history page, `chrome://loafer-history`, and keeps `loafer://history` as its
displayed URL (1.1). Chromium's own page is still at `chrome://history`,
though `BrandInternalUrl` shows that one as `loafer://history` too.

## 1. Root cause

### 1.1 The displayed URL is always the requested URL

`content/browser/renderer_host/navigation_controller_impl.cc:450`
(`RewriteUrlForNavigation`):

```
*url_to_load = *virtual_url = original_url;
RewriteURLIfNecessary(url_to_load, ...);      // may change what LOADS
```

The *virtual URL* is what the omnibox shows and what history stores. It is
assigned from the URL that was **requested** and never touched again by the
rewrite machinery, except in one case: a redirect after the forward rewriter
returned `true` (`browser_url_handler_impl.cc:132-165`,
`UpdateVirtualURLToURL` at `navigation_controller_impl.cc:1723`).

Our `loafer://` alias lived entirely inside that machinery
(`gen-scheme.py`: forward `loafer://`->`chrome://`, reverse
`chrome://`->`loafer://`). Two consequences:

- A request for `chrome://settings` shows `chrome://settings`. The reverse
  handler is not consulted for the requested URL, by design. There is no
  hook anywhere in that layer that could ever have changed it.
- Our forward handler returns `false` (so later handlers run), which also
  means `reverse_on_redirect` is never set, so the reverse handler is dead
  code even for redirects.

### 1.2 Every browser-generated navigation requests chrome://

`chrome/common/webui_url_constants.h` holds 117 literal `"chrome://..."`
constants (`kChromeUISettingsURL = "chrome://settings/"` at :281). Menu
items, keyboard commands, the About row, "Edit preferences" all navigate to
those constants. Combined with 1.1, every one of them displays `chrome://`.

### 1.3 The omnibox suggestions

- `BuiltinProvider` (the "chrome-urls / flags / ..." completions) was
  correctly moved to `loafer://` via `GetEmbedderRepresentationOfAboutScheme`.
- `ChromeAutocompleteProviderClient::GetBuiltinsToProvideAsUserTypes`
  (`chrome_autocomplete_provider_client.cc:448-460`) was **half patched**:
  two literals rewritten, the other two still use the `chrome://` constants.
  That is exactly the "first two loafer, then chrome://" list in the
  screenshot.
- History suggestions: `HistoryTabHelper` stores
  `web_contents()->GetLastCommittedURL()` (`history_tab_helper.cc:537`),
  which is the virtual URL, i.e. `chrome://settings` per 1.1. The Shortcuts
  database copies omnibox matches. Clearing history did not help because the
  builtins above were re-supplying `chrome://`.

### 1.4 "Your Chromium" in Settings

Not a string in the binary (the B.8 paks contain "Your Loafer"). It is the
profile's stored name:

- `~/.local/share/loafer-dev/Local State` -> `/profile/info_cache/Default/name`
- `~/.local/share/loafer-dev/Default/Preferences` -> `/profile/name`

Chosen once at profile creation by
`ProfileAttributesStorage::ChooseNameForNewProfile`
(`profile_attributes_storage.cc:649`) from
`IDS_PROFILE_MENU_PLACEHOLDER_PROFILE_NAME`, which was "Your Chromium" when
the dev profile was created. Data, not code.

### 1.5 Chrome logo in the panel / taskbar

`scripts/install-desktop.sh` has never been run, so KDE has no `loafer.desktop`
to match the window class against and falls back to whatever it can find.
Inferred, not verified on the running session; the fix (install the entry)
is the same either way.

## 2. Three ways to fix it, and why only one is right

### A. Make `loafer://` a first-class WebUI scheme (loads as loafer://)

Every privilege decision hardcodes `chrome`:

- `content/public/common/url_utils.cc:31-35` `IsWebUIScheme` - literal list,
  ignores `GetAdditionalWebUISchemes`.
- `content/public/browser/webui_config_map.cc:72-100` - origin-keyed map with
  a `CHECK_EQ` on the scheme.
- `content/renderer/render_thread_impl.cc:880-912` - renderer registers only
  `chrome` as WebUI/display-isolated.
- `content/browser/webui/web_ui_data_source_impl.cc:366,417` - CSP CHECKs.
- 20 literal `SchemeIs(kChromeUIScheme)` sites in `content/browser`, 101 in
  `chrome/browser`. Each one is a privilege or security decision that would
  now silently return false for a `loafer://` page.

Chromium never abstracted this; `chrome-untrusted://` was added by touching
those sites by hand. Weeks of security-relevant work for the same visible
result as option B.

### B. Rewrite the navigation entry's virtual URL

One choke point exists (`NavigationEntryImpl::GetVirtualURL`,
`navigation_entry_impl.cc:575`), but
`WebContentsImpl::GetLastCommittedURL()` **also** returns the virtual URL
(`web_contents_impl.cc:1727`). The 101 `chrome/browser` scheme checks mostly
read that, so they would all start seeing `loafer://` and flip. Same blast
radius as A, less obviously.

### C. Presentation layer (recommended)

`chrome://` stays the internal identity: it is what loads, what commits, what
every security check sees. `loafer://` is the identity the user **sees,
copies, stores and types**. This is exactly how Chromium already treats
`about:` (typed) vs `chrome:` (internal) and `view-source:` (display), so it
is the layering the code base was built for, not a workaround.

Every native URL-to-text conversion funnels through one function:
`url_formatter::FormatUrlWithAdjustments`
(`components/url_formatter/url_formatter.cc:600`). The scheme bytes are
copied verbatim at :635. `LocationBarModelImpl::GetFormattedURL` (omnibox
display and edit text, `omnibox_edit_model.cc:401-402`),
`FormatUrlForSecurityDisplay`, hover cards, all end up there. "chrome" and
"loafer" are both 6 characters, so no offset adjustments are needed (the
generator must assert this, or emit an `OffsetAdjuster::Adjustment`).

Patches, all `.cc`, all seconds in the Dev build, no `.grd` cascade:

| # | File | What |
|---|------|------|
| P1 | `components/url_formatter/url_formatter.cc:635` | after copying the scheme, swap `chrome` -> `loafer` |
| P2 | `components/omnibox/browser/omnibox_text_util.cc:165-176` | Ctrl+C of an unmodified omnibox copies `navigation_entry_url.spec()`; brand it |
| P3 | `chrome/browser/history/history_utils.cc` `CanAddURLToHistory` | Chromium never records `chrome://` pages; add `loafer://` to the same blocklist so typed and menu-opened internal pages behave alike (the alternative, storing branded URLs via `history_tab_helper.cc:537`, would have recorded pages Chromium deliberately keeps out of history) |
| P4 | `chrome/browser/ui/bookmarks/bookmark_utils.cc:154` `GetURLToBookmark` | brand, so bookmarks store `loafer://` |
| P5 | `chrome_autocomplete_provider_client.cc:448` | build all four user-type builtins from the constants with the scheme swapped; no literals |
| P6 | `overrides/.../loafer_sidebar_page_handler.cc:134` | brand the tab URL we send to the sidebar |
| P7 | `chrome/browser/profiles/profile_io_data.cc` `IsHandledProtocol` | `loafer` is a handled protocol, so the omnibox classifies `loafer://…` as a URL (found by the verifier) |
| P8 | `components/url_formatter/url_fixer.cc` | a bare `loafer://` gets the default host like `chrome://` does, so it is a URL, not a search query (found by the verifier) |
| - | `gen-scheme.py` | delete `ReverseProductSchemeRewrite` (dead); keep the forward `loafer://`->`chrome://` load rewrite |

One shared helper (`BrandInternalUrl(const GURL&)`, generated from
`config.sh`) so a rename remains one edit.

What still says `chrome://` afterwards, deliberately: `document.URL` inside
WebUI pages, DevTools, `view-source:`, the origin line in page-info, and
links inside WebUI page content (1824 literals in web resources; they load
fine and display as `loafer://` once navigated). Typing `chrome://settings`
still works and displays as `loafer://settings`. (Since LOAF-215, in a
window with the sidebar, loafer://settings opens Loafer's Settings window
at that place instead of Chromium's page; only a window without the
sidebar, such as `--headless=new`, still shows Chromium's.)

## 3. The other symptoms

- **Profile name**: rename in Settings > You and Loafer, or edit the two JSON
  keys in 1.4 with the browser closed. Optional code follow-up: a one-time
  migration treating the pre-rebrand placeholder as a default name.
- **Desktop entry**: run `scripts/install-desktop.sh`; its `Exec` should
  point at a stable launcher, not a specific `out/` dir.
- **Vector icons** (omnibox "Loafer" chip, suggestion icon, app-menu row):
  `components/vector_icons/chromium/product.icon` (canvas 24),
  `chrome/app/vector_icons/chrome_product.icon` (16),
  `components/vector_icons/chromium/product_refresh.icon` (24, coloured).
  The kit mark uses only absolute `M`/`C`/`Z` commands with an evenodd fill,
  which is the `.icon` default, so a ~40-line converter suffices.
- **chrome://version favicon**:
  `components/resources/default_{100,200}_percent/chromium/favicon_product.png`.
- **Translations**: 539 `.xtb` files still say "Chromium"; only visible with
  a non-English UI language. Roadmap.

## 4. Acceptance criteria (what "fixed" means this time)

Checked mechanically after the Dev build:
- `sqlite3 History "select url from urls"` on a fresh profile after opening
  Settings from the menu contains `loafer://settings/` and no `chrome://`.
- Omnibox user-type builtins contain no `chrome://` (unit-level check of P5).

Checked by hand, one screenshot each:
- Menu > Settings: omnibox reads `loafer://settings`.
- Ctrl+L, Ctrl+C on that page, paste: `loafer://settings/`.
- Type `loafer` in the omnibox: every suggestion is `loafer://`.
