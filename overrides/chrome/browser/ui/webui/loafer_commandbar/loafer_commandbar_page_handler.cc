#include "chrome/browser/ui/webui/loafer_commandbar/loafer_commandbar_page_handler.h"

#include <algorithm>
#include <utility>
#include <vector>

#include "base/functional/bind.h"
#include "base/i18n/case_conversion.h"
#include "base/strings/strcat.h"
#include "base/strings/string_number_conversions.h"
#include "base/containers/flat_map.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/strings/escape.h"
#include "chrome/browser/history/history_service_factory.h"
#include "chrome/browser/search_engines/template_url_service_factory.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface_iterator.h"
#include "chrome/browser/ui/loafer/report/report_problem.h"
#include "chrome/browser/ui/loafer/search/site_searches.h"
#include "chrome/browser/ui/loafer/update/update_service.h"
#include "components/history/core/browser/history_service.h"
#include "components/history/core/browser/history_types.h"
#include "components/keyed_service/core/service_access_type.h"
#include "components/search_engines/template_url.h"
#include "components/search_engines/template_url_starter_pack_data.h"
#include "components/search_engines/template_url_service.h"
#include "components/tabs/public/tab_interface.h"
#include "ui/base/base_window.h"
#include "chrome/browser/autocomplete/chrome_autocomplete_provider_client.h"
#include "chrome/browser/autocomplete/chrome_autocomplete_scheme_classifier.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/loafer/shell/link_window.h"
#include "chrome/browser/ui/loafer/shell/pip_toggle.h"
#include "chrome/browser/ui/loafer/shell/placeholder_tab.h"
#include "chrome/browser/ui/loafer/shell/reader.h"
#include "chrome/browser/ui/loafer/shell/screenshot.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service_factory.h"
#include "chrome/browser/ui/loafer/sync/sync_service.h"
#include "chrome/browser/ui/loafer/whats_new/whats_new.h"
#include "chrome/browser/ui/tabs/split_tab_metrics.h"
#include "components/split_tabs/split_tab_visual_data.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/loafer_commandbar_host.h"
#include "chrome/browser/ui/webui/loafer_history/loafer_history_ui.h"
#include "chrome/browser/ui/webui/loafer_settings/loafer_settings_index.h"
#include "chrome/browser/ui/views/frame/loafer_settings_window.h"
#include "chrome/browser/ui/views/frame/loafer_sidebar_web_view.h"
#include "chrome/app/chrome_command_ids.h"
#include "chrome/common/pref_names.h"
#include "components/search_engines/choice_made_location.h"
#include "components/search_engines/template_url_data.h"
#include "chrome/browser/ui/loafer/shell/own_themes.h"
#include "chrome/browser/ui/color/loafer_themes.h"
#include "chrome/browser/ui/loafer/shell/shell_prefs.h"
#include "chrome/browser/ui/loafer/shortcuts/shortcuts.h"
#include "base/no_destructor.h"
#include "components/prefs/pref_service.h"
#include "ui/base/accelerators/accelerator.h"
#include "ui/views/widget/widget.h"
#include "chrome/browser/ui/webui/loafer_commandbar/loafer_commandbar_ui.h"
#include "chrome/browser/ui/webui/loafer_commandbar/loafer_moving_in.h"
#include "content/public/browser/web_ui.h"
#include "components/omnibox/browser/autocomplete_classifier.h"
#include "components/omnibox/browser/autocomplete_input.h"
#include "components/omnibox/browser/autocomplete_match.h"
#include "components/omnibox/browser/autocomplete_match_type.h"
#include "components/omnibox/browser/autocomplete_result.h"
#include "components/url_formatter/product_scheme.h"
#include "components/url_formatter/url_fixer.h"
#include "content/public/browser/web_contents.h"
#include "third_party/metrics_proto/omnibox_event.pb.h"
#include "third_party/metrics_proto/omnibox_focus_type.pb.h"

LoaferCommandBarPageHandler::LoaferCommandBarPageHandler(
    mojo::PendingReceiver<loafer_commandbar::mojom::PageHandler> receiver,
    mojo::PendingRemote<loafer_commandbar::mojom::Page> page,
    BrowserWindowInterface* browser,
    LoaferCommandBarUI* ui)
    : receiver_(this, std::move(receiver)),
      page_(std::move(page)),
      browser_(browser),
      ui_(ui) {
  controller_ = std::make_unique<AutocompleteController>(
      std::make_unique<ChromeAutocompleteProviderClient>(profile()),
      AutocompleteControllerConfig{
          .provider_types = AutocompleteClassifier::DefaultOmniboxProviders()});
  controller_->AddObserver(this);
  own_themes_ = loafer::shell::PushOwnThemes(base::BindRepeating(
      [](LoaferCommandBarPageHandler* self, const std::string& themes) {
        self->page_->OnThemes(themes);
      },
      // The subscription is ours and goes with us.
      base::Unretained(this)));
}

LoaferCommandBarPageHandler::~LoaferCommandBarPageHandler() = default;

Profile* LoaferCommandBarPageHandler::profile() {
  return browser_->GetProfile();
}

std::string LoaferCommandBarPageHandler::CurrentUrl() {
  TabStripModel* model = browser_->GetTabStripModel();
  content::WebContents* contents =
      model ? model->GetActiveWebContents() : nullptr;
  if (!contents) {
    return std::string();
  }
  return url_formatter::BrandInternalUrl(contents->GetLastCommittedURL()).spec();
}

void LoaferCommandBarPageHandler::Query(const std::string& text,
                                        int32_t cursor_position) {
  keyword_.clear();
  AutocompleteInput input(base::UTF8ToUTF16(text),
                          static_cast<size_t>(cursor_position),
                          metrics::OmniboxEventProto::OTHER,
                          ChromeAutocompleteSchemeClassifier(profile()));
  const GURL current(CurrentUrl());
  if (current.is_valid()) {
    input.set_current_url(current);
  }
  input.set_focus_type(text.empty()
                           ? metrics::OmniboxFocusType::INTERACTION_FOCUS
                           : metrics::OmniboxFocusType::INTERACTION_DEFAULT);
  controller_->Start(input);
}

