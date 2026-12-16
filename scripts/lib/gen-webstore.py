#!/usr/bin/env python3
"""The Chrome Web Store, behind a choice (LOAF-91, step 1).

  gen-webstore.py <chromium work tree>

ungoogled-chromium cuts the store at build time: inox's
0005-disable-default-extensions.patch empties WebstoreInstaller's download
and install, and disable-webstore-urls.patch stops every extension update
check (ExtensionDownloader::DoStartAllPending) and the store's default update
URL. Its block-requests.patch also returns early from update_client's update
check, which the component updater shares: that one stays -- reopening it
would start component-update traffic in every mode.

These edits put the extension pieces back behind a per-profile mode
(extensions/browser/loafer_webstore_mode.h): off by default, and chosen on the
first "Add to Chrome" (a dialog in the store tab), automatic or on request.

  - WebstoreInstaller downloads and installs again, unless the mode is off.
    That download keeps its cookies: the download manager fetches as a
    navigation, which must carry credentials, and it comes straight from the
    store page, which already sends them.
  - ExtensionDownloader runs update checks again; the store's update URL is
    the default for store extensions, over https; Google never gets cookies.
  - ExtensionUpdater: store extensions update on the downloader's track, not
    update_client's (still blocked). One gate in CheckNow(), which every
    check passes: all of them when automatic, only the user's own
    (foreground) when on request, none when off. And no ping data
    (roll-call and active days).
  - webstorePrivate's begin-install asks first, through its delegate.
  - A .crx opened from a link (LOAF-93) installs after the usual prompt: one
    from the store asks first while the store is off; one from elsewhere
    says in the prompt that it isn't from the store.

Every edit is anchored on the post-ungoogled text; a missing anchor is an
error, not a silent skip.
"""
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit("error: anchor for %s found %d times in %s (want %d)"
                 % (what, src.count(old), path, count))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    return "%s: %s" % (path.split("/src/")[-1] if "/src/" in path else path, what)


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    root = sys.argv[1]
    mode_h = '#include "extensions/browser/loafer_webstore_mode.h"\n'

    # 1. The mode is a profile pref, registered with the extension prefs.
    prefs = root + "/extensions/browser/extension_prefs.cc"
    print("   " + edit(prefs,
                       '#include "extensions/browser/extension_prefs.h"\n',
                       '#include "extensions/browser/extension_prefs.h"\n' + mode_h,
                       "mode include"))
    print("   " + edit(prefs,
                       "  registry->RegisterDictionaryPref(pref_names::kExtensions);\n",
                       "  registry->RegisterDictionaryPref(pref_names::kExtensions);\n"
                       "  // Loafer (LOAF-91): how the Chrome Web Store may be used.\n"
                       "  registry->RegisterIntegerPref(loafer_webstore::kModePref, 0);\n"
                       "  registry->RegisterTimePref(loafer_webstore::kLastCheckPref, base::Time());\n",
                       "mode pref"))

    # 2. WebstoreInstaller: the download and the install, back.
    wi = root + "/extensions/browser/webstore_installer.cc"
    print("   " + edit(wi, '#include "url/gurl.h"\n',
                       '#include "url/gurl.h"\n' + mode_h, "installer include"))
    # ungoogled takes the download folder's name with the download; the
    # download below is back, so its folder is too (Chromium 156.0.8078.73).
    print("   " + edit(wi,
                       "constexpr base::TimeDelta kTimeRemainingThreshold = base::Seconds(1);\n"
                       "\n"
                       "base::FilePath* g_download_directory_for_tests = nullptr;\n",
                       "constexpr base::TimeDelta kTimeRemainingThreshold = base::Seconds(1);\n"
                       "\n"
                       "// Loafer (LOAF-91): back with the download that uses it. Folder for\n"
                       "// downloading crx files from the webstore, so they don't go via the\n"
                       "// usual downloads folder.\n"
                       "const base::FilePath::CharType kWebstoreDownloadFolder[] =\n"
                       "    FILE_PATH_LITERAL(\"Webstore Downloads\");\n"
                       "\n"
                       "base::FilePath* g_download_directory_for_tests = nullptr;\n",
                       "installer folder"))
    print("   " + edit(wi,
                       "void WebstoreInstaller::DownloadCrx(const ExtensionId& extension_id,\n"
                       "                                    InstallSource source) {\n"
                       "}\n",
                       "void WebstoreInstaller::DownloadCrx(const ExtensionId& extension_id,\n"
                       "                                    InstallSource source) {\n"
                       "  // Loafer (LOAF-91): ungoogled emptied this, so a store install waited\n"
                       "  // on a download that never began. Back, unless the store is off --\n"
                       "  // begin-install asks first, so that is only ever a stale caller.\n"
                       "  if (loafer_webstore::GetMode(browser_context_) ==\n"
                       "      loafer_webstore::Mode::kOff) {\n"
                       "    ReportFailure(\"The Chrome Web Store is off in Loafer's settings.\",\n"
                       "                  FAILURE_REASON_OTHER);\n"
                       "    return;\n"
                       "  }\n"
                       "  download_url_ = GetWebstoreInstallURL(extension_id, source);\n"
                       "  MaybeAppendAuthUserParameter(approval_->authuser, download_url_);\n"
                       "\n"
                       "  base::FilePath user_data_dir =\n"
                       "      ExtensionsBrowserClient::Get()->GetUserDataDir();\n"
                       "  base::FilePath download_path = user_data_dir.Append(kWebstoreDownloadFolder);\n"
                       "\n"
                       "  base::FilePath download_directory(g_download_directory_for_tests\n"
                       "                                        ? *g_download_directory_for_tests\n"
                       "                                        : download_path);\n"
                       "\n"
                       "  GetExtensionFileTaskRunner()->PostTaskAndReplyWithResult(\n"
                       "      FROM_HERE,\n"
                       "      base::BindOnce(&GetDownloadFilePath, download_directory, extension_id),\n"
                       "      base::BindOnce(&WebstoreInstaller::StartDownload, this, extension_id));\n"
                       "}\n",
                       "installer download"))
    print("   " + edit(wi,
                       "void WebstoreInstaller::StartCrxInstaller(const DownloadItem& download) {\n"
                       "  DCHECK_CURRENTLY_ON(BrowserThread::UI);\n"
                       "  DCHECK(!crx_installer_.get());\n"
                       "}\n",
                       "void WebstoreInstaller::StartCrxInstaller(const DownloadItem& download) {\n"
                       "  DCHECK_CURRENTLY_ON(BrowserThread::UI);\n"
                       "  DCHECK(!crx_installer_.get());\n"
                       "\n"
                       "  // Loafer (LOAF-91): back, as upstream has it.\n"
                       "  const InstallApproval* approval = GetAssociatedApproval(download);\n"
                       "  DCHECK(approval);\n"
                       "\n"
                       "  crx_installer_ =\n"
                       "      ExtensionsBrowserClient::Get()->CreateCrxInstallerFromDownloadItem(\n"
                       "          browser_context_, download);\n"
                       "\n"
                       "  crx_installer_->set_expected_id(approval->extension_id);\n"
                       "  crx_installer_->set_is_gallery_install(true);\n"
                       "  crx_installer_->set_allow_silent_install(true);\n"
                       "  crx_installer_->AddInstallerCallback(base::BindOnce(\n"
                       "      &WebstoreInstaller::OnInstallerDone, weak_ptr_factory_.GetWeakPtr()));\n"
                       "  if (approval->withhold_permissions) {\n"
                       "    crx_installer_->set_withhold_permissions();\n"
                       "  }\n"
                       "\n"
                       "  crx_installer_->InstallCrx(download.GetFullPath());\n"
                       "}\n",
                       "installer install"))

    # 3. ExtensionDownloader: update checks, the store's update URL, no
    #    cookies for Google.
    dl = root + "/extensions/browser/updater/extension_downloader.cc"
    print("   " + edit(dl,
                       "  for (ExtensionDownloaderTask& task : pending_tasks_)\n"
                       "    AddToFetches(fetches_preparing, std::move(task));\n"
                       "  pending_tasks_.clear();\n"
                       "\n"
                       "}\n",
                       "  for (ExtensionDownloaderTask& task : pending_tasks_)\n"
                       "    AddToFetches(fetches_preparing, std::move(task));\n"
                       "  pending_tasks_.clear();\n"
                       "\n"
                       "  // Loafer (LOAF-91): ungoogled dropped this, so no update check ever\n"
                       "  // ran. Whether one should is ExtensionUpdater's to decide (the store\n"
                       "  // mode); what it is asked to fetch is fetched.\n"
                       "  for (auto& fetch_list : fetches_preparing) {\n"
                       "    for (auto& fetch : fetch_list.second)\n"
                       "      StartUpdateCheck(std::move(fetch));\n"
                       "  }\n"
                       "}\n",
                       "downloader update checks"))
    print("   " + edit(dl,
                       "  if (update_url.is_empty()) {\n"
                       "    // Fill in default update URL.\n"
                       "    return std::nullopt;\n"
                       "  }\n",
                       "  if (update_url.is_empty()) {\n"
                       "    // Fill in default update URL. Loafer (LOAF-91): the store's, as\n"
                       "    // upstream; checks only run when the store mode allows.\n"
                       "    return extension_urls::GetWebstoreUpdateUrl();\n"
                       "  }\n",
                       "downloader default update url"))
    print("   " + edit(dl,
                       "    return std::nullopt;\n"
                       "  }\n"
                       "\n"
                       "\n"
                       "  return update_url;\n"
                       "}\n",
                       "    return std::nullopt;\n"
                       "  }\n"
                       "\n"
                       "  // Loafer (LOAF-91): store-hosted extensions over https, as upstream.\n"
                       "  if (extension_urls::IsWebstoreUpdateUrl(update_url) &&\n"
                       "      !update_url.SchemeIsCryptographic()) {\n"
                       "    return extension_urls::GetWebstoreUpdateUrl();\n"
                       "  }\n"
                       "\n"
                       "  return update_url;\n"
                       "}\n",
                       "downloader https for the store"))
    print("   " + edit(dl,
                       "  switch (fetch->credentials) {\n"
                       "    case ExtensionFetch::CREDENTIALS_NONE:\n"
                       "      fetch->credentials = ExtensionFetch::CREDENTIALS_COOKIES;\n"
                       "      return true;\n",
                       "  switch (fetch->credentials) {\n"
                       "    case ExtensionFetch::CREDENTIALS_NONE:\n"
                       "      // Loafer (LOAF-91): Google never gets cookies. A refusal from the\n"
                       "      // store is the end of that fetch, not a retry with them.\n"
                       "      if (extension_urls::IsWebstoreUpdateUrl(fetch->url) ||\n"
                       "          extension_urls::IsWebstoreDomain(fetch->url)) {\n"
                       "        return false;\n"
                       "      }\n"
                       "      fetch->credentials = ExtensionFetch::CREDENTIALS_COOKIES;\n"
                       "      return true;\n",
                       "downloader no cookies for Google"))

    # 4. ExtensionUpdater: which track, when, and no ping data.
    up = root + "/chrome/browser/extensions/updater/extension_updater.cc"
    print("   " + edit(up,
                       '#include "chrome/browser/extensions/updater/extension_updater.h"\n',
                       '#include "chrome/browser/extensions/updater/extension_updater.h"\n'
                       + mode_h, "updater include"))
    print("   " + edit(up,
                       "  CHECK(enabled_);\n"
                       "  CHECK(alive_);\n"
                       "  CHECK(pending_extension_manager_);\n"
                       "\n"
                       "  int request_id = next_request_id_++;\n",
                       "  CHECK(enabled_);\n"
                       "  CHECK(alive_);\n"
                       "  CHECK(pending_extension_manager_);\n"
                       "\n"
                       "  // Loafer (LOAF-91): every check comes through here -- the timer,\n"
                       "  // the one at startup, the external providers' once they are ready,\n"
                       "  // an extension's requestUpdateCheck, the Update button. Automatic:\n"
                       "  // all of them. On request: only one the user started, which Chrome\n"
                       "  // marks as a foreground fetch. Off: none at all.\n"
                       "  const loafer_webstore::Mode loafer_mode =\n"
                       "      loafer_webstore::GetMode(profile_);\n"
                       "  if (loafer_mode == loafer_webstore::Mode::kOff ||\n"
                       "      (loafer_mode == loafer_webstore::Mode::kOnRequest &&\n"
                       "       params.fetch_priority != DownloadFetchPriority::kForeground)) {\n"
                       "    if (params.callback) {\n"
                       "      std::move(params.callback).Run();\n"
                       "    }\n"
                       "    return;\n"
                       "  }\n"
                       "\n"
                       "  int request_id = next_request_id_++;\n",
                       "updater checks by mode"))
    # When a check last reached an update service, for Settings (step 2):
    # a manifest answered, whether with an update or without one.
    print("   " + edit(up,
                       "                                              const base::Version& version) {\n"
                       "  for (const int request_id : request_ids) {\n",
                       "                                              const base::Version& version) {\n"
                       "  // Loafer (LOAF-91): the update service answered.\n"
                       "  loafer_webstore::SetLastCheck(profile_, base::Time::Now());\n"
                       "  for (const int request_id : request_ids) {\n",
                       "updater last check on an update"))
    print("   " + edit(up,
                       "  UpdatePingData(id, ping);\n"
                       "  bool install_immediately = false;\n",
                       "  // Loafer (LOAF-91): these come after the update service answered;\n"
                       "  // a manifest that could not be fetched, or made no sense, is no check.\n"
                       "  if (error == Error::NO_UPDATE_AVAILABLE ||\n"
                       "      error == Error::CRX_FETCH_FAILED ||\n"
                       "      error == Error::CRX_FETCH_URL_EMPTY ||\n"
                       "      error == Error::CRX_FETCH_URL_INVALID) {\n"
                       "    loafer_webstore::SetLastCheck(profile_, base::Time::Now());\n"
                       "  }\n"
                       "  UpdatePingData(id, ping);\n"
                       "  bool install_immediately = false;\n",
                       "updater last check without an update"))
    print("   " + edit(up,
                       "  ping_data->active_days =\n"
                       "      CalculateActivePingDays(extension_prefs_->LastActivePingDay(id),\n"
                       "                              extension_prefs_->GetActiveBit(id));\n"
                       "  return true;\n"
                       "}\n",
                       "  ping_data->active_days =\n"
                       "      CalculateActivePingDays(extension_prefs_->LastActivePingDay(id),\n"
                       "                              extension_prefs_->GetActiveBit(id));\n"
                       "  // Loafer (LOAF-91): an update check carries the extension and its\n"
                       "  // version, not how often or how recently it was used.\n"
                       "  return false;\n"
                       "}\n",
                       "updater no ping data"))
    print("   " + edit(up,
                       "  GURL update_url = GetEffectiveUpdateURL(*extension);\n"
                       "  return update_url.is_empty() ||\n"
                       "         extension_urls::IsWebstoreUpdateUrl(update_url);\n"
                       "}\n",
                       "  // Loafer (LOAF-91): never. update_client's check is blocked by\n"
                       "  // ungoogled for the component updater too, and stays blocked; store\n"
                       "  // extensions update on ExtensionDownloader's track instead.\n"
                       "  return false;\n"
                       "}\n",
                       "updater one track"))

    # 5. begin-install asks first, through the API's delegate.
    dh = root + "/extensions/browser/api/webstore_private/webstore_private_api_delegate.h"
    # The default below runs the callback, so it needs the whole type.
    print("   " + edit(dh,
                       "#include <string>\n\n"
                       '#include "base/functional/callback_forward.h"\n',
                       "#include <string>\n#include <utility>\n\n"
                       '#include "base/functional/callback.h"\n',
                       "delegate include"))
    print("   " + edit(dh,
                       "  virtual void ShowExtensionInstallFrictionDialog(\n"
                       "      content::WebContents* web_contents,\n"
                       "      base::OnceCallback<void(bool)> callback) = 0;\n",
                       "  virtual void ShowExtensionInstallFrictionDialog(\n"
                       "      content::WebContents* web_contents,\n"
                       "      base::OnceCallback<void(bool)> callback) = 0;\n"
                       "\n"
                       "  // Loafer (LOAF-91): runs |callback| with whether the Chrome Web Store\n"
                       "  // may be used -- at once, or once the user has chosen how in a dialog\n"
                       "  // in |web_contents|. Embedders without the choice allow it.\n"
                       "  virtual void EnsureLoaferWebstoreAllowed(\n"
                       "      content::WebContents* web_contents,\n"
                       "      base::OnceCallback<void(bool)> callback) {\n"
                       "    std::move(callback).Run(true);\n"
                       "  }\n",
                       "delegate method"))
    ah = root + "/extensions/browser/api/webstore_private/webstore_private_api.h"
    print("   " + edit(ah,
                       "  ExtensionFunction::ResponseAction Run() override;\n"
                       "\n"
                       "  void OnWebstoreParseFinished(WebstoreParseResult result);\n",
                       "  ExtensionFunction::ResponseAction Run() override;\n"
                       "\n"
                       "  // Loafer (LOAF-91): the store may be used, or the user said no.\n"
                       "  void OnLoaferWebstoreDecision(bool allowed);\n"
                       "  // The rest of Run(), once the store may be used.\n"
                       "  void BeginInstall();\n"
                       "\n"
                       "  void OnWebstoreParseFinished(WebstoreParseResult result);\n",
                       "begin-install declarations"))
    ac = root + "/extensions/browser/api/webstore_private/webstore_private_api.cc"
    src = open(ac, encoding="utf-8").read()
    start = src.index("WebstorePrivateBeginInstallWithManifest3Function::Run() {\n")
    end = src.index("  return RespondLater();\n}\n", start) + len("  return RespondLater();\n}\n")
    body = src[start:end]
    head = ("WebstorePrivateBeginInstallWithManifest3Function::Run() {\n"
            "  params_ = Params::Create(args());\n"
            "  EXTENSION_FUNCTION_VALIDATE(params_);\n"
            "\n"
            "  browser_context_ = browser_context();\n")
    if not body.startswith(head):
        sys.exit("error: begin-install Run() does not start as expected in " + ac)
    rest = body[len(head):-len("  return RespondLater();\n}\n")].rstrip("\n") + "\n"
    if rest.count("return RespondNow(") != 3:
        sys.exit("error: begin-install Run() has %d early responses, want 3"
                 % rest.count("return RespondNow("))
    # The early answers of Run() become Respond() + return in BeginInstall().
    rest = rest.replace("    return RespondNow(BuildResponse(", "    Respond(BuildResponse(")
    # Its continuation lines move left with it (10 characters shorter).
    rest = rest.replace("\n" + " " * 36 + "kWebstore", "\n" + " " * 26 + "kWebstore")
    rest = rest.replace("      return RespondNow(\n          BuildResponse(", "      Respond(\n          BuildResponse(")
    rest = rest.replace("    return RespondNow(\n        BuildResponse(", "    Respond(\n        BuildResponse(")
    import re
    # Each rewritten Respond(...); gets its return.
    out, i = [], 0
    for m in re.finditer(r"( *)Respond\((?:.|\n)*?\)\);\n", rest):
        out.append(rest[i:m.end()])
        out.append(m.group(1) + "return;\n")
        i = m.end()
    out.append(rest[i:])
    rest = "".join(out)
    if rest.count("Respond(") != 3 or rest.count("return;\n") != 3:
        sys.exit("error: begin-install rewrite produced %d responses / %d returns"
                 % (rest.count("Respond("), rest.count("return;\n")))
    new = (head +
           "\n"
           "  // Loafer (LOAF-91): the store is off until the user has chosen how it\n"
           "  // may be used; the delegate asks, in this tab, if it has not been.\n"
           "  if (WebstorePrivateAPIDelegate* delegate =\n"
           "          ExtensionsAPIClient::Get()->GetWebstorePrivateAPIDelegate()) {\n"
           "    delegate->EnsureLoaferWebstoreAllowed(\n"
           "        GetSenderWebContents(),\n"
           "        base::BindOnce(&WebstorePrivateBeginInstallWithManifest3Function::\n"
           "                           OnLoaferWebstoreDecision,\n"
           "                       this));\n"
           "  } else {\n"
           "    BeginInstall();\n"
           "  }\n"
           "  return did_respond() ? AlreadyResponded() : RespondLater();\n"
           "}\n"
           "\n"
           "void WebstorePrivateBeginInstallWithManifest3Function::\n"
           "    OnLoaferWebstoreDecision(bool allowed) {\n"
           "  if (!allowed) {\n"
           "    Respond(BuildResponse(api::webstore_private::Result::kUserCancelled,\n"
           "                          kWebstoreUserCancelledError));\n"
           "    return;\n"
           "  }\n"
           "  BeginInstall();\n"
           "}\n"
           "\n"
           "void WebstorePrivateBeginInstallWithManifest3Function::BeginInstall() {\n"
           + rest +
           "}\n")
    open(ac, "w", encoding="utf-8").write(src[:start] + new + src[end:])
    print("   webstore_private_api.cc: begin-install asks first")

    # 6. Chrome's delegate: the choice dialog.
    ch = root + "/chrome/browser/extensions/api/webstore_private/chrome_webstore_private_api_delegate.h"
    print("   " + edit(ch,
                       "  void ShowExtensionInstallFrictionDialog(\n"
                       "      content::WebContents* web_contents,\n"
                       "      base::OnceCallback<void(bool)> callback) override;\n",
                       "  void ShowExtensionInstallFrictionDialog(\n"
                       "      content::WebContents* web_contents,\n"
                       "      base::OnceCallback<void(bool)> callback) override;\n"
                       "  void EnsureLoaferWebstoreAllowed(\n"
                       "      content::WebContents* web_contents,\n"
                       "      base::OnceCallback<void(bool)> callback) override;\n",
                       "chrome delegate declaration"))
    cc = root + "/chrome/browser/extensions/api/webstore_private/chrome_webstore_private_api_delegate.cc"
    # M154 split extensions_dialogs.h into a header per dialog.
    print("   " + edit(cc,
                       '#include "chrome/browser/ui/extensions/extension_install_friction_dialog.h"\n',
                       '#include "chrome/browser/ui/extensions/extension_install_friction_dialog.h"\n'
                       '#include "chrome/browser/ui/extensions/loafer_webstore_consent_dialog.h"\n'
                       '#include "content/public/browser/web_contents.h"\n'
                       + mode_h,
                       "chrome delegate includes"))
    print("   " + edit(cc,
                       "void ChromeWebstorePrivateAPIDelegate::ShowExtensionInstallFrictionDialog(\n",
                       "void ChromeWebstorePrivateAPIDelegate::EnsureLoaferWebstoreAllowed(\n"
                       "    content::WebContents* web_contents,\n"
                       "    base::OnceCallback<void(bool)> callback) {\n"
                       "  content::BrowserContext* context =\n"
                       "      web_contents ? web_contents->GetBrowserContext() : nullptr;\n"
                       "  if (!context) {\n"
                       "    std::move(callback).Run(false);\n"
                       "    return;\n"
                       "  }\n"
                       "  if (loafer_webstore::GetMode(context) != loafer_webstore::Mode::kOff) {\n"
                       "    std::move(callback).Run(true);\n"
                       "    return;\n"
                       "  }\n"
                       "  // Off: ask. The choice is saved before the install goes on.\n"
                       "  ShowLoaferWebstoreConsentDialog(\n"
                       "      web_contents,\n"
                       "      base::BindOnce(\n"
                       "          [](base::WeakPtr<content::BrowserContext> context,\n"
                       "             base::OnceCallback<void(bool)> callback,\n"
                       "             loafer_webstore::Mode mode) {\n"
                       "            if (!context || mode == loafer_webstore::Mode::kOff) {\n"
                       "              std::move(callback).Run(false);\n"
                       "              return;\n"
                       "            }\n"
                       "            loafer_webstore::SetMode(context.get(), mode);\n"
                       "            std::move(callback).Run(true);\n"
                       "          },\n"
                       "          context->GetWeakPtr(), std::move(callback)));\n"
                       "}\n"
                       "\n"
                       "void ChromeWebstorePrivateAPIDelegate::ShowExtensionInstallFrictionDialog(\n",
                       "chrome delegate asks"))

    # 7. The dialog's source joins Chrome's extension dialogs.
    bg = root + "/chrome/browser/ui/extensions/BUILD.gn"
    print("   " + edit(bg,
                       '    "extension_install_friction_dialog.cc",\n',
                       '    "extension_install_friction_dialog.cc",\n'
                       '    "loafer_webstore_consent_dialog.cc",\n'
                       '    "loafer_webstore_consent_dialog.h",\n',
                       "dialog source"))


    # 8. .crx links (LOAF-93). Chromium refuses a .crx opened from a link
    #    unless the store's own page installed it, and ungoogled's flag only
    #    switches that refusal off wholesale. Loafer installs it after the
    #    usual prompt: one from the store asks first while the store is off,
    #    as "Add to Chrome" does; one from anywhere else isn't Google's
    #    business, so no asking, but the prompt says it isn't from the store.
    #    The flag still wins when set on purpose: "Download as regular file"
    #    makes it a plain download before any of this runs.
    pd = root + "/extensions/browser/install_prompt_data.h"
    print("   " + edit(pd,
                       "  bool has_webstore_data() const { return has_webstore_data_; }\n",
                       "  bool has_webstore_data() const { return has_webstore_data_; }\n"
                       "\n"
                       "  // Loafer (LOAF-93): a .crx from a link, not from the store. The\n"
                       "  // prompt says so.\n"
                       "  bool loafer_off_store() const { return loafer_off_store_; }\n"
                       "  void set_loafer_off_store(bool off_store) {\n"
                       "    loafer_off_store_ = off_store;\n"
                       "  }\n",
                       "off-store accessors"))
    print("   " + edit(pd,
                       "  bool has_webstore_data_ = false;\n",
                       "  bool has_webstore_data_ = false;\n"
                       "  bool loafer_off_store_ = false;\n",
                       "off-store member"))

    cu = root + "/chrome/browser/download/download_crx_util.cc"
    print("   " + edit(cu,
                       "  return std::make_unique<ExtensionInstallPrompt>(\n"
                       "      web_contents, std::make_unique<extensions::InstallPromptData>(\n"
                       "                        extensions::InstallPromptData::UNSET_PROMPT_TYPE));\n",
                       "  auto data = std::make_unique<extensions::InstallPromptData>(\n"
                       "      extensions::InstallPromptData::UNSET_PROMPT_TYPE);\n"
                       "  // Loafer (LOAF-93): the prompt says when it isn't from the store.\n"
                       "  const GURL& from = download_item.GetOriginalUrl();\n"
                       "  data->set_loafer_off_store(!extension_urls::IsWebstoreUpdateUrl(from) &&\n"
                       "                             !extension_urls::IsWebstoreDomain(from));\n"
                       "  return std::make_unique<ExtensionInstallPrompt>(web_contents,\n"
                       "                                                  std::move(data));\n",
                       "prompt knows off-store"))

    dv = root + "/chrome/browser/ui/views/extensions/extension_install_dialog_view.cc"
    print("   " + edit(dv,
                       "  SetButtonLabel(ui::mojom::DialogButton::kOk, prompt_->GetAcceptButtonLabel());\n",
                       "  // Loafer (LOAF-93): a .crx from a link, not the store.\n"
                       "  if (prompt_->loafer_off_store()) {\n"
                       "    auto note = std::make_unique<views::Label>(\n"
                       "        u\"Not from the Chrome Web Store. Only install extensions from \"\n"
                       "        u\"sites you trust.\",\n"
                       "        views::style::CONTEXT_DIALOG_BODY_TEXT);\n"
                       "    note->SetMultiLine(true);\n"
                       "    note->SetHorizontalAlignment(gfx::ALIGN_LEFT);\n"
                       "    SetFootnoteView(std::move(note));\n"
                       "  }\n"
                       "\n"
                       "  SetButtonLabel(ui::mojom::DialogButton::kOk, prompt_->GetAcceptButtonLabel());\n",
                       "off-store footnote"))

    dm = root + "/chrome/browser/download/chrome_download_manager_delegate.cc"
    print("   " + edit(dm,
                       '#include "chrome/browser/download/download_crx_util.h"\n',
                       '#include "chrome/browser/download/download_crx_util.h"\n'
                       # Extensions only, as the code using them is: Android
                       # has none (Loafer Mobile, LOAF-426).
                       '#include "extensions/buildflags/buildflags.h"\n'
                       '#if BUILDFLAG(ENABLE_EXTENSIONS_CORE)\n'
                       '#include "chrome/browser/ui/extensions/loafer_webstore_consent_dialog.h"\n'
                       '#include "extensions/common/extension_urls.h"\n'
                       + mode_h +
                       '#endif  // BUILDFLAG(ENABLE_EXTENSIONS_CORE)\n',
                       "crx link includes"))
    print("   " + edit(dm,
                       "    scoped_refptr<CrxInstaller> installer(\n"
                       "        download_crx_util::CreateCrxInstaller(profile_, *item));\n"
                       "\n"
                       "    if (download_crx_util::OffStoreInstallAllowedByPrefs(profile_, *item)) {\n"
                       "      installer->set_off_store_install_allow_reason(\n"
                       "          CrxInstaller::OffStoreInstallAllowedBecausePref);\n"
                       "    }\n"
                       "\n"
                       "    auto token = base::UnguessableToken::Create();\n"
                       "    running_crx_installs_[token] = installer;\n"
                       "\n"
                       "    installer->AddInstallerCallback(base::BindOnce(\n"
                       "        &ChromeDownloadManagerDelegate::OnInstallerDone,\n"
                       "        weak_ptr_factory_.GetWeakPtr(), token, std::move(callback)));\n"
                       "\n"
                       "    installer->InstallCrx(item->GetFullPath());\n"
                       "\n"
                       "    // The status text and percent complete indicator will change now\n"
                       "    // that we are installing a CRX.  Update observers so that they pick\n"
                       "    // up the change.\n"
                       "    item->UpdateObservers();\n"
                       "    return false;\n",
                       "    // Loafer (LOAF-93): a .crx opened from a link installs after the\n"
                       "    // usual prompt, wherever it comes from -- one from the store asks\n"
                       "    // first while the store is off, as \"Add to Chrome\" does.\n"
                       "    using Install = void (*)(base::WeakPtr<ChromeDownloadManagerDelegate>,\n"
                       "                             uint32_t, content::DownloadOpenDelayedCallback,\n"
                       "                             bool);\n"
                       "    namespace loafer_webstore = extensions::loafer_webstore;\n"
                       "    Install install = [](base::WeakPtr<ChromeDownloadManagerDelegate> self,\n"
                       "                         uint32_t id,\n"
                       "                         content::DownloadOpenDelayedCallback callback,\n"
                       "                         bool allowed) {\n"
                       "      DownloadItem* item = self && self->download_manager_\n"
                       "                               ? self->download_manager_->GetDownload(id)\n"
                       "                               : nullptr;\n"
                       "      if (!item || !allowed) {\n"
                       "        // Cancelled: nothing installed, and no file left behind.\n"
                       "        std::move(callback).Run(false);\n"
                       "        if (item) {\n"
                       "          item->DeleteFile(base::DoNothing());\n"
                       "        }\n"
                       "        return;\n"
                       "      }\n"
                       "      scoped_refptr<CrxInstaller> installer(\n"
                       "          download_crx_util::CreateCrxInstaller(self->profile_, *item));\n"
                       "      installer->set_off_store_install_allow_reason(\n"
                       "          CrxInstaller::OffStoreInstallAllowedBecausePref);\n"
                       "      auto token = base::UnguessableToken::Create();\n"
                       "      self->running_crx_installs_[token] = installer;\n"
                       "      installer->AddInstallerCallback(base::BindOnce(\n"
                       "          &ChromeDownloadManagerDelegate::OnInstallerDone, self, token,\n"
                       "          std::move(callback)));\n"
                       "      installer->InstallCrx(item->GetFullPath());\n"
                       "      // The status text and percent complete indicator will change now\n"
                       "      // that we are installing a CRX.  Update observers so that they\n"
                       "      // pick up the change.\n"
                       "      item->UpdateObservers();\n"
                       "    };\n"
                       "\n"
                       "    const GURL& from = item->GetOriginalUrl();\n"
                       "    const bool from_store = extension_urls::IsWebstoreUpdateUrl(from) ||\n"
                       "                            extension_urls::IsWebstoreDomain(from);\n"
                       "    if (from_store &&\n"
                       "        loafer_webstore::GetMode(profile_) == loafer_webstore::Mode::kOff) {\n"
                       "      content::WebContents* contents =\n"
                       "          content::DownloadItemUtils::GetWebContents(item);\n"
                       "      if (!contents) {\n"
                       "        // Its tab is gone, so there's nowhere to ask: not installed.\n"
                       "        install(weak_ptr_factory_.GetWeakPtr(), item->GetId(),\n"
                       "                std::move(callback), false);\n"
                       "        return false;\n"
                       "      }\n"
                       "      extensions::ShowLoaferWebstoreConsentDialog(\n"
                       "          contents,\n"
                       "          base::BindOnce(\n"
                       "              [](Install install,\n"
                       "                 base::WeakPtr<ChromeDownloadManagerDelegate> self,\n"
                       "                 uint32_t id, content::DownloadOpenDelayedCallback callback,\n"
                       "                 loafer_webstore::Mode mode) {\n"
                       "                const bool chosen =\n"
                       "                    self && mode != loafer_webstore::Mode::kOff;\n"
                       "                if (chosen) {\n"
                       "                  loafer_webstore::SetMode(self->profile_, mode);\n"
                       "                }\n"
                       "                install(self, id, std::move(callback), chosen);\n"
                       "              },\n"
                       "              install, weak_ptr_factory_.GetWeakPtr(), item->GetId(),\n"
                       "              std::move(callback)));\n"
                       "      return false;\n"
                       "    }\n"
                       "    install(weak_ptr_factory_.GetWeakPtr(), item->GetId(),\n"
                       "            std::move(callback), true);\n"
                       "    return false;\n",
                       "crx link installs"))


    # 9. The install prompt's permission lines closer together (LOAF-93, Alec
    #    2026-09-30): Chromium's related-control gap, on top of a line height
    #    Loafer's font makes taller, read as a spaced-out list.
    pv = root + "/chrome/browser/ui/views/extensions/extension_permissions_view.cc"
    print("   " + edit(pv,
                       "      ChromeLayoutProvider::Get()->GetDistanceMetric(\n"
                       "          views::DISTANCE_RELATED_CONTROL_VERTICAL)));\n",
                       "      // Loafer (LOAF-93): 4 px, not the related-control gap.\n"
                       "      4));\n",
                       "permission lines closer"))


    # 10. Where a new extension may run, chosen in its install prompt (LOAF-94,
    #     Alec 2026-09-30): "Ask on each site" (selected) or "On all sites".
    #     Chromium can install with host access withheld
    #     (ACCEPTED_WITH_WITHHELD_PERMISSIONS), behind a feature that's off,
    #     offered as a checkbox in the prompt's extra-view slot -- which the
    #     store link takes, so a store install never showed it. Loafer turns
    #     the feature on and puts two choices in the prompt's content instead.
    #
    #     M157 did the same upstream: the checkbox and its feature
    #     (kAllowWithholdingExtensionPermissionsOnInstall) are gone, and two
    #     radio buttons in the content, "On click" chosen, sit behind
    #     kExtensionInstallSiteAccessOptions, off. Loafer turns that on and
    #     keeps its own words on upstream's buttons.
    #     156's feature also loaded an unpacked extension with its host
    #     access withheld (UnpackedInstaller::GetFlags, WITHHOLD_PERMISSIONS),
    #     which M157 dropped with it: an unpacked one now starts on its sites
    #     again (LOAF-432's suite). The same flag, behind the feature Loafer
    #     turns on.
    ui = root + "/extensions/browser/unpacked_installer.cc"
    print("   " + edit(ui, '#include "base/functional/callback.h"\n',
                       '#include "base/feature_list.h"\n'
                       '#include "base/functional/callback.h"\n',
                       "unpacked installer: feature include"))
    print("   " + edit(ui, '#include "extensions/browser/extensions_browser_client.h"\n',
                       '#include "extensions/browser/extensions_browser_client.h"\n'
                       '#include "extensions/common/extension_features.h"\n',
                       "unpacked installer: features include"))
    print("   " + edit(ui, "  if (installed_via_cdp_) {\n"
                           "    result |= Extension::INSTALLED_VIA_CDP;\n",
                       "  // Loafer (LOAF-94): loaded unpacked, held back too, asking on each\n"
                       "  // site, as 156 did with its withholding feature.\n"
                       "  if (base::FeatureList::IsEnabled(\n"
                       "          extensions_features::kExtensionInstallSiteAccessOptions)) {\n"
                       "    result |= Extension::WITHHOLD_PERMISSIONS;\n"
                       "  }\n"
                       "\n"
                       "  if (installed_via_cdp_) {\n"
                       "    result |= Extension::INSTALLED_VIA_CDP;\n",
                       "unpacked installer: held back"))

    ef = root + "/extensions/common/extension_features.cc"
    print("   " + edit(ef,
                       "BASE_FEATURE(kExtensionInstallSiteAccessOptions,\n"
                       "             base::FEATURE_DISABLED_BY_DEFAULT);\n",
                       "// Loafer (LOAF-94): on; the install prompt offers the choice.\n"
                       "BASE_FEATURE(kExtensionInstallSiteAccessOptions,\n"
                       "             base::FEATURE_ENABLED_BY_DEFAULT);\n",
                       "site access options: on"))
    print("   " + edit(dv,
                       "                    .SetText(l10n_util::GetStringUTF16(\n"
                       "                        IDS_EXTENSION_PROMPT_ALLOW_SITE_ACCESS_TITLE))\n"
                       "                    .SetTextContext(views::style::CONTEXT_DIALOG_BODY_TEXT)\n",
                       "                    // Loafer (LOAF-94): its own words.\n"
                       "                    .SetText(u\"Where may it run?\")\n"
                       "                    .SetTextContext(views::style::CONTEXT_DIALOG_BODY_TEXT)\n",
                       "site choice title"))
    print("   " + edit(dv,
                       "                    .SetText(l10n_util::GetStringUTF16(\n"
                       "                        IDS_EXTENSIONS_CONTEXT_MENU_PAGE_ACCESS_RUN_ON_CLICK))\n",
                       "                    .SetText(u\"Ask on each site\")\n",
                       "site choice: ask on each site"))
    print("   " + edit(dv,
                       "                    .SetText(l10n_util::GetStringUTF16(\n"
                       "                        IDS_EXTENSIONS_CONTEXT_MENU_PAGE_ACCESS_RUN_ON_ALL_SITES_V2))\n",
                       "                    .SetText(u\"On all sites\")\n",
                       "site choice: on all sites"))

if __name__ == "__main__":
    main()
