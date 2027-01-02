#ifndef CHROME_BROWSER_UI_WEBUI_LOAFER_SETTINGS_LOAFER_SETTINGS_PAGE_HANDLER_H_
#define CHROME_BROWSER_UI_WEBUI_LOAFER_SETTINGS_LOAFER_SETTINGS_PAGE_HANDLER_H_

#include "base/callback_list.h"
#include <string>

#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/scoped_observation.h"
#include "base/values.h"
#include "components/prefs/pref_change_registrar.h"
#include "chrome/browser/ui/loafer/spaces/spaces_service.h"
#include "chrome/browser/ui/loafer/sync/sync_service.h"
#include "chrome/browser/ui/webui/loafer_settings/loafer_theme_files.h"
#include "chrome/browser/ui/webui/loafer_settings/loafer_settings.mojom.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/browser/extension_registry_observer.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "mojo/public/cpp/bindings/remote.h"
#include "ui/shell_dialogs/select_file_dialog.h"

namespace content {
class WebContents;
}

// The Settings page's Loafer side (LOAF-190): the window's buttons, the
// colours of the space it was opened from, and where Chromium's page opens.
class ProfileResetter;

class LoaferSettingsPageHandler : public loafer_settings::mojom::PageHandler,
                                  public loafer::SpacesService::Observer,
                                  public loafer::sync::SyncService::Observer,
                                  public ui::SelectFileDialog::Listener,
                                  public extensions::ExtensionRegistryObserver {
 public:
  LoaferSettingsPageHandler(
      mojo::PendingReceiver<loafer_settings::mojom::PageHandler> receiver,
      mojo::PendingRemote<loafer_settings::mojom::Page> page,
      content::WebContents* contents);
  LoaferSettingsPageHandler(const LoaferSettingsPageHandler&) = delete;
  LoaferSettingsPageHandler& operator=(const LoaferSettingsPageHandler&) =
      delete;
  ~LoaferSettingsPageHandler() override;

  // loafer_settings::mojom::PageHandler:
  void Close() override;
  void Minimize() override;
  void ToggleMaximize() override;
  void SetButtonsColor(const std::string& color) override;
  void ShowUI() override;
  void OpenCredits() override;
  void OpenWhatsNew() override;
  void OpenPage(const std::string& page) override;
  void OpenExtensionOptions(const std::string& extension_id) override;
  void GetVersion(GetVersionCallback callback) override;
  void GetLoaferPrefs(GetLoaferPrefsCallback callback) override;
  void SetLoaferBool(const std::string& name, bool value) override;
  void SetArchiveHours(int32_t hours) override;
  void SetSpaceUnloadMinutes(int32_t minutes) override;
  void SetContentMargin(int32_t margin) override;
  void SetUiFont(const std::string& id) override;
  void SetTheme(const std::string& theme) override;
  void CheckTheme(const std::string& json,
                  CheckThemeCallback callback) override;
  void SaveTheme(const std::string& id,
                 const std::string& json,
                 SaveThemeCallback callback) override;
  void GetThemeUse(const std::string& id,
                   GetThemeUseCallback callback) override;
  void DeleteTheme(const std::string& id) override;
  void ExportTheme(const std::string& json,
                   ExportThemeCallback callback) override;
  void ChooseThemeFile(ChooseThemeFileCallback callback) override;
  void AddTheme(const std::string& json, AddThemeCallback callback) override;
  void SetPageColorScheme(int32_t scheme) override;
  void ResetSettings(ResetSettingsCallback callback) override;
  void SetBreakoutLook(loafer_settings::mojom::LookPtr look) override;
  void AddKeepLoadedSite(const std::string& rule,
                         AddKeepLoadedSiteCallback callback) override;
  void RemoveKeepLoadedSite(const std::string& rule) override;
  void KeepSite(const std::string& host, KeepSiteCallback callback) override;
  void GetOpenSites(GetOpenSitesCallback callback) override;
  void GetExtensionNeverSites(GetExtensionNeverSitesCallback callback) override;
  void SetExtensionNeverSite(const std::string& extension_id,
                             const std::string& origin,
                             bool never) override;
  void ExportProfile(bool include_history,
                     const std::string& password,
                     ExportProfileCallback callback) override;
  void ChooseImport(ChooseImportCallback callback) override;
  void UnlockImport(const std::string& password,
                    UnlockImportCallback callback) override;
  void ApplyImport(bool replace,
                   const std::vector<std::string>& privacy,
                   ApplyImportCallback callback) override;
  void GetPendingExtensions(GetPendingExtensionsCallback callback) override;
  void InstallPendingExtension(const std::string& id) override;
  void DismissPendingExtension(const std::string& id) override;
  void GetSpaceProfiles(GetSpaceProfilesCallback callback) override;
  void CreateSpaceProfile(const std::string& name,
                          CreateSpaceProfileCallback callback) override;
  void RenameSpaceProfile(int32_t profile_id, const std::string& name) override;
  void SetSpaceProfileColor(int32_t profile_id,
                            const std::string& color) override;
  void ClearSpaceProfileData(int32_t profile_id) override;
  void DeleteSpaceProfile(int32_t profile_id) override;
  void SetSeparateFavorites(bool on, bool copy) override;
  void GetAdblockLists(GetAdblockListsCallback callback) override;
  void SetAdblockUpdateMode(int32_t mode) override;
  void CheckAdblockLists() override;
  void GetCancelledCerts(GetCancelledCertsCallback callback) override;
  void GetUpdateStatus(GetUpdateStatusCallback callback) override;
  void SetUpdateMode(int32_t mode) override;
  void CheckForUpdates() override;
  void RestartToUpdate() override;
  void RemoveTrackerSkip(const std::string& host) override;
  void AddDnsSkip(const std::string& name,
                  AddDnsSkipCallback callback) override;
  void RemoveDnsSkip(const std::string& name) override;
  void GetSyncState(GetSyncStateCallback callback) override;
  void SetSyncServer(const std::string& server,
                     const std::string& password,
                     SetSyncServerCallback callback) override;
  void SetSyncEnabled(bool on) override;
  void SetSyncPart(const std::string& part, bool on) override;
  void SetSyncDeviceName(const std::string& name) override;
  void SetSyncLan(bool on) override;
  void StartSyncPairing() override;
  void EnterSyncPairingCode(const std::string& code) override;
  void ConfirmSyncPairing(bool match) override;
  void CancelSyncPairing() override;
  void RemoveSyncDevice(const std::string& key) override;
  void SyncNow() override;
  void ChooseSyncSetup(const std::string& choice) override;
  void UndoSyncSetup() override;
  void GetSyncKept(GetSyncKeptCallback callback) override;
  void AnswerSyncKept(const std::string& pattern, bool keep) override;

  // loafer::sync::SyncService::Observer:
  void OnSyncStateChanged() override;

  // ui::SelectFileDialog::Listener:
  void FileSelected(const ui::SelectedFileInfo& file, int index) override;
  void FileSelectionCanceled() override;

  // loafer::SpacesService::Observer:
  void OnSpacesChanged() override;
  void OnActiveSpaceChanged(int32_t window_id, int32_t space_id) override;
  void OnFavoritesChanged(int32_t profile_id) override;

  // extensions::ExtensionRegistryObserver:
  void OnExtensionInstalled(content::BrowserContext* browser_context,
                            const extensions::Extension* extension,
                            bool is_update) override;

  // The page's own remote, for the hidden index page's questions (LOAF-315).
  loafer_settings::mojom::Page* page() { return page_.get(); }

 private:
  void PushLook();
  loafer_settings::mojom::LoaferPrefsPtr ReadPrefs();
  void PushPrefs();
  loafer_settings::mojom::AdblockListsPtr ReadAdblockLists();
  loafer_settings::mojom::CancelledCertsPtr ReadCancelledCerts();
  loafer_settings::mojom::UpdateStatusPtr ReadUpdateStatus();

  // Your data (LOAF-157): the dialog's answer, then the work off the UI
  // thread -- scrypt takes seconds -- and the page's reply.
  void AskForFile(ui::SelectFileDialog::Type type);
  void ExportTo(const base::FilePath& path);
  void WriteExport(const base::FilePath& path, base::DictValue data);
  void ExportWritten(const base::FilePath& path, bool ok);
  void ReadImport(const base::FilePath& path);
  void DecodeImport(const std::string& password,
                    base::OnceCallback<void(
                        loafer_settings::mojom::ImportPreviewPtr)> reply);
  loafer_settings::mojom::ImportPreviewPtr Preview(
      const std::string& status) const;
  // Takes the imported extensions installed since off the pending list --
  // writing the pref only when one is: every write tells the page, which
  // asks for the list again (LOAF-210).
  void PrunePendingExtensions();

  mojo::Receiver<loafer_settings::mojom::PageHandler> receiver_;
  mojo::Remote<loafer_settings::mojom::Page> page_;
  // The person's own themes, for the page (LOAF-592).
  base::CallbackListSubscription own_themes_;
  LoaferThemeFiles theme_files_;
  raw_ptr<content::WebContents> contents_;
  base::ScopedObservation<loafer::SpacesService, loafer::SpacesService::Observer>
      spaces_observation_{this};
  // Sync between your devices (LOAF-428).
  loafer_settings::mojom::SyncStatePtr SyncState() const;
  base::ScopedObservation<loafer::sync::SyncService,
                          loafer::sync::SyncService::Observer>
      sync_observation_{this};
  base::ScopedObservation<extensions::ExtensionRegistry,
                          extensions::ExtensionRegistryObserver>
      registry_observation_{this};
  PrefChangeRegistrar local_prefs_;
  base::CallbackListSubscription sidebar_hidden_subscription_;
  // The blocker's lists and their updates (LOAF-385).
  base::CallbackListSubscription adblock_lists_subscription_;
  base::CallbackListSubscription cancelled_certs_subscription_;
  base::CallbackListSubscription adblock_updater_subscription_;
  base::CallbackListSubscription update_subscription_;
  PrefChangeRegistrar profile_prefs_;
  // The last look sent, so a change elsewhere doesn't resend it.
  std::string last_look_;

  // Your data (LOAF-157). One dialog at a time: an export or an import.
  enum class FileAsk { kNone, kExport, kImport };
  scoped_refptr<ui::SelectFileDialog> file_dialog_;
  FileAsk file_ask_ = FileAsk::kNone;
  bool export_history_ = false;
  std::string export_password_;
  ExportProfileCallback export_callback_;
  ChooseImportCallback import_callback_;
  // The file being imported: its bytes until it's opened, then what's in it.
  std::string import_name_;
  std::string import_bytes_;
  base::DictValue import_data_;
  bool import_ready_ = false;
  // Chromium's part of a reset, while it runs (LOAF-269).
  std::unique_ptr<ProfileResetter> resetter_;
  base::WeakPtrFactory<LoaferSettingsPageHandler> weak_factory_{this};
};

#endif  // CHROME_BROWSER_UI_WEBUI_LOAFER_SETTINGS_LOAFER_SETTINGS_PAGE_HANDLER_H_