void LoaferCommandBarPageHandler::OnResultChanged(
    AutocompleteController* controller,
    bool default_match_changed) {
  if (!page_) {
    return;
  }
  std::vector<loafer_commandbar::mojom::MatchPtr> out;
  const AutocompleteResult& result = controller->result();
  for (const AutocompleteMatch& m : result) {
    // Searching a site (LOAF-16): its own results only, as the omnibox's
    // keyword mode shows them.
    if (!keyword_.empty() && m.keyword != keyword_) {
      continue;
    }
    // A search with nothing to search (LOAF-574): the keyword provider's
    // "<Type search term>" for a site's name typed alone, and the "?"
    // placeholder. Neither goes anywhere; the site's own row offers it.
    if (AutocompleteMatch::IsSearchType(m.type) &&
        !m.destination_url.is_valid()) {
      continue;
    }
    auto mp = loafer_commandbar::mojom::Match::New();
    mp->contents = base::UTF16ToUTF8(m.contents);
    mp->description = base::UTF16ToUTF8(m.description);
    mp->destination_url = m.destination_url;
    mp->fill_into_edit = base::UTF16ToUTF8(m.fill_into_edit);
    mp->type = omnibox::AutocompleteMatchTypeToString(m.type);
    mp->is_search = AutocompleteMatch::IsSearchType(m.type);
    mp->is_open_tab = m.has_tab_match.value_or(false) ||
                      (!mp->is_search && FindOpenTab(m.destination_url) >= 0);
    out.push_back(std::move(mp));
  }
  std::string inline_completion;
  if (const AutocompleteMatch* def = result.default_match()) {
    inline_completion = base::UTF16ToUTF8(def->inline_autocompletion);
  }
  page_->OnResults(std::move(out), inline_completion, CurrentUrl());
}

void LoaferCommandBarPageHandler::Navigate(const GURL& url,
                                           bool new_tab,
                                           ui::PageTransition transition) {
  if (!url.is_valid()) {
    return;
  }
  // A bar opened by "new tab" creates the tab here, at the moment something
  // is actually chosen -- that is the whole point of not opening one up
  // front. Taken once per opening, in Opening().
  new_tab = new_tab || for_new_tab_;
  for_new_tab_ = false;
  // Opened to start a split (LOAF-112): the page opens in a tab of its own
  // and, loading, joins the one on screen as the split's second half.
  TabStripModel* strip = browser_ ? browser_->GetTabStripModel() : nullptr;
  content::WebContents* stay =
      for_split_ && strip ? strip->GetActiveWebContents() : nullptr;
  for_split_ = false;
  if (stay) {
    NavigateParams params(browser_, url, transition);
    params.disposition = WindowOpenDisposition::kNewBackgroundTab;
    ::Navigate(&params);
    content::WebContents* join = params.navigated_or_inserted_contents;
    loafer::SpacesService* spaces =
        loafer::SpacesServiceFactory::GetForProfile(profile());
    if (join && spaces &&
        !spaces->SplitTabs(browser_, stay, join, /*join_first=*/false,
                           split_tabs::SplitTabLayout::kSideBySide,
                           split_tabs::SplitTabCreatedSource::kKeyboardShortcut)) {
      // Not splittable after all: the new tab is simply the one shown.
      if (const int at = strip->GetIndexOfWebContents(join);
          at != TabStripModel::kNoTab) {
        strip->ActivateTabAt(at);
      }
    }
    Close();
    return;
  }
  // An empty window is already showing a blank placeholder tab. Filling that
  // in place is what the user means by "open this" -- opening a second tab
  // beside it would leave the blank one behind forever.
  if (new_tab) {
    TabStripModel* model = browser_ ? browser_->GetTabStripModel() : nullptr;
    content::WebContents* active =
        model ? model->GetActiveWebContents() : nullptr;
    if (loafer::shell::IsPlaceholderTab(active)) {
      loafer::shell::ClearPlaceholderTab(active);
      new_tab = false;
    }
  }
  NavigateParams params(browser_, url, transition);
  params.disposition = new_tab ? WindowOpenDisposition::kNewForegroundTab
                               : WindowOpenDisposition::kCurrentTab;
  ::Navigate(&params);
  Close();
}

int LoaferCommandBarPageHandler::FindOpenTab(const GURL& url) {
  TabStripModel* model = browser_->GetTabStripModel();
  if (!model || !url.is_valid()) {
    return -1;
  }
  for (int i = 0; i < model->count(); ++i) {
    content::WebContents* contents = model->GetWebContentsAt(i);
    if (!contents || i == model->active_index()) {
      continue;
    }
    // The whole address but its #fragment: origin and path alone took
    // another video, or another search, for this one -- and since a typed
    // address switches too (LOAF-514), a page typed could never load.
    if (contents->GetLastCommittedURL().GetWithoutRef() ==
        url.GetWithoutRef()) {
      return i;
    }
  }
  return -1;
}

void LoaferCommandBarPageHandler::ShowTab(BrowserWindowInterface* window,
                                          content::WebContents* contents) {
  if (!window || !contents) {
    return;
  }
  // In another space: that space on screen first (LOAF-208). Activating
  // the tab alone left the window on the space it was showing, the tab
  // shown under that space's name and missing from its list.
  if (loafer::SpacesService* spaces =
          loafer::SpacesServiceFactory::GetForProfile(profile())) {
    const int32_t space = spaces->GetTabSpace(contents);
    if (space &&
        space != spaces->GetActiveSpace(window->GetSessionID().id())) {
      spaces->SetActiveSpace(window, space);
    }
  }
  // Looked up again: the space's switch may have moved it in the strip.
  TabStripModel* model = window->GetTabStripModel();
  const int index =
      model ? model->GetIndexOfWebContents(contents) : TabStripModel::kNoTab;
  if (index != TabStripModel::kNoTab) {
    model->ActivateTabAt(index);
    if (window != browser_ && window->GetWindow()) {
      window->GetWindow()->Activate();
    }
  }
}

bool LoaferCommandBarPageHandler::ListsTabsOf(BrowserWindowInterface* window) {
  return window->GetProfile() == profile() &&
         window->GetType() == BrowserWindowInterface::TYPE_NORMAL;
}

bool LoaferCommandBarPageHandler::GoToOpenTab(const GURL& url) {
  // Arc/Chrome "switch to this tab": if the page is already open in this
  // window, go there instead of loading it again.
  const int open = FindOpenTab(url);
  if (open < 0) {
    return false;
  }
  TabStripModel* strip = browser_->GetTabStripModel();
  content::WebContents* contents = strip->GetWebContentsAt(open);
  if (for_split_) {
    // For a split, the open tab joins the page on screen instead of being
    // switched to (LOAF-112) -- when it can; else the page opens anew.
    loafer::SpacesService* spaces =
        loafer::SpacesServiceFactory::GetForProfile(profile());
    if (!spaces ||
        !spaces->SplitTabs(browser_, strip->GetActiveWebContents(), contents,
                           /*join_first=*/false,
                           split_tabs::SplitTabLayout::kSideBySide,
                           split_tabs::SplitTabCreatedSource::kKeyboardShortcut)) {
      return false;
    }
    for_split_ = false;
  } else {
    // In another space, that space comes on screen with it (LOAF-514):
    // activating the tab alone showed it under this space's name.
    ShowTab(browser_, contents);
  }
  Close();
  return true;
}

void LoaferCommandBarPageHandler::OpenMatch(int32_t index, bool new_tab) {
  const AutocompleteResult& result = controller_->result();
  if (index < 0 || static_cast<size_t>(index) >= result.size()) {
    return;
  }
  const AutocompleteMatch& m = *(result.begin() + index);
  if (!new_tab && !AutocompleteMatch::IsSearchType(m.type) &&
      GoToOpenTab(m.destination_url)) {
    return;
  }
  Navigate(m.destination_url, new_tab, m.transition);
}

