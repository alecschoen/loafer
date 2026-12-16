#!/usr/bin/env python3
"""Widevine's prompts (LOAF-8, phases 2 and 3): the site asks, Loafer offers.

  gen-widevine-prompt.py <chromium work tree>

A page's navigator.requestMediaKeySystemAccess("com.widevine.alpha") tells
the browser, which may answer with a prompt under the search bar: download
Widevine while it's off, check it for updates when it's old, restart once
it's in. The logic is chrome/browser/ui/loafer/widevine/widevine_prompt.*
(overrides/; its sources join the ui target in gen-shell.py). This wires it:

  - Blink: the message (a new mojom in overrides/, added to Blink's list),
    sent from requestMediaKeySystemAccess; the page's own answer doesn't
    wait on it.
  - chrome_browser_interface_binders.cc: bound for every frame.
  - components/permissions: a request type of its own, kLoaferWidevine, in
    every switch that names them all (icon, content setting -- none -- the
    key, the message fragment, UMA's name); and two more text hooks beside
    GetAllowAlwaysText/GetBlockText: the "allow this time" button's text and
    a "not now" button of the request's own.
  - The permission bubble: the three-button layout for a request that names
    an "allow this time", with its text, and the "not now" button.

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
    print("   %s: done" % what)


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-widevine-prompt.py <chromium_src_root>")
    root = sys.argv[1]

    # 1. Blink: the message, sent when a page asks for Widevine.
    edit(root + "/third_party/blink/public/mojom/BUILD.gn",
         '    "link_to_text/link_to_text.mojom",\n',
         '    "link_to_text/link_to_text.mojom",\n'
         '    "loafer/loafer_widevine.mojom",\n',
         "blink mojom BUILD.gn: loafer_widevine.mojom")
    nav = (root + "/third_party/blink/renderer/modules/encryptedmedia/"
           "navigator_request_media_key_system_access.cc")
    edit(nav,
         '#include "services/network/public/mojom/permissions_policy/permissions_policy_feature.mojom-blink.h"\n',
         '#include "mojo/public/cpp/bindings/remote.h"\n'
         '#include "services/network/public/mojom/permissions_policy/permissions_policy_feature.mojom-blink.h"\n'
         '#include "build/build_config.h"\n'
         '#include "third_party/blink/public/mojom/loafer/loafer_widevine.mojom-blink.h"\n'
         '#include "third_party/blink/public/platform/browser_interface_broker_proxy.h"\n',
         "requestMediaKeySystemAccess: includes")
    edit(nav,
         '  UseCounter::Count(*window, WebFeature::kEncryptedMediaSecureOrigin);\n',
         '  UseCounter::Count(*window, WebFeature::kEncryptedMediaSecureOrigin);\n'
         '\n'
         '  // Loafer (LOAF-8): the browser hears that a page asked for Widevine,\n'
         '  // and may offer to download it, or to check it for updates. Nothing\n'
         '  // else is sent, and the answer below doesn\'t wait on it.\n'
         '#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n'
         '  if (key_system.starts_with("com.widevine.alpha") &&\n'
         '      !window->document()->IsPrerendering()) {\n'
         '    mojo::Remote<mojom::blink::LoaferWidevineHost> loafer_widevine;\n'
         '    window->GetBrowserInterfaceBroker().GetInterface(\n'
         '        loafer_widevine.BindNewPipeAndPassReceiver());\n'
         '    loafer_widevine->WidevineRequested();\n'
         '  }\n'
         '#endif\n',
         "requestMediaKeySystemAccess: tell the browser")

    # 1b. Blink: a Widevine session's events (LOAF-168) -- a licence asked
    #     for, answered, turned down by the module, keys usable, closed --
    #     for the browser to tell, when Widevine won't play, that an old
    #     module may be why. The browser keeps the time and decides.
    mks = (root + "/third_party/blink/renderer/modules/encryptedmedia/"
           "media_key_session.cc")
    edit(mks,
         '#include "media/base/eme_constants.h"\n',
         '#include "media/base/eme_constants.h"\n'
         '#include "build/build_config.h"\n'
         '#include "mojo/public/cpp/bindings/remote.h"\n'
         '#include "third_party/blink/public/mojom/loafer/loafer_widevine.mojom-blink.h"\n'
         '#include "third_party/blink/public/platform/browser_interface_broker_proxy.h"\n',
         "media_key_session: includes")
    edit(mks,
         'class SimpleResultPromise : public ContentDecryptionModuleResultPromise {\n',
         '// Loafer (LOAF-168): a session\'s event, for the browser to tell, when\n'
         '// Widevine won\'t play, that an old module may be why. Widevine\'s\n'
         '// sessions only, and Clear Key\'s, which the tests stand in with.\n'
         'void LoaferEmeEvent(ExecutionContext* context,\n'
         '                    const String& key_system,\n'
         '                    const String& session_id,\n'
         '                    mojom::blink::LoaferEmeEvent event) {\n'
         '  if (!context || !(key_system.starts_with("com.widevine.alpha") ||\n'
         '                    key_system == "org.w3.clearkey")) {\n'
         '    return;\n'
         '  }\n'
         '#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n'
         '  mojo::Remote<mojom::blink::LoaferWidevineHost> host;\n'
         '  context->GetBrowserInterfaceBroker().GetInterface(\n'
         '      host.BindNewPipeAndPassReceiver());\n'
         '  host->EmeEvent(key_system, session_id, event);\n'
         '#endif\n'
         '}\n'
         '\n'
         'class SimpleResultPromise : public ContentDecryptionModuleResultPromise {\n',
         "media_key_session: LoaferEmeEvent")
    edit(mks,
         '      : ContentDecryptionModuleResultPromise(resolver, config, type),\n'
         '        session_(session) {}\n'
         '\n'
         '  ~SimpleResultPromise() override = default;\n',
         '      : ContentDecryptionModuleResultPromise(resolver, config, type),\n'
         '        session_(session),\n'
         '        loafer_type_(type) {}\n'
         '\n'
         '  ~SimpleResultPromise() override = default;\n'
         '\n'
         '  // Loafer (LOAF-168): the module turned the page\'s licence down.\n'
         '  void CompleteWithError(WebContentDecryptionModuleException exception_code,\n'
         '                         uint32_t system_code,\n'
         '                         const WebString& error_message) override {\n'
         '    if (loafer_type_ == EmeApiType::kUpdate && session_) {\n'
         '      LoaferEmeEvent(GetExecutionContext(), GetMediaKeysConfig().key_system,\n'
         '                     session_->sessionId(),\n'
         '                     mojom::blink::LoaferEmeEvent::kLicenceRejected);\n'
         '    }\n'
         '    ContentDecryptionModuleResultPromise::CompleteWithError(\n'
         '        exception_code, system_code, error_message);\n'
         '  }\n',
         "media_key_session: a licence turned down")
    edit(mks,
         '  Member<MediaKeySession> session_;\n'
         '};\n'
         '\n'
         'MediaKeySession::MediaKeySession(',
         '  Member<MediaKeySession> session_;\n'
         '  const EmeApiType loafer_type_;\n'
         '};\n'
         '\n'
         'MediaKeySession::MediaKeySession(',
         "media_key_session: the result's type")
    edit(mks,
         '  // Verify that \'message\' not fired before session initialization is complete.\n'
         '  DCHECK(is_callable_);\n',
         '  // Verify that \'message\' not fired before session initialization is complete.\n'
         '  DCHECK(is_callable_);\n'
         '  if (message_type == media::CdmMessageType::LICENSE_REQUEST) {\n'
         '    LoaferEmeEvent(GetExecutionContext(), config_.key_system, sessionId(),\n'
         '                   mojom::blink::LoaferEmeEvent::kLicenceRequested);\n'
         '  }\n',
         "media_key_session: a licence asked for")
    edit(mks,
         '  // Log the usage of update().\n'
         '  EncryptedMediaUtils::ReportUsage(EmeApiType::kUpdate, GetExecutionContext(),\n',
         '  LoaferEmeEvent(GetExecutionContext(), config_.key_system, sessionId(),\n'
         '                 mojom::blink::LoaferEmeEvent::kLicenceAnswered);\n'
         '\n'
         '  // Log the usage of update().\n'
         '  EncryptedMediaUtils::ReportUsage(EmeApiType::kUpdate, GetExecutionContext(),\n',
         "media_key_session: a licence answered")
    edit(mks,
         '      << base::ToString(has_additional_usable_key);\n',
         '      << base::ToString(has_additional_usable_key);\n'
         '  if (has_additional_usable_key ||\n'
         '      std::ranges::any_of(keys, [](const WebEncryptedMediaKeyInformation& key) {\n'
         '        return key.Status() ==\n'
         '               WebEncryptedMediaKeyInformation::KeyStatus::kUsable;\n'
         '      })) {\n'
         '    LoaferEmeEvent(GetExecutionContext(), config_.key_system, sessionId(),\n'
         '                   mojom::blink::LoaferEmeEvent::kKeysUsable);\n'
         '  }\n',
         "media_key_session: keys usable")
    edit(mks,
         '  // 4. Set the session\'s closing or closed value to true.\n'
         '  is_closed_ = true;\n',
         '  // 4. Set the session\'s closing or closed value to true.\n'
         '  is_closed_ = true;\n'
         '  LoaferEmeEvent(GetExecutionContext(), config_.key_system, sessionId(),\n'
         '                 mojom::blink::LoaferEmeEvent::kClosed);\n',
         "media_key_session: closed")

    # 2. The browser: bound for every frame.
    binders = root + "/chrome/browser/chrome_browser_interface_binders.cc"
    edit(binders,
         '#include "chrome/browser/ui/search_engines/search_engine_tab_helper.h"\n',
         '#include "chrome/browser/ui/loafer/widevine/widevine_prompt.h"\n'
         '#include "chrome/browser/ui/search_engines/search_engine_tab_helper.h"\n'
         '#include "third_party/blink/public/mojom/loafer/loafer_widevine.mojom.h"\n',
         "binders: include")
    edit(binders,
         '  map->Add<image_annotation::mojom::Annotator>(&BindImageAnnotator);\n',
         '  map->Add<image_annotation::mojom::Annotator>(&BindImageAnnotator);\n'
         '#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n'
         '  // Loafer (LOAF-8): a page asked for Widevine.\n'
         '  map->Add<blink::mojom::LoaferWidevineHost>(\n'
         '      &loafer::BindLoaferWidevineHost);\n'
         '#endif\n',
         "binders: LoaferWidevineHost")

    # 3. The request type.
    perm = root + "/components/permissions/"
    edit(perm + "request_type.h",
         '  kWindowManagement,\n'
         '  kMaxValue = kWindowManagement\n',
         '  kWindowManagement,\n'
         '  // Loafer (LOAF-8): a site asks for Widevine\n'
         '  // (chrome/browser/ui/loafer/widevine/widevine_prompt.h).\n'
         '  kLoaferWidevine,\n'
         '  kMaxValue = kLoaferWidevine\n',
         "request_type.h: kLoaferWidevine")
    rt = perm + "request_type.cc"
    edit(rt,
         '    case RequestType::kIdentityProvider:\n'
         '      // TODO(crbug.com/40252825): provide a dedicated icon.\n'
         '      return ::features::IsRoundedIconsEnabled()\n'
         '                 ? vector_icons::kFolderFilledIcon\n'
         '                 : vector_icons::kFolderOldIcon;\n'
         '  }\n',
         '    case RequestType::kIdentityProvider:\n'
         '      // TODO(crbug.com/40252825): provide a dedicated icon.\n'
         '      return ::features::IsRoundedIconsEnabled()\n'
         '                 ? vector_icons::kFolderFilledIcon\n'
         '                 : vector_icons::kFolderOldIcon;\n'
         '    case RequestType::kLoaferWidevine:\n'
         '      return vector_icons::kPlayArrowIcon;\n'
         '  }\n',
         "request_type.cc: icon")
    edit(rt,
         '    case RequestType::kWebAppInstallation:\n'
         '      return vector_icons::kInstallDesktopOffCustomIcon;\n'
         '    default:\n',
         '    case RequestType::kWebAppInstallation:\n'
         '      return vector_icons::kInstallDesktopOffCustomIcon;\n'
         '    case RequestType::kLoaferWidevine:\n'
         '      return vector_icons::kPlayArrowIcon;\n'
         '    default:\n',
         "request_type.cc: blocked icon")
    edit(rt,
         '    case RequestType::kMultipleDownloads:\n'
         '#if !BUILDFLAG(IS_ANDROID) && !BUILDFLAG(IS_IOS)\n'
         '    case RequestType::kRegisterProtocolHandler:\n'
         '#endif  // !BUILDFLAG(IS_ANDROID) && !BUILDFLAG(IS_IOS)\n'
         '      return std::nullopt;\n',
         '    case RequestType::kMultipleDownloads:\n'
         '#if !BUILDFLAG(IS_ANDROID) && !BUILDFLAG(IS_IOS)\n'
         '    case RequestType::kRegisterProtocolHandler:\n'
         '#endif  // !BUILDFLAG(IS_ANDROID) && !BUILDFLAG(IS_IOS)\n'
         '    case RequestType::kLoaferWidevine:\n'
         '      return std::nullopt;\n',
         "request_type.cc: no content setting")
    edit(rt,
         '    case permissions::RequestType::kIdentityProvider:\n'
         '      return "identity_provider";\n'
         '  }\n',
         '    case permissions::RequestType::kIdentityProvider:\n'
         '      return "identity_provider";\n'
         '    case permissions::RequestType::kLoaferWidevine:\n'
         '      return "loafer_widevine";\n'
         '  }\n',
         "request_type.cc: key")
    edit(perm + "permission_uma_constants.h",
         '  // NUM must be the last value in the enum.\n'
         '  NUM,\n',
         '  // Loafer: ours last, numbered after upstream\'s last value, so a new\n'
         '  // upstream value goes before them (M156\'s AMBIENT_LOGIN took 49).\n'
         '  PERMISSION_LOAFER_WIDEVINE,  // Loafer (LOAF-8)\n'
         '  // NUM must be the last value in the enum.\n'
         '  NUM,\n',
         "permission_uma_constants.h: Widevine")
    edit(perm + "permission_uma_util.cc",
         '      return "GeolocationUpgrade";\n',
         '      return "GeolocationUpgrade";\n'
         '    case RequestTypeForUma::PERMISSION_LOAFER_WIDEVINE:\n'
         '      return "LoaferWidevine";\n',
         "permission_uma_util.cc: Widevine")
    edit(perm + "permission_util.cc",
         '      return RequestTypeForUma::PERMISSION_WINDOW_MANAGEMENT;\n',
         '      return RequestTypeForUma::PERMISSION_WINDOW_MANAGEMENT;\n'
         '    case RequestType::kLoaferWidevine:\n'
         '      return RequestTypeForUma::PERMISSION_LOAFER_WIDEVINE;\n',
         "permission_util.cc: Widevine")

    # 4. The request's own texts.
    edit(perm + "permission_request.h",
         '  virtual std::optional<std::u16string> GetBlockText() const;\n',
         '  virtual std::optional<std::u16string> GetBlockText() const;\n'
         '\n'
         '  // Loafer (LOAF-8): the "allow this time" button\'s text -- a request\n'
         '  // with no content setting that names one gets the three-button\n'
         '  // prompt -- and a "not now" button of its own, which dismisses.\n'
         '  virtual std::optional<std::u16string> GetAllowOnceText() const;\n'
         '  virtual std::optional<std::u16string> GetDismissText() const;\n',
         "permission_request.h: Loafer's text hooks")
    pr = perm + "permission_request.cc"
    edit(pr,
         'std::optional<std::u16string> PermissionRequest::GetBlockText() const {\n'
         '  return std::nullopt;\n'
         '}\n',
         'std::optional<std::u16string> PermissionRequest::GetBlockText() const {\n'
         '  return std::nullopt;\n'
         '}\n'
         '\n'
         'std::optional<std::u16string> PermissionRequest::GetAllowOnceText()\n'
         '    const {\n'
         '  return std::nullopt;\n'
         '}\n'
         '\n'
         'std::optional<std::u16string> PermissionRequest::GetDismissText() const {\n'
         '  return std::nullopt;\n'
         '}\n',
         "permission_request.cc: Loafer's text hooks")
    edit(pr,
         '    case RequestType::kIdentityProvider:\n'
         '      message_id = IDS_IDENTITY_PROVIDER_PERMISSION_FRAGMENT;\n'
         '      break;\n'
         '  }\n',
         '    case RequestType::kIdentityProvider:\n'
         '      message_id = IDS_IDENTITY_PROVIDER_PERMISSION_FRAGMENT;\n'
         '      break;\n'
         '    case RequestType::kLoaferWidevine:\n'
         '      // Handled by an override in widevine_prompt.cc.\n'
         '      NOTREACHED();\n'
         '  }\n',
         "permission_request.cc: fragment")

    # 5. The bubble.
    bubble = (root + "/chrome/browser/ui/views/permissions/"
              "permission_prompt_bubble_base_view.cc")
    edit(bubble,
         '}  // namespace\n\nPermissionPromptBubbleBaseView::PermissionPromptBubbleBaseView(\n',
         '// Loafer (LOAF-8): a single request\'s own button texts\n'
         '// (PermissionRequest::GetAllowOnceText, GetDismissText; and, for\n'
         '// Widevine\'s requests only, its allow and block texts in the two-button\n'
         '// layout, which otherwise always says Allow and Block).\n'
         'enum class LoaferText { kAllowOnce, kDismiss, kAllow, kBlock };\n'
         'std::optional<std::u16string> LoaferRequestText(\n'
         '    permissions::PermissionPrompt::Delegate* delegate,\n'
         '    LoaferText which) {\n'
         '  if (!delegate || delegate->Requests().size() != 1) {\n'
         '    return std::nullopt;\n'
         '  }\n'
         '  const auto& request = delegate->Requests()[0];\n'
         '  const bool widevine = request->request_type() ==\n'
         '                        permissions::RequestType::kLoaferWidevine;\n'
         '  switch (which) {\n'
         '    case LoaferText::kAllowOnce:\n'
         '      return request->GetAllowOnceText();\n'
         '    case LoaferText::kDismiss:\n'
         '      return request->GetDismissText();\n'
         '    case LoaferText::kAllow:\n'
         '      return widevine ? request->GetAllowAlwaysText() : std::nullopt;\n'
         '    case LoaferText::kBlock:\n'
         '      return widevine ? request->GetBlockText() : std::nullopt;\n'
         '  }\n'
         '}\n'
         '\n'
         '}  // namespace\n\nPermissionPromptBubbleBaseView::PermissionPromptBubbleBaseView(\n',
         "bubble: LoaferRequestText")
    edit(bubble,
         '            .SetText(l10n_util::GetStringUTF16(IDS_PERMISSION_ALLOW_THIS_TIME))\n',
         '            .SetText(LoaferRequestText(delegate_.get(), LoaferText::kAllowOnce)\n'
         '                         .value_or(l10n_util::GetStringUTF16(\n'
         '                             IDS_PERMISSION_ALLOW_THIS_TIME)))\n',
         "bubble: allow-this-time text")
    edit(bubble,
         '    buttons_container->AddChildView(std::move(block_button));\n',
         '    buttons_container->AddChildView(std::move(block_button));\n'
         '    // Loafer (LOAF-8): a request\'s own "not now", which dismisses.\n'
         '    if (std::optional<std::u16string> dismiss_text =\n'
         '            LoaferRequestText(delegate_.get(), LoaferText::kDismiss)) {\n'
         '      auto dismiss_button = std::make_unique<views::MdTextButton>(\n'
         '          base::BindRepeating(\n'
         '              [](base::WeakPtr<permissions::PermissionPrompt::Delegate>\n'
         '                     delegate) {\n'
         '                if (delegate) {\n'
         '                  delegate->Dismiss(/*prompt_options=*/std::monostate());\n'
         '                }\n'
         '              },\n'
         '              delegate_),\n'
         '          *dismiss_text);\n'
         '      dismiss_button->SetStyle(ui::ButtonStyle::kTonal);\n'
         '      buttons_container->AddChildView(std::move(dismiss_button));\n'
         '    }\n',
         "bubble: not-now button")
    edit(bubble,
         '    SetButtonLabel(ui::mojom::DialogButton::kOk,\n'
         '                   l10n_util::GetStringUTF16(IDS_PERMISSION_ALLOW));\n',
         '    SetButtonLabel(ui::mojom::DialogButton::kOk,\n'
         '                   LoaferRequestText(delegate_.get(), LoaferText::kAllow)\n'
         '                       .value_or(l10n_util::GetStringUTF16(\n'
         '                           IDS_PERMISSION_ALLOW)));\n',
         "bubble: two-button allow text")
    edit(bubble,
         '    SetButtonLabel(ui::mojom::DialogButton::kCancel,\n'
         '                   l10n_util::GetStringUTF16(IDS_PERMISSION_DENY));\n',
         '    SetButtonLabel(ui::mojom::DialogButton::kCancel,\n'
         '                   LoaferRequestText(delegate_.get(), LoaferText::kBlock)\n'
         '                       .value_or(l10n_util::GetStringUTF16(\n'
         '                           IDS_PERMISSION_DENY)));\n',
         "bubble: two-button block text")
    edit(bubble,
         '  for (const auto& request : delegate.Requests()) {\n'
         '    auto content_setting_type =\n',
         '  for (const auto& request : delegate.Requests()) {\n'
         '    // Loafer (LOAF-8): no content setting, but the three-button prompt\n'
         '    // when it names an "allow this time" of its own.\n'
         '    if (request->request_type() ==\n'
         '        permissions::RequestType::kLoaferWidevine) {\n'
         '      if (!request->GetAllowOnceText().has_value()) {\n'
         '        return false;\n'
         '      }\n'
         '      continue;\n'
         '    }\n'
         '    auto content_setting_type =\n',
         "bubble: three buttons for a Widevine offer")


    # 6. Extensions asking for a site (LOAF-94): a request type of its own,
    #    kLoaferExtensionAccess, wired as Widevine's is
    #    (chrome/browser/ui/loafer/extensions/extension_access_prompt.*), with
    #    a title of its own -- it's the extension that wants the site, not the
    #    site that wants something -- and the stacked buttons without an
    #    "allow this time": Allow on this site, Never on this site, Not now.
    edit(perm + "request_type.h",
         '  kLoaferWidevine,\n'
         '  kMaxValue = kLoaferWidevine\n',
         '  kLoaferWidevine,\n'
         '  // Loafer (LOAF-94): an extension asks for the page\'s site\n'
         '  // (chrome/browser/ui/loafer/extensions/extension_access_prompt.h).\n'
         '  kLoaferExtensionAccess,\n'
         '  kMaxValue = kLoaferExtensionAccess\n',
         "request_type.h: kLoaferExtensionAccess")
    edit(rt,
         '    case RequestType::kLoaferWidevine:\n'
         '      return vector_icons::kPlayArrowIcon;\n'
         '  }\n',
         '    case RequestType::kLoaferWidevine:\n'
         '      return vector_icons::kPlayArrowIcon;\n'
         '    case RequestType::kLoaferExtensionAccess:\n'
         '      return vector_icons::kExtensionFilledIcon;\n'
         '  }\n',
         "request_type.cc: extension access icon")
    edit(rt,
         '    case RequestType::kLoaferWidevine:\n'
         '      return vector_icons::kPlayArrowIcon;\n'
         '    default:\n',
         '    case RequestType::kLoaferWidevine:\n'
         '      return vector_icons::kPlayArrowIcon;\n'
         '    case RequestType::kLoaferExtensionAccess:\n'
         '      return vector_icons::kExtensionFilledIcon;\n'
         '    default:\n',
         "request_type.cc: extension access blocked icon")
    edit(rt,
         '    case RequestType::kLoaferWidevine:\n'
         '      return std::nullopt;\n',
         '    case RequestType::kLoaferWidevine:\n'
         '    case RequestType::kLoaferExtensionAccess:\n'
         '      return std::nullopt;\n',
         "request_type.cc: extension access, no content setting")
    edit(rt,
         '      return "loafer_widevine";\n'
         '  }\n',
         '      return "loafer_widevine";\n'
         '    case permissions::RequestType::kLoaferExtensionAccess:\n'
         '      return "loafer_extension_access";\n'
         '  }\n',
         "request_type.cc: extension access key")
    edit(perm + "permission_uma_constants.h",
         '  PERMISSION_LOAFER_WIDEVINE,  // Loafer (LOAF-8)\n',
         '  PERMISSION_LOAFER_WIDEVINE,  // Loafer (LOAF-8)\n'
         '  PERMISSION_LOAFER_EXTENSION_ACCESS,  // Loafer (LOAF-94)\n',
         "permission_uma_constants.h: extension access")
    edit(perm + "permission_uma_util.cc",
         '    case RequestTypeForUma::PERMISSION_LOAFER_WIDEVINE:\n'
         '      return "LoaferWidevine";\n',
         '    case RequestTypeForUma::PERMISSION_LOAFER_WIDEVINE:\n'
         '      return "LoaferWidevine";\n'
         '    case RequestTypeForUma::PERMISSION_LOAFER_EXTENSION_ACCESS:\n'
         '      return "LoaferExtensionAccess";\n',
         "permission_uma_util.cc: extension access")
    edit(perm + "permission_util.cc",
         '    case RequestType::kLoaferWidevine:\n'
         '      return RequestTypeForUma::PERMISSION_LOAFER_WIDEVINE;\n',
         '    case RequestType::kLoaferWidevine:\n'
         '      return RequestTypeForUma::PERMISSION_LOAFER_WIDEVINE;\n'
         '    case RequestType::kLoaferExtensionAccess:\n'
         '      return RequestTypeForUma::PERMISSION_LOAFER_EXTENSION_ACCESS;\n',
         "permission_util.cc: extension access")
    edit(perm + "permission_request.h",
         '  virtual std::optional<std::u16string> GetDismissText() const;\n',
         '  virtual std::optional<std::u16string> GetDismissText() const;\n'
         '  // Loafer (LOAF-94): a title of the request\'s own, in place of\n'
         '  // "<site> wants to", and how many characters from its start are bold.\n'
         '  virtual std::optional<std::pair<std::u16string, size_t>>\n'
         '  GetLoaferTitle() const;\n',
         "permission_request.h: title hook")
    edit(pr,
         'std::optional<std::u16string> PermissionRequest::GetDismissText() const {\n'
         '  return std::nullopt;\n'
         '}\n',
         'std::optional<std::u16string> PermissionRequest::GetDismissText() const {\n'
         '  return std::nullopt;\n'
         '}\n'
         '\n'
         'std::optional<std::pair<std::u16string, size_t>>\n'
         'PermissionRequest::GetLoaferTitle() const {\n'
         '  return std::nullopt;\n'
         '}\n',
         "permission_request.cc: title hook")
    edit(pr,
         '    case RequestType::kLoaferWidevine:\n'
         '      // Handled by an override in widevine_prompt.cc.\n'
         '      NOTREACHED();\n',
         '    case RequestType::kLoaferWidevine:\n'
         '    case RequestType::kLoaferExtensionAccess:\n'
         '      // Handled by overrides in widevine_prompt.cc and\n'
         '      // extension_access_prompt.cc.\n'
         '      NOTREACHED();\n',
         "permission_request.cc: extension access fragment")
    edit(bubble,
         '  const bool widevine = request->request_type() ==\n'
         '                        permissions::RequestType::kLoaferWidevine;\n',
         '  // Widevine\'s, and an extension\'s asking for the site (LOAF-94).\n'
         '  const bool widevine =\n'
         '      request->request_type() == permissions::RequestType::kLoaferWidevine ||\n'
         '      request->request_type() ==\n'
         '          permissions::RequestType::kLoaferExtensionAccess;\n',
         "bubble: extension access texts")
    edit(bubble,
         '    // Loafer (LOAF-8): no content setting, but the three-button prompt\n'
         '    // when it names an "allow this time" of its own.\n',
         '    // Loafer (LOAF-94): an extension asking: the stacked buttons, without\n'
         '    // an "allow this time" (see below).\n'
         '    if (request->request_type() ==\n'
         '        permissions::RequestType::kLoaferExtensionAccess) {\n'
         '      continue;\n'
         '    }\n'
         '    // Loafer (LOAF-8): no content setting, but the three-button prompt\n'
         '    // when it names an "allow this time" of its own.\n',
         "bubble: stacked for extension access")
    edit(bubble,
         '    buttons_container->AddChildView(std::move(allow_once_button));\n',
         '    // Loafer (LOAF-94): none for an extension asking for the site.\n'
         '    if (delegate_->Requests().size() != 1 ||\n'
         '        delegate_->Requests()[0]->request_type() !=\n'
         '            permissions::RequestType::kLoaferExtensionAccess) {\n'
         '      buttons_container->AddChildView(std::move(allow_once_button));\n'
         '    }\n',
         "bubble: no allow-once for extension access")
    one = (root + "/chrome/browser/ui/views/permissions/"
           "permission_prompt_bubble_one_origin_view.cc")
    edit(one,
         '  size_t title_offset;\n'
         '  SetTitle(l10n_util::GetStringFUTF16(IDS_PERMISSIONS_BUBBLE_PROMPT,\n'
         '                                      GetUrlIdentityObject().name,\n'
         '                                      &title_offset));\n'
         '  // Calculate the range of $ORIGIN which should be bold. It will be used while\n'
         '  // creating title label via `CreateTitleOriginLabel()`.\n'
         '  SetTitleBoldedRanges(\n'
         '      {{title_offset, title_offset + GetUrlIdentityObject().name.length()}});\n',
         '  // Loafer (LOAF-94): a request\'s own title, "<extension> wants to run\n'
         '  // on this site", its name bold.\n'
         '  if (auto own = visible_requests.size() == 1\n'
         '                     ? visible_requests[0]->GetLoaferTitle()\n'
         '                     : std::nullopt) {\n'
         '    SetTitle(own->first);\n'
         '    SetTitleBoldedRanges({{0, own->second}});\n'
         '  } else {\n'
         '  size_t title_offset;\n'
         '  SetTitle(l10n_util::GetStringFUTF16(IDS_PERMISSIONS_BUBBLE_PROMPT,\n'
         '                                      GetUrlIdentityObject().name,\n'
         '                                      &title_offset));\n'
         '  // Calculate the range of $ORIGIN which should be bold. It will be used while\n'
         '  // creating title label via `CreateTitleOriginLabel()`.\n'
         '  SetTitleBoldedRanges(\n'
         '      {{title_offset, title_offset + GetUrlIdentityObject().name.length()}});\n'
         '  }\n',
         "one-origin bubble: a request's own title")

if __name__ == "__main__":
    main()
