#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_COMMANDBAR_LOAFER_COMMANDBAR_PAGE_HANDLER_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_COMMANDBAR_LOAFER_COMMANDBAR_PAGE_HANDLER_H_

#include <memory>
#include <string>
#include <vector>

#include "base/callback_list.h"
#include "base/containers/flat_map.h"

#include "base/memory/raw_ptr.h"
#include "base/task/cancelable_task_tracker.h"
#include "chrome/browser/ui/webui/loafer_commandbar/loafer_commandbar.mojom.h"
#include "components/omnibox/browser/autocomplete_controller.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"

class BrowserWindowInterface;
class LoaferCommandBarUI;
class LoaferMovingIn;
class Profile;

namespace content {
class WebContents;
}

// Browser side of the command bar. Owns an AutocompleteController built from
// the same providers the omnibox uses (the chrome://omnibox debug page
// pattern), so ranking, history, bookmarks and search suggestions are the
// real thing, not a reimplementation.
class LoaferCommandBarPageHandler
    : public loafer_commandbar::mojom::PageHandler,
      public AutocompleteController::Observer {
 public:
  LoaferCommandBarPageHandler(
      mojo::PendingReceiver<loafer_commandbar::mojom::PageHandler> receiver,
      mojo::PendingRemote<loafer_commandbar::mojom::Page> page,
      BrowserWindowInterface* browser,
      LoaferCommandBarUI* ui);
  LoaferCommandBarPageHandler(const LoaferCommandBarPageHandler&) = delete;
  LoaferCommandBarPageHandler& operator=(const LoaferCommandBarPageHandler&) =
      delete;
  ~LoaferCommandBarPageHandler() override;

  // loafer_commandbar::mojom::PageHandler:
  void Query(const std::string& text, int32_t cursor_position) override;
  void OpenMatch(int32_t index, bool new_tab) override;
  void OpenText(const std::string& text, bool new_tab) override;
  void Opening(OpeningCallback callback) override;
  void Show() override;
  void Close() override;
  void Dismiss() override;
  void SiteSearches(SiteSearchesCallback callback) override;
  void QueryKeyword(const std::string& keyword,
                    const std::string& text,
                    int32_t cursor_position) override;
  void OpenKeyword(const std::string& keyword,
                   const std::string& text,
                   bool new_tab) override;
  void QueryScope(const std::string& scope,
                  const std::string& text,
                  QueryScopeCallback callback) override;
  void OpenScopeItem(const std::string& scope,
                     const std::string& id,
                     bool new_tab) override;
  void OpenHistoryPage(const std::string& text) override;
  void RunCommand(const std::string& name) override;
  void UnloadableCounts(UnloadableCountsCallback callback) override;
  void UpdateCommands(UpdateCommandsCallback callback) override;
  void PrepareSettings() override;
  void FlipSetting(const std::string& id, FlipSettingCallback callback) override;
  void QuickStartKeys(const std::vector<std::string>& names,
                      QuickStartKeysCallback callback) override;
  void QuickStartSpace(QuickStartSpaceCallback callback) override;
  void QuickStartSetSpace(const std::string& name,
                          const std::string& color,
                          const std::string& icon) override;
  void QuickStartSetTheme(const std::string& theme) override;
  void QuickStartSetLook(const std::string& look) override;
  void QuickStartSetArchive(int32_t hours) override;
  void QuickStartSearch(QuickStartSearchCallback callback) override;
  void QuickStartSetSearch(const std::string& key) override;
  void QuickStartSetCustomSearch(const std::string& name,
                                 const std::string& url,
                                 QuickStartSetCustomSearchCallback callback) override;
  void QuickStartSetSuggest(bool on) override;
  void QuickStartOpenSettings(const std::string& group) override;
  void QuickStartHighlight(const std::string& part) override;
  void QuickStartDefaultBrowser(
      QuickStartDefaultBrowserCallback callback) override;
  void QuickStartMakeDefault(QuickStartMakeDefaultCallback callback) override;
  void QuickStartSources(QuickStartSourcesCallback callback) override;
  void QuickStartImport(int32_t index,
                        const std::vector<std::string>& items) override;
  void QuickStartImportFile(const std::string& kind, int32_t source) override;
  void QuickStartDone(bool start_browsing) override;
  void WhatsNew(WhatsNewCallback callback) override;
  void WhatsNewSettings(const std::vector<std::string>& keys,
                        WhatsNewSettingsCallback callback) override;
  void WhatsNewSet(const std::string& key,
                   int32_t value,
                   WhatsNewSetCallback callback) override;
  void WhatsNewDone() override;

  // The window's colours changed: the page takes them (LOAF-181).
  void LookChanged();

  // AutocompleteController::Observer:
  void OnResultChanged(AutocompleteController* controller,
                       bool default_match_changed) override;

 private:
  Profile* profile();
  std::string CurrentUrl();
  void Navigate(const GURL& url, bool new_tab, ui::PageTransition transition);
  // Index of a tab in this window already on |url| (all but its #fragment),
  // or -1.
  int FindOpenTab(const GURL& url);
  // |url| already open in this window: goes to that tab (or, opened for a
  // split, joins it to the page on screen) and closes the bar. False when
  // it isn't open, or can't be split with.
  bool GoToOpenTab(const GURL& url);
  // Whether @tabs lists |window|'s tabs, the only ones the bar goes to: a
  // normal window of this one's profile, so never private ones and others
  // together.
  bool ListsTabsOf(BrowserWindowInterface* window);
  // Shows |contents|, a tab of |window|: its space on screen first when it
  // is in another one (LOAF-208, LOAF-514), then the tab, then the window.
  void ShowTab(BrowserWindowInterface* window, content::WebContents* contents);
  // The sidebar's colours, with where the bubble hangs (LOAF-216).
  base::flat_map<std::string, std::string> CurrentLook();
  // The quick start's "Moving in" (LOAF-527), made when first asked.
  LoaferMovingIn* MovingIn();

  mojo::Receiver<loafer_commandbar::mojom::PageHandler> receiver_;
  mojo::Remote<loafer_commandbar::mojom::Page> page_;
  // The person's own themes, for the page (LOAF-592).
  base::CallbackListSubscription own_themes_;
  raw_ptr<BrowserWindowInterface> browser_;
  raw_ptr<LoaferCommandBarUI> ui_;
  std::unique_ptr<AutocompleteController> controller_;
  // Whether this opening of the bar is for a new tab (Ctrl+T), taken from
  // BrowserView once per opening, in Opening(), and used when something is
  // chosen.
  bool for_new_tab_ = false;
  // Whether it is for a split (Alt+Shift+N, LOAF-112): what is chosen opens
  // beside the page on screen, the two as one split. Taken the same way.
  bool for_split_ = false;
  // This opening is the quick start's card (LOAF-181).
  bool quick_start_ = false;
  // This opening is What's new (LOAF-279), and whether it's this run's
  // update rather than this minor version's notes.
  bool whats_new_ = false;
  bool whats_new_update_ = false;
  // The site being searched (LOAF-16): results are that site's only.
  std::u16string keyword_;
  // A history query for @history, cancelled by the next.
  base::CancelableTaskTracker history_tracker_;
  std::unique_ptr<LoaferMovingIn> moving_in_;
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_COMMANDBAR_LOAFER_COMMANDBAR_PAGE_HANDLER_H_