void LoaferCommandBarPageHandler::OpenText(const std::string& text,
                                           bool new_tab) {
  // The same classification the omnibox does on Enter: URL if it fixes up to
  // one, else a search on the default engine.
  AutocompleteMatch match;
  GURL alternate;
  AutocompleteClassifier* classifier =
      controller_->autocomplete_provider_client()->GetAutocompleteClassifier();
  if (classifier) {
    classifier->Classify(base::UTF8ToUTF16(text), /*prefer_keyword=*/false,
                         /*allow_exact_keyword_match=*/true,
                         metrics::OmniboxEventProto::OTHER, &match, &alternate);
  }
  GURL url = match.destination_url;
  if (!url.is_valid()) {
    url = url_formatter::FixupURL(text, std::string());
  }
  // An address typed whole, already open: the bar lists it as "switch to
  // tab", and Enter does that rather than load it again here (LOAF-514).
  if (!new_tab && !AutocompleteMatch::IsSearchType(match.type) &&
      GoToOpenTab(url)) {
    return;
  }
  Navigate(url, new_tab, ui::PAGE_TRANSITION_TYPED);
}

void LoaferCommandBarPageHandler::Opening(OpeningCallback callback) {
  BrowserView* view =
      browser_ ? BrowserView::GetBrowserViewForBrowser(browser_) : nullptr;
  for_new_tab_ = view && view->ConsumeLoaferCommandBarNewTab();
  for_split_ = view && view->ConsumeLoaferCommandBarSplit();
  // Ctrl+L and the URL chip edit the page on screen: its address, ready to
  // change. A new tab, or the empty window's placeholder, starts empty.
  TabStripModel* model = browser_ ? browser_->GetTabStripModel() : nullptr;
  content::WebContents* active =
      model ? model->GetActiveWebContents() : nullptr;
  std::string start;
  if (!for_new_tab_ && !for_split_ && active &&
      !loafer::shell::IsPlaceholderTab(active)) {
    start = CurrentUrl();
  }
  quick_start_ = LoaferCommandBarHost::ConsumeQuickStart(browser_);
  const std::optional<bool> whats_new =
      LoaferCommandBarHost::ConsumeWhatsNew(browser_);
  whats_new_ = whats_new.has_value();
  whats_new_update_ = whats_new.value_or(false);
  const bool guide = quick_start_ || whats_new_;
  // Ctrl+H (LOAF-312): @history, nothing typed yet -- the newest pages.
  const bool history = LoaferCommandBarHost::ConsumeHistory(browser_) && !guide;
  if (history) {
    start.clear();
  }
  LoaferCommandBarHost::SetCloseOnDeactivate(browser_, !guide);
  std::move(callback).Run(guide ? std::string() : start, CurrentLook(),
                          for_split_, quick_start_, whats_new_,
                          history ? "history" : "");
}

base::flat_map<std::string, std::string>
LoaferCommandBarPageHandler::CurrentLook() {
  BrowserView* view =
      browser_ ? BrowserView::GetBrowserViewForBrowser(browser_) : nullptr;
  LoaferCommandBarHost::Look look = LoaferCommandBarHost::LookFor(browser_);
  // Where the bar hangs in the window, and the window's size: the page
  // paints the slice of a gradient space's gradient behind it (LOAF-216).
  if (view && view->GetWidget()) {
    const gfx::Rect window = view->GetWidget()->GetWindowBoundsInScreen();
    const gfx::Rect anchor = LoaferCommandBarHost::BarAnchor(view);
    look["--win-w"] = base::NumberToString(window.width());
    look["--win-h"] = base::NumberToString(window.height());
    look["--pop-cx"] = base::NumberToString(anchor.CenterPoint().x() - window.x());
    look["--pop-y"] = base::NumberToString(anchor.y() - window.y());
  }
  return look;
}

namespace {

// @settings (LOAF-315): the hidden Settings page's rows that match |query|,
// best first -- a name that starts with it, then a word in the name that
// does, then the name holding it anywhere, then its line below, then the
// words the window's search finds it by -- at most |max|, the window's order
// within each. An empty query gives the groups.
std::vector<loafer_commandbar::mojom::ScopeItemPtr> SettingsItems(
    const std::string& query,
    std::vector<loafer_settings::mojom::SettingGroupPtr> groups,
    std::vector<loafer_settings::mojom::SettingRowPtr> rows,
    size_t max) {
  std::vector<loafer_commandbar::mojom::ScopeItemPtr> out;
  const std::string q = base::ToLowerASCII(
      base::TrimWhitespaceASCII(query, base::TRIM_ALL));
  if (q.empty()) {
    for (const auto& g : groups) {
      auto item = loafer_commandbar::mojom::ScopeItem::New();
      item->id = "group:" + g->id;
      item->title = g->label;
      item->glyph = "icon:" + g->icon;
      item->value = "group";
      out.push_back(std::move(item));
    }
    return out;
  }
  base::flat_map<std::string, const loafer_settings::mojom::SettingGroup*> by_id;
  for (const auto& g : groups) {
    by_id[g->id] = g.get();
  }
  std::vector<std::pair<int, size_t>> found;  // (score, row)
  for (size_t i = 0; i < rows.size(); ++i) {
    const std::string label = base::ToLowerASCII(rows[i]->label);
    int score = -1;
    if (base::StartsWith(label, q)) {
      score = 0;
    } else if (label.find(" " + q) != std::string::npos) {
      score = 1;
    } else if (label.find(q) != std::string::npos) {
      score = 2;
    } else if (base::ToLowerASCII(rows[i]->sub).find(q) != std::string::npos) {
      score = 3;
    } else if (rows[i]->search.find(q) != std::string::npos) {
      score = 4;
    }
    if (score >= 0) {
      found.emplace_back(score, i);
    }
  }
  std::stable_sort(found.begin(), found.end(),
                   [](const auto& a, const auto& b) { return a.first < b.first; });
  for (const auto& [score, i] : found) {
    if (out.size() == max) {
      break;
    }
    const loafer_settings::mojom::SettingRow& r = *rows[i];
    const auto it = by_id.find(r.group);
    const std::string group = it == by_id.end() ? r.group : it->second->label;
    auto item = loafer_commandbar::mojom::ScopeItem::New();
    item->id = "row:" + r.key;
    item->title = r.label;
    item->subtitle = r.heading.empty() || r.heading == group
                         ? group
                         : group + " › " + r.heading;
    item->glyph = it == by_id.end() ? "" : "icon:" + it->second->icon;
    if (r.kind == "toggle") {
      if (r.flip) {
        item->toggle = r.on ? 1 : 0;
      } else {
        item->value = r.on ? "on" : "off";
      }
    } else if (r.kind == "choice" && r.on) {
      item->value = "chosen";
    }
    out.push_back(std::move(item));
  }
  return out;
}
// The guide's chips, by name: the commands whose keys they show.
int QuickStartCommand(const std::string& name) {
  static const base::NoDestructor<base::flat_map<std::string, int>> kCommands(
      base::flat_map<std::string, int>({
          {"commandBar", IDC_LOAFER_COMMAND_BAR},
          {"newTab", IDC_NEW_TAB},
          {"nextSpace", IDC_LOAFER_NEXT_SPACE},
          {"previousSpace", IDC_LOAFER_PREVIOUS_SPACE},
          {"pin", IDC_LOAFER_TOGGLE_PIN},
          {"clearSpace", IDC_LOAFER_CLEAR_SPACE},
          {"split", IDC_NEW_SPLIT_TAB},
          {"separate", IDC_LOAFER_CLOSE_SPLIT},
          {"sidebar", IDC_LOAFER_TOGGLE_SIDEBAR},
          {"downloads", IDC_SHOW_DOWNLOADS},
          {"history", IDC_SHOW_HISTORY},
          {"private", IDC_NEW_INCOGNITO_WINDOW},
          {"settings", IDC_OPTIONS},
          {"pip", IDC_LOAFER_PICTURE_IN_PICTURE},
          {"reader", IDC_LOAFER_READER_VIEW},
          {"screenshot", IDC_LOAFER_SCREENSHOT},
          {"screenshotFull", IDC_LOAFER_SCREENSHOT_FULL_PAGE},
          {"unloadOthers", IDC_LOAFER_UNLOAD_OTHER_TABS},
          {"unloadSpace", IDC_LOAFER_UNLOAD_SPACE},
          {"newLinkWindow", IDC_LOAFER_NEW_LINK_WINDOW},
          {"checkUpdates", IDC_LOAFER_CHECK_FOR_UPDATES},
          {"restartUpdate", IDC_LOAFER_RESTART_TO_UPDATE},
      }));
  auto it = kCommands->find(name);
  return it == kCommands->end() ? 0 : it->second;
}
}  // namespace

