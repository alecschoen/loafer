#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_SITECONTROLS_LOAFER_SITECONTROLS_PAGE_HANDLER_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_SITECONTROLS_LOAFER_SITECONTROLS_PAGE_HANDLER_H_

#include <memory>
#include <string>

#include "base/callback_list.h"
#include "base/containers/flat_map.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "components/prefs/pref_change_registrar.h"
#include "chrome/browser/ui/webui/loafer_sitecontrols/loafer_sitecontrols.mojom.h"
#include "components/page_info/page_info.h"
#include "components/page_info/page_info_ui.h"
#include "content/public/browser/web_contents_observer.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "net/cert/x509_certificate.h"
#include "url/gurl.h"

class BrowserWindowInterface;
class ChromePageInfoUiDelegate;
class HostContentSettingsMap;
class LoaferSiteControlsUI;

namespace content {
class WebContents;
}

// Browser side of the site-controls panel (LOAF-13). It drives Chromium's own
// page info presenter for the active tab and is its PageInfoUI, so the
// security state, which permissions to show, their names and states, and what
// a change does are all Chromium's; this only draws them our way.
//
// The panel's page is cached and outlives its opens, and so does this: it
// watches the tab it describes and lets go of it, the presenter and its
// delegates, as that tab goes (LOAF-523).
class LoaferSiteControlsPageHandler
    : public loafer_sitecontrols::mojom::PageHandler,
      public PageInfoUI,
      public content::WebContentsObserver {
 public:
  LoaferSiteControlsPageHandler(
      mojo::PendingReceiver<loafer_sitecontrols::mojom::PageHandler> receiver,
      mojo::PendingRemote<loafer_sitecontrols::mojom::Page> page,
      BrowserWindowInterface* browser,
      LoaferSiteControlsUI* ui);
  LoaferSiteControlsPageHandler(const LoaferSiteControlsPageHandler&) = delete;
  LoaferSiteControlsPageHandler& operator=(
      const LoaferSiteControlsPageHandler&) = delete;
  ~LoaferSiteControlsPageHandler() override;

  // The panel is opening: take |look| and read the active tab afresh.
  void Open(const base::flat_map<std::string, std::string>& look);

  // loafer_sitecontrols::mojom::PageHandler:
  void SetPermission(int32_t type, const std::string& value) override;
  void ResetPermissions() override;
  void ClearSiteData() override;
  void SetKept(bool kept) override;
  void SetThirdPartyCookiesAllowed(bool allowed) override;
  void SetAdblockLevel(const std::string& level) override;
  void SetLeaveOwnBoxes(bool leave) override;
  void SetRecogniseHere(bool on) override;
  void OpenAdblockSettings() override;
  void OpenCertificate() override;
  void OpenSiteSettings() override;
  void Reload() override;
  void UseNormalDns(const std::string& name) override;
  void RunExtension(const std::string& id) override;
  void SetExtensionPinned(const std::string& id, bool pinned) override;
  void ManageExtensions() override;
  void SetExtensionSiteAccess(const std::string& id,
                              const std::string& access) override;
  void AllowExtensionAccess(const std::string& id) override;
  void DismissExtensionRequest(const std::string& id) override;
  void ManageExtension(const std::string& id) override;
  void Show() override;
  void Close() override;

  // PageInfoUI:
  void SetCookieInfo(const CookiesInfo& cookie_info) override;
  void SetPermissionInfo(const PermissionInfoList& permission_info_list,
                         ChosenObjectInfoList chosen_object_info_list) override;
  void SetIdentityInfo(const IdentityInfo& identity_info) override;

  // content::WebContentsObserver: the tab described is going. Its
  // presenter's delegates point at it, and the cached panel would keep them
  // past it -- closing a popup whose site controls had been opened aborted
  // the Dev build (LOAF-523).
  void PrimaryPageChanged(content::Page& page) override;
  void WebContentsDestroyed() override;

 private:
  // What was read for a tab, cleared: the presenter, its delegates, and
  // what they reported.
  // Whether what the panel shows is still the tab on screen's.
  bool IsForTabOnScreen();
  void Forget();
  content::WebContents* ActiveTab();
  // A new presenter for the active tab; it reports through the PageInfoUI
  // calls above, and the panel is sent what it says.
  void Refresh();
  void Push();
  // The profile's content settings, for clear on quit (LOAF-69).
  HostContentSettingsMap* ContentSettingsMap();
  // Sites blocked from storing while on this page (LOAF-199).
  int BlockedSites();
  // The extensions, from the window's extensions bridge (LOAF-87).
  void PushExtensions();
  // The ad and tracker blocker on this page (LOAF-381); null where it
  // doesn't look.
  loafer_sitecontrols::mojom::AdblockPtr Adblock();
  // A request blocked on the page: pushed once a moment later, so a page
  // blocking dozens at load isn't sent dozens of times.
  void OnAdblockChanged();

  mojo::Receiver<loafer_sitecontrols::mojom::PageHandler> receiver_;
  mojo::Remote<loafer_sitecontrols::mojom::Page> page_;
  // The person's own themes, for the page (LOAF-592).
  base::CallbackListSubscription own_themes_;
  raw_ptr<BrowserWindowInterface> browser_;
  raw_ptr<LoaferSiteControlsUI> ui_;

  // The address the panel was opened for.
  GURL site_;
  base::WeakPtr<content::WebContents> contents_;
  std::unique_ptr<ChromePageInfoUiDelegate> ui_delegate_;
  std::unique_ptr<PageInfo> presenter_;
  // Set once the presenter has reported everything the first time; until
  // then its calls only collect.
  bool ready_ = false;

  PermissionInfoList permissions_;
  std::string summary_;
  bool secure_ = false;
  scoped_refptr<net::X509Certificate> certificate_;
  int cookie_sites_ = 0;
  // Third-party cookies here (LOAF-199), from page info's cookie controls.
  CookieControlsState third_party_state_ = CookieControlsState::kHidden;
  CookieControlsEnforcement third_party_enforcement_ =
      CookieControlsEnforcement::kNoEnforcement;
  // A permission changed on this tab since its last reload.
  bool needs_reload_ = false;

  base::CallbackListSubscription extensions_changed_;
  // The blocker's counts on the tab shown, and its prefs (LOAF-381).
  base::CallbackListSubscription adblock_changed_;
  PrefChangeRegistrar adblock_prefs_;
  bool adblock_push_pending_ = false;

  base::WeakPtrFactory<LoaferSiteControlsPageHandler> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_SITECONTROLS_LOAFER_SITECONTROLS_PAGE_HANDLER_H_