void LoaferCommandBarPageHandler::QuickStartKeys(
    const std::vector<std::string>& names,
    QuickStartKeysCallback callback) {
  base::flat_map<std::string, std::string> keys;
  for (const std::string& name : names) {
    const int command = QuickStartCommand(name);
    if (!command) {
      continue;
    }
    // The user's own binding (Settings > Shortcuts), else the default.
    const std::u16string text = loafer::shortcuts::ShortcutText(command);
    keys[name] = base::UTF16ToUTF8(text);
  }
  std::move(callback).Run(keys);
}

void LoaferCommandBarPageHandler::QuickStartSpace(
    QuickStartSpaceCallback callback) {
  loafer::SpacesService* spaces =
      loafer::SpacesServiceFactory::GetForProfile(profile());
  const loafer::Space* space =
      spaces ? spaces->GetSpace(
                   spaces->GetActiveSpace(browser_->GetSessionID().id()))
             : nullptr;
  if (!space) {
    std::move(callback).Run(std::string(), std::string(), std::string(), 0,
                            std::string(), std::string());
    return;
  }
  // Its own colour, not the one it shows in a theme: QuickStartSetSpace() has
  // it back.
  std::move(callback).Run(space->name, space->color, space->emoji,
                          spaces->archive_hours(),
                          loafer::SpacesService::ShownTheme(*space),
                          space->look);
}

void LoaferCommandBarPageHandler::QuickStartSetTheme(const std::string& theme) {
  if (!loafer::FindTheme(theme)) {
    return;
  }
  loafer::shell::SetTheme(theme);
  if (loafer::SpacesService* spaces =
          loafer::SpacesServiceFactory::GetForProfile(profile())) {
    spaces->SetSpaceTheme(
        spaces->GetActiveSpace(browser_->GetSessionID().id()), std::string(),
        std::string());
  }
}

void LoaferCommandBarPageHandler::QuickStartSetLook(const std::string& look) {
  loafer::SpacesService* spaces =
      loafer::SpacesServiceFactory::GetForProfile(profile());
  const int32_t id =
      spaces ? spaces->GetActiveSpace(browser_->GetSessionID().id()) : 0;
  const loafer::Space* space = spaces ? spaces->GetSpace(id) : nullptr;
  if (space) {
    spaces->SetSpaceTheme(id, std::string(space->theme), look);
  }
}

namespace {
// The engines the quick start offers, in its order (2026-10-15): the
// private ones, then Google. Their addresses are Chromium's own definitions
// (prepopulated_engines.json), but Google's, which ungoogled replaces with
// "No Search". |host| is how one the profile already has is recognised.
struct QuickStartEngineDef {
  const char* key;
  const char* name;
  const char* keyword;
  const char* search;
  const char* suggest;
  const char* host;
};
constexpr QuickStartEngineDef kQuickStartEngines[] = {
    {"duckduckgo", "DuckDuckGo", "duckduckgo.com",
     "https://duckduckgo.com/?q={searchTerms}",
     "https://duckduckgo.com/ac/?q={searchTerms}&type=list", "duckduckgo.com"},
    {"brave", "Brave Search", "search.brave.com",
     "https://search.brave.com/search?q={searchTerms}",
     "https://search.brave.com/api/suggest?q={searchTerms}&rich=true&rich_verticals=true",
     "search.brave.com"},
    {"startpage", "Startpage", "startpage.com",
     "https://www.startpage.com/sp/search?q={searchTerms}",
     "https://www.startpage.com/osuggestions?q={searchTerms}", "www.startpage.com"},
    {"qwant", "Qwant", "qwant.com", "https://www.qwant.com/?q={searchTerms}",
     "https://api.qwant.com/api/suggest/?q={searchTerms}", "www.qwant.com"},
    {"ecosia", "Ecosia", "ecosia.org", "https://www.ecosia.org/search?q={searchTerms}",
     "https://ac.ecosia.org?q={searchTerms}&type=list", "www.ecosia.org"},
    {"mojeek", "Mojeek", "mojeek.com", "https://www.mojeek.com/search?q={searchTerms}", "",
     "www.mojeek.com"},
    {"kagi", "Kagi", "kagi.com", "https://kagi.com/search?q={searchTerms}",
     "https://kagisuggest.com/api/autosuggest?q={searchTerms}", "kagi.com"},
    {"google", "Google", "google.com", "https://www.google.com/search?q={searchTerms}",
     "https://www.google.com/complete/search?client=firefox&q={searchTerms}",
     "www.google.com"},
};

// Where |t| searches, for "x".
GURL SearchedAt(const TemplateURLService& service, const TemplateURL& t) {
  return GURL(t.url_ref().ReplaceSearchTerms(TemplateURLRef::SearchTermsArgs(u"x"),
                                             service.search_terms_data()));
}

bool IsSearchEngine(const TemplateURL& t) {
  return t.type() == TemplateURL::NORMAL &&
         t.starter_pack_id() == template_url_starter_pack_data::StarterPackId::kNone;
}

// The profile's engine searching |host|, if it has one.
TemplateURL* EngineFor(TemplateURLService& service, const std::string& host) {
  for (TemplateURL* t : service.GetTemplateURLs()) {
    if (IsSearchEngine(*t) && SearchedAt(service, *t).host() == host) {
      return t;
    }
  }
  return nullptr;
}

// |t| made the default, as Settings makes it.
void MakeDefault(TemplateURLService& service, TemplateURL* t) {
  service.SetUserSelectedDefaultSearchProvider(
      t, search_engines::ChoiceMadeLocation::kSearchSettings);
}
}  // namespace

void LoaferCommandBarPageHandler::QuickStartSearch(
    QuickStartSearchCallback callback) {
  std::vector<loafer_commandbar::mojom::QuickStartEnginePtr> out;
  std::string custom_name, custom_url;
  TemplateURLService* service =
      TemplateURLServiceFactory::GetForProfile(profile());
  const TemplateURL* current =
      service && service->loaded() ? service->GetDefaultSearchProvider() : nullptr;
  const std::string current_host =
      current ? std::string(SearchedAt(*service, *current).host()) : std::string();
  bool listed = false;
  for (const QuickStartEngineDef& def : kQuickStartEngines) {
    auto e = loafer_commandbar::mojom::QuickStartEngine::New();
    e->key = def.key;
    e->name = def.name;
    e->current = current && current_host == def.host;
    e->suggests = *def.suggest != 0;
    listed |= e->current;
    out.push_back(std::move(e));
  }
  // A default of the user's own -- not "No Search", which searches nothing.
  if (current && !listed && SearchedAt(*service, *current).SchemeIsHTTPOrHTTPS() &&
      current->url().find("{searchTerms}") != std::string::npos &&
      current->url().rfind("http://{searchTerms}", 0) != 0) {
    custom_name = base::UTF16ToUTF8(current->short_name());
    custom_url = current->url();
    base::ReplaceSubstringsAfterOffset(&custom_url, 0, "{searchTerms}", "%s");
  }
  std::move(callback).Run(
      std::move(out), profile()->GetPrefs()->GetBoolean(prefs::kSearchSuggestEnabled),
      custom_name, custom_url);
}

void LoaferCommandBarPageHandler::QuickStartSetSearch(const std::string& key) {
  TemplateURLService* service =
      TemplateURLServiceFactory::GetForProfile(profile());
  if (!service || !service->loaded()) {
    return;
  }
  for (const QuickStartEngineDef& def : kQuickStartEngines) {
    if (key != def.key) {
      continue;
    }
    TemplateURL* t = EngineFor(*service, def.host);
    if (!t) {
      // Not in this profile's region's list: added, as Settings would add it.
      TemplateURLData data;
      data.SetShortName(base::UTF8ToUTF16(def.name));
      data.SetKeyword(base::UTF8ToUTF16(def.keyword));
      data.SetURL(def.search);
      data.suggestions_url = def.suggest;
      t = service->Add(std::make_unique<TemplateURL>(data));
    }
    if (t) {
      MakeDefault(*service, t);
    }
    return;
  }
}

void LoaferCommandBarPageHandler::QuickStartSetCustomSearch(
    const std::string& name,
    const std::string& url,
    QuickStartSetCustomSearchCallback callback) {
  TemplateURLService* service =
      TemplateURLServiceFactory::GetForProfile(profile());
  std::string address(base::TrimWhitespaceASCII(url, base::TRIM_ALL));
  if (address.find("%s") == std::string::npos) {
    std::move(callback).Run("Put %s in the address where your search words go.");
    return;
  }
  base::ReplaceSubstringsAfterOffset(&address, 0, "%s", "{searchTerms}");
  std::string probe = address;
  base::ReplaceSubstringsAfterOffset(&probe, 0, "{searchTerms}", "x");
  const GURL at(probe);
  if (!at.is_valid() || !at.SchemeIsHTTPOrHTTPS() || at.host().empty()) {
    std::move(callback).Run("That isn't a web address. It starts with https://.");
    return;
  }
  if (!service || !service->loaded()) {
    std::move(callback).Run("Search engines aren't ready yet. Try again in a moment.");
    return;
  }
  std::string label(base::TrimWhitespaceASCII(name, base::TRIM_ALL));
  if (label.empty()) {
    label = std::string(at.host());
  }
  TemplateURL* t = nullptr;
  for (TemplateURL* existing : service->GetTemplateURLs()) {
    if (IsSearchEngine(*existing) && existing->url() == address) {
      t = existing;
      break;
    }
  }
  if (!t) {
    TemplateURLData data;
    data.SetShortName(base::UTF8ToUTF16(label));
    data.SetKeyword(base::UTF8ToUTF16(at.host()));
    data.SetURL(address);
    t = service->Add(std::make_unique<TemplateURL>(data));
  }
  if (!t) {
    std::move(callback).Run("Loafer couldn't add it. Its shortcut may already be taken.");
    return;
  }
  MakeDefault(*service, t);
  std::move(callback).Run(std::string());
}

void LoaferCommandBarPageHandler::QuickStartSetSuggest(bool on) {
  profile()->GetPrefs()->SetBoolean(prefs::kSearchSuggestEnabled, on);
}

void LoaferCommandBarPageHandler::QuickStartSetArchive(int32_t hours) {
  if (loafer::SpacesService* spaces =
          loafer::SpacesServiceFactory::GetForProfile(profile())) {
    spaces->SetArchiveHours(hours);
  }
}

void LoaferCommandBarPageHandler::QuickStartSetSpace(const std::string& name,
                                                     const std::string& color,
                                                     const std::string& icon) {
  loafer::SpacesService* spaces =
      loafer::SpacesServiceFactory::GetForProfile(profile());
  if (!spaces) {
    return;
  }
  const int32_t id = spaces->GetActiveSpace(browser_->GetSessionID().id());
  const std::string trimmed(base::TrimWhitespaceASCII(name, base::TRIM_ALL));
  if (!trimmed.empty()) {
    spaces->RenameSpace(id, trimmed);
  }
  spaces->SetSpaceEmoji(id, icon);
  // A solid colour: the guide offers the palette, no gradients. One the space
  // has already is left as it is, its gradient too.
  const loafer::Space* space = spaces->GetSpace(id);
  if (space && space->color != color) {
    spaces->SetSpaceColor(id, color, std::string());
  }
}

void LoaferCommandBarPageHandler::LookChanged() {
  page_->OnLook(CurrentLook());
}

void LoaferCommandBarPageHandler::QuickStartOpenSettings(
    const std::string& group) {
  LoaferSettingsWindow::Show(browser_, group);
}

void LoaferCommandBarPageHandler::QuickStartHighlight(const std::string& part) {
  BrowserView* view =
      browser_ ? BrowserView::GetBrowserViewForBrowser(browser_) : nullptr;
  if (LoaferSidebarWebView* sidebar =
          view ? LoaferSidebarWebView::FindIn(view) : nullptr) {
    sidebar->Highlight(part);
  }
}

LoaferMovingIn* LoaferCommandBarPageHandler::MovingIn() {
  if (!moving_in_) {
    moving_in_ = std::make_unique<LoaferMovingIn>(
        browser_, ui_->web_ui()->GetWebContents(),
        base::BindRepeating(
            [](LoaferCommandBarPageHandler* handler,
               loafer_commandbar::mojom::QuickStartImportStatePtr state) {
              handler->page_->OnImport(std::move(state));
            },
            // The handler owns it, and it calls back only while it lives.
            base::Unretained(this)));
  }
  return moving_in_.get();
}

void LoaferCommandBarPageHandler::QuickStartDefaultBrowser(
    QuickStartDefaultBrowserCallback callback) {
  MovingIn()->DefaultBrowser(std::move(callback));
}

void LoaferCommandBarPageHandler::QuickStartMakeDefault(
    QuickStartMakeDefaultCallback callback) {
  MovingIn()->MakeDefault(std::move(callback));
}

void LoaferCommandBarPageHandler::QuickStartSources(
    QuickStartSourcesCallback callback) {
  MovingIn()->Sources(std::move(callback));
}

void LoaferCommandBarPageHandler::QuickStartImport(
    int32_t index,
    const std::vector<std::string>& items) {
  MovingIn()->Import(index, items);
}

void LoaferCommandBarPageHandler::QuickStartImportFile(const std::string& kind,
                                                       int32_t source) {
  MovingIn()->ImportFile(kind, source);
}

void LoaferCommandBarPageHandler::QuickStartDone(bool start_browsing) {
  profile()->GetPrefs()->SetInteger(
      loafer::shell::kQuickStartStatePref,
      static_cast<int>(loafer::shell::QuickStartState::kSeen));
  QuickStartHighlight(std::string());
  quick_start_ = false;
  if (start_browsing) {
    // The card is the bar now (commandbar.ts): it closes with the focus
    // again, as the bar does.
    LoaferCommandBarHost::SetCloseOnDeactivate(browser_, true);
  } else {
    Dismiss();  // faded out, as the bar on Escape (LOAF-339)
  }
}

namespace {

std::vector<loafer_commandbar::mojom::WhatsNewNotePtr> WhatsNewNotes(
    const std::vector<loafer::whats_new::Note>& from) {
  std::vector<loafer_commandbar::mojom::WhatsNewNotePtr> notes;
  for (const loafer::whats_new::Note& note : from) {
    auto n = loafer_commandbar::mojom::WhatsNewNote::New();
    switch (note.kind) {
      case loafer::whats_new::Kind::kNew:
        n->kind = "new";
        break;
      case loafer::whats_new::Kind::kBetter:
        n->kind = "better";
        break;
      case loafer::whats_new::Kind::kFixed:
        n->kind = "fixed";
        break;
    }
    n->title = note.title;
    n->text = note.text;
    n->icon = note.icon;
    n->release = note.release;
    n->setting = note.setting;
    n->setting_text = note.setting_text;
    n->button = note.button;
    n->route = note.route;
    notes.push_back(std::move(n));
  }
  return notes;
}

}  // namespace

void LoaferCommandBarPageHandler::WhatsNew(WhatsNewCallback callback) {
  // This run's update when the sidebar's card opened it -- and only if the
  // run has one -- else everything since the last update (LOAF-558), with
  // every Release's notes for "Earlier Releases".
  const bool update_run = whats_new_update_ && loafer::whats_new::HasUpdate();
  const loafer::whats_new::Update update =
      update_run ? loafer::whats_new::TakeUpdate(/*new_profile=*/false)
                 : loafer::whats_new::CurrentNotes();
  std::move(callback).Run(
      update.version, update.from, update.chromium_line,
      WhatsNewNotes(update.notes),
      WhatsNewNotes(update_run ? std::vector<loafer::whats_new::Note>()
                               : loafer::whats_new::AllNotes()));
}

void LoaferCommandBarPageHandler::WhatsNewSettings(
    const std::vector<std::string>& keys,
    WhatsNewSettingsCallback callback) {
  // Asked of Settings' own page, loaded hidden, as @settings is (LOAF-315):
  // each setting's name, whether it's there and whether it's locked are its.
  LoaferSettingsIndex* index = LoaferSettingsIndex::Get(profile());
  if (!index) {
    std::move(callback).Run({});
    return;
  }
  index->GetIndex(base::BindOnce(
      [](const std::vector<std::string>& keys,
         WhatsNewSettingsCallback callback,
         std::vector<loafer_settings::mojom::SettingGroupPtr> groups,
         std::vector<loafer_settings::mojom::SettingRowPtr> rows) {
        std::vector<loafer_commandbar::mojom::WhatsNewSettingPtr> out;
        for (const auto& row : rows) {
          if (!std::ranges::contains(keys, row->key) ||
              (!row->flip && row->options.empty())) {
            continue;
          }
          auto setting = loafer_commandbar::mojom::WhatsNewSetting::New();
          setting->key = row->key;
          setting->label = row->label;
          setting->options = row->options;
          setting->value = row->flip ? (row->on ? 1 : 0) : row->option;
          out.push_back(std::move(setting));
        }
        std::move(callback).Run(std::move(out));
      },
      keys, std::move(callback)));
}

void LoaferCommandBarPageHandler::WhatsNewSet(const std::string& key,
                                              int32_t value,
                                              WhatsNewSetCallback callback) {
  LoaferSettingsIndex* index = LoaferSettingsIndex::Get(profile());
  if (!index || !loafer::whats_new::NamesSetting(key)) {
    std::move(callback).Run(false, 0);
    return;
  }
  index->Set(key, value, std::move(callback));
}

void LoaferCommandBarPageHandler::WhatsNewDone() {
  whats_new_ = false;
  Dismiss();  // faded out, as the bar on Escape (LOAF-339)
}

void LoaferCommandBarPageHandler::SiteSearches(
    SiteSearchesCallback callback) {
  // The ready-made ones, if this profile hasn't had them yet.
  loafer::SeedSiteSearches(profile());
  std::vector<loafer_commandbar::mojom::SiteSearchPtr> out;
  TemplateURLService* service =
      TemplateURLServiceFactory::GetForProfile(profile());
  if (service && service->loaded()) {
    for (const TemplateURL* t : service->GetTemplateURLs()) {
      // A search engine or site search usable by its keyword: not an
      // extension's, not a starter-pack shortcut, not switched off, and one
      // that searches a web page ("No Search" doesn't).
      const std::string url = t->url();
      if (t->type() != TemplateURL::NORMAL ||
          t->starter_pack_id() !=
              template_url_starter_pack_data::StarterPackId::kNone ||
          t->is_active() == TemplateURLData::ActiveStatus::kFalse ||
          t->keyword().empty() ||
          !base::StartsWith(url, "http", base::CompareCase::SENSITIVE)) {
        continue;
      }
      std::string home = url;
      base::ReplaceSubstringsAfterOffset(&home, 0, "{searchTerms}", "");
      auto site = loafer_commandbar::mojom::SiteSearch::New();
      site->name = base::UTF16ToUTF8(t->short_name());
      site->keyword = base::UTF16ToUTF8(t->keyword());
      site->site = GURL(home).GetWithEmptyPath();
      site->auto_added = t->safe_for_autoreplace();
      out.push_back(std::move(site));
    }
  }
  std::move(callback).Run(std::move(out));
}

void LoaferCommandBarPageHandler::QueryKeyword(const std::string& keyword,
                                               const std::string& text,
                                               int32_t cursor_position) {
  keyword_ = base::UTF8ToUTF16(keyword);
  // As the omnibox's keyword mode asks it: "<keyword> <text>", the keyword
  // preferred -- the site's own match, and its suggestions if they are on.
  const std::u16string full = keyword_ + u" " + base::UTF8ToUTF16(text);
  AutocompleteInput input(full, keyword_.size() + 1 + cursor_position,
                          metrics::OmniboxEventProto::OTHER,
                          ChromeAutocompleteSchemeClassifier(profile()));
  input.set_in_keyword_mode(true);
  input.set_allow_exact_keyword_match(true);
  controller_->Start(input);
}

void LoaferCommandBarPageHandler::OpenKeyword(const std::string& keyword,
                                              const std::string& text,
                                              bool new_tab) {
  TemplateURLService* service =
      TemplateURLServiceFactory::GetForProfile(profile());
  const TemplateURL* t =
      service ? service->GetTemplateURLForKeyword(base::UTF8ToUTF16(keyword))
              : nullptr;
  if (!t) {
    return;
  }
  const GURL url(t->url_ref().ReplaceSearchTerms(
      TemplateURLRef::SearchTermsArgs(base::UTF8ToUTF16(text)),
      service->search_terms_data()));
  Navigate(url, new_tab, ui::PAGE_TRANSITION_KEYWORD);
}

void LoaferCommandBarPageHandler::QueryScope(const std::string& scope,
                                             const std::string& text,
                                             QueryScopeCallback callback) {
  const std::u16string query = base::i18n::ToLower(base::UTF8ToUTF16(text));
  auto matches = [&query](const std::u16string& a, const std::string& b) {
    return query.empty() ||
           base::i18n::ToLower(a).find(query) != std::u16string::npos ||
           base::i18n::ToLower(base::UTF8ToUTF16(b)).find(query) !=
               std::u16string::npos;
  };
  std::vector<loafer_commandbar::mojom::ScopeItemPtr> out;
  if (scope == "tabs") {
    // Every normal window's tabs, the one on screen first.
    ForEachCurrentBrowserWindowInterfaceOrderedByActivation(
        [&](BrowserWindowInterface* window) {
          if (!ListsTabsOf(window)) {
            return true;
          }
          TabStripModel* model = window->GetTabStripModel();
          for (int i = 0; model && i < model->count(); ++i) {
            tabs::TabInterface* tab = model->GetTabAtIndex(i);
            content::WebContents* contents = tab->GetContents();
            if (!contents || loafer::shell::IsPlaceholderTab(contents)) {
              continue;
            }
            const GURL& url = contents->GetLastCommittedURL();
            if (!matches(contents->GetTitle(), url.spec())) {
              continue;
            }
            auto item = loafer_commandbar::mojom::ScopeItem::New();
            item->id = base::NumberToString(tab->GetHandle().raw_value());
            item->title = base::UTF16ToUTF8(contents->GetTitle());
            item->subtitle = url_formatter::BrandInternalUrl(url).spec();
            item->url = url;
            item->current = window == browser_ && i == model->active_index();
            out.push_back(std::move(item));
          }
          return true;
        });
    // Then the paired devices' (LOAF-430), each under its name, opened here
    // as a copy.
    if (loafer::sync::SyncService* sync =
            loafer::sync::SyncService::Get(profile())) {
      for (const auto& device : sync->remote_tabs()) {
        for (const auto& tab : device.tabs) {
          const GURL url(tab.url);
          if (!url.is_valid() ||
              !matches(base::UTF8ToUTF16(tab.title), tab.url)) {
            continue;
          }
          auto item = loafer_commandbar::mojom::ScopeItem::New();
          item->id = "remote:" + tab.url;
          item->title = tab.title.empty() ? tab.url : tab.title;
          item->subtitle =
              tab.space.empty() ? std::string(url.host())
                                : base::StrCat({url.host(), " · ", tab.space});
          item->url = url;
          item->device = device.device;
          out.push_back(std::move(item));
        }
      }
    }
    std::move(callback).Run(std::move(out));
    return;
  }
  if (scope == "spaces") {
    loafer::SpacesService* spaces =
        loafer::SpacesServiceFactory::GetForProfile(profile());
    if (spaces) {
      const int32_t window_id = browser_->GetSessionID().id();
      const int32_t active = spaces->GetActiveSpace(window_id);
      for (const loafer::Space* s : spaces->SpacesFor(window_id)) {
        if (!matches(base::UTF8ToUTF16(s->name), std::string())) {
          continue;
        }
        auto item = loafer_commandbar::mojom::ScopeItem::New();
        item->id = base::NumberToString(s->id);
        item->title = s->name;
        item->glyph = s->emoji;
        item->current = s->id == active;
        out.push_back(std::move(item));
      }
    }
    std::move(callback).Run(std::move(out));
    return;
  }
  if (scope == "settings") {
    LoaferSettingsIndex* index = LoaferSettingsIndex::Get(profile());
    if (!index) {
      std::move(callback).Run(std::move(out));
      return;
    }
    // Seven, and "All settings" below them (commandbar.ts).
    index->GetIndex(base::BindOnce(
        [](const std::string& text, QueryScopeCallback callback,
           std::vector<loafer_settings::mojom::SettingGroupPtr> groups,
           std::vector<loafer_settings::mojom::SettingRowPtr> rows) {
          std::move(callback).Run(
              SettingsItems(text, std::move(groups), std::move(rows), 7));
        },
        text, std::move(callback)));
    return;
  }
  if (scope == "history") {
    // A private window keeps no history, and lists none (LOAF-312, as the
    // history sheet did, LOAF-283): Chromium's factory would hand its
    // profile the normal one's.
    history::HistoryService* history =
        profile()->IsOffTheRecord()
            ? nullptr
            : HistoryServiceFactory::GetForProfile(
                  profile(), ServiceAccessType::EXPLICIT_ACCESS);
    if (!history) {
      std::move(callback).Run(std::move(out));
      return;
    }
    history_tracker_.TryCancelAll();
    history::QueryOptions options;
    options.max_count = 12;
    history->QueryHistory(
        base::UTF8ToUTF16(text), options,
        base::BindOnce(
            [](QueryScopeCallback callback, history::QueryResults results) {
              std::vector<loafer_commandbar::mojom::ScopeItemPtr> items;
              for (const history::URLResult& r : results) {
                auto item = loafer_commandbar::mojom::ScopeItem::New();
                item->id = r.url().spec();
                item->title = base::UTF16ToUTF8(
                    r.title().empty() ? base::UTF8ToUTF16(r.url().spec())
                                      : r.title());
                item->subtitle =
                    url_formatter::BrandInternalUrl(r.url()).spec();
                item->url = r.url();
                items.push_back(std::move(item));
              }
              std::move(callback).Run(std::move(items));
            },
            std::move(callback)),
        &history_tracker_);
    return;
  }
  std::move(callback).Run(std::move(out));
}

void LoaferCommandBarPageHandler::OpenHistoryPage(const std::string& text) {
  GURL url(kLoaferHistoryURL);
  if (!text.empty()) {
    GURL::Replacements query;
    const std::string q =
        "q=" + base::EscapeQueryParamValue(text, /*use_plus=*/false);
    query.SetQueryStr(q);
    url = url.ReplaceComponents(query);
  }
  // The tab that already has it, searching |text| now, or a new one.
  NavigateParams params(browser_, url, ui::PAGE_TRANSITION_AUTO_BOOKMARK);
  params.disposition = WindowOpenDisposition::kSingletonTab;
  params.path_behavior = NavigateParams::IGNORE_AND_NAVIGATE;
  ::Navigate(&params);
  Close();
}

void LoaferCommandBarPageHandler::RunCommand(const std::string& name) {
  // On the page the bar was opened over, which it leaves as it was. The
  // bar goes first: a screenshot is of the page alone (LOAF-395).
  BrowserWindowInterface* window = browser_;
  Close();
  if (name == "pip") {
    loafer::TogglePictureInPicture(window);
  } else if (name == "reader") {
    loafer::reader::Toggle(window);
  } else if (name == "newLinkWindow") {
    // An empty small window (LOAF-504), as its key opens one.
    if (window) {
      loafer::shell::OpenEmptyLinkWindow(window->GetProfile());
    }
  } else if (name == "checkUpdates") {
    // Settings > About shows how it goes (LOAF-498).
    loafer::update::UpdateService::Get().CheckNow();
  } else if (name == "restartUpdate") {
    loafer::update::UpdateService::Get().Restart();
  } else if (name == "reportProblem") {
    loafer::report::OpenProblemForm(window);
  } else if (name == "screenshot" || name == "screenshotFull") {
    loafer::TakeScreenshot(window, name == "screenshotFull");
  } else if (name == "unloadOthers" || name == "unloadSpace") {
    // As their keys do (LOAF-401). The bar may be gone: |window| only.
    if (loafer::SpacesService* service =
            window ? loafer::SpacesServiceFactory::GetForProfile(
                         window->GetProfile())
                   : nullptr) {
      service->RunKeyCommand(window, name == "unloadOthers"
                                         ? IDC_LOAFER_UNLOAD_OTHER_TABS
                                         : IDC_LOAFER_UNLOAD_SPACE);
    }
  }
}

void LoaferCommandBarPageHandler::UnloadableCounts(
    UnloadableCountsCallback callback) {
  loafer::SpacesService* service =
      loafer::SpacesServiceFactory::GetForProfile(profile());
  TabStripModel* model = browser_ ? browser_->GetTabStripModel() : nullptr;
  if (!service || !model) {
    std::move(callback).Run(0, 0);
    return;
  }
  auto count = [](const std::vector<content::WebContents*>& tabs) {
    return static_cast<int32_t>(
        std::ranges::count_if(tabs, &loafer::SpacesService::CanUnload));
  };
  std::move(callback).Run(
      count(service->TabsExcept(browser_, model->GetActiveWebContents())),
      count(service->SpaceTabs(
          browser_, service->GetActiveSpace(browser_->GetSessionID().id()))));
}

void LoaferCommandBarPageHandler::UpdateCommands(
    UpdateCommandsCallback callback) {
  const loafer::update::UpdateService& update =
      loafer::update::UpdateService::Get();
  const bool ready = update.state() == loafer::update::State::kReady;
  std::move(callback).Run(
      update.Available() && update.mode() != loafer::update::kOff && !ready,
      ready, update.version());
}

void LoaferCommandBarPageHandler::PrepareSettings() {
  if (LoaferSettingsIndex* index = LoaferSettingsIndex::Get(profile())) {
    index->Prepare();
  }
}

void LoaferCommandBarPageHandler::FlipSetting(const std::string& id,
                                              FlipSettingCallback callback) {
  LoaferSettingsIndex* index = LoaferSettingsIndex::Get(profile());
  if (!index || !base::StartsWith(id, "row:")) {
    std::move(callback).Run(false, false);
    return;
  }
  index->Flip(id.substr(4), std::move(callback));
}

void LoaferCommandBarPageHandler::OpenScopeItem(const std::string& scope,
                                                const std::string& id,
                                                bool new_tab) {
  // @settings (LOAF-315): the Settings window, on a group ("group:privacy"),
  // a row, ringed ("row:<key>"), or searching ("search:<text>").
  if (scope == "settings") {
    std::string route;
    if (base::StartsWith(id, "group:")) {
      route = id.substr(6);
    } else if (base::StartsWith(id, "row:")) {
      route = "row/" + id.substr(4);
    } else if (base::StartsWith(id, "search:")) {
      route = "search/" + id.substr(7);
    }
    LoaferSettingsWindow::Show(browser_, route);
    Close();
    return;
  }
  if (scope == "history") {
    Navigate(GURL(id), new_tab, ui::PAGE_TRANSITION_TYPED);
    return;
  }
  // Another device's tab: a copy of it here, in a new tab.
  if (scope == "tabs" && base::StartsWith(id, "remote:")) {
    const GURL url(id.substr(7));
    if (url.is_valid() && url.SchemeIsHTTPOrHTTPS()) {
      Navigate(url, /*new_tab=*/true, ui::PAGE_TRANSITION_LINK);
    }
    return;
  }
  int64_t value = 0;
  if (!base::StringToInt64(id, &value)) {
    return;
  }
  if (scope == "spaces") {
    if (loafer::SpacesService* spaces =
            loafer::SpacesServiceFactory::GetForProfile(profile())) {
      spaces->SetActiveSpace(browser_, static_cast<int32_t>(value));
    }
    Close();
    return;
  }
  if (scope == "tabs") {
    tabs::TabInterface* tab =
        tabs::TabHandle(static_cast<int32_t>(value)).Get();
    BrowserWindowInterface* window =
        tab ? tab->GetBrowserWindowInterface() : nullptr;
    if (window && ListsTabsOf(window)) {
      ShowTab(window, tab->GetContents());
    }
    Close();
  }
}

void LoaferCommandBarPageHandler::Show() {
  if (auto embedder = ui_->embedder()) {
    embedder->ShowUI();
  }
}

void LoaferCommandBarPageHandler::Close() {
  // At once, through the host (LOAF-339): the bubble's own CloseUI() is
  // Escape's path, which fades out.
  if (LoaferCommandBarHost::CloseFor(browser_)) {
    return;
  }
  if (auto embedder = ui_->embedder()) {
    embedder->CloseUI();
  }
}

void LoaferCommandBarPageHandler::Dismiss() {
  // Faded out by the window's host, which showed the bubble (LOAF-339).
  if (!LoaferCommandBarHost::FadeOutFor(browser_)) {
    Close();
  }
}
