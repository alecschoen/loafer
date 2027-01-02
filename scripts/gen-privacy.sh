#!/usr/bin/env bash
# Generate our own privacy patches (patches/10-privacy) from config.sh.
#
# These apply AFTER patches/05-ungoogled, so they can build on -- or correct --
# what that set does. The DoH default is a correction: ungoogled turns DoH off
# entirely, which is weaker than stock Chromium. The Settings edits remove the
# Google-services surface ungoogled leaves behind.
#
# Baseline reconstruction and tree sync come from scripts/lib/gen-layer.sh:
# the tree is only written where content changes (no regeneration tax), and
# never while a build is running.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh
source ./scripts/lib/gen-layer.sh
layer_init "$@"

DOH_FILE=chrome/browser/net/default_dns_over_https_config_source.cc
SETTINGS=chrome/browser/resources/settings
layer_target patches/10-privacy \
  "$DOH_FILE" \
  "$SETTINGS/people_page/people_page.html.ts" \
  "$SETTINGS/people_page/people_page_index.html.ts" \
  "$SETTINGS/people_page/people_page_index.ts" \
  "$SETTINGS/people_page/people_page.ts" \
  "$SETTINGS/route.ts" \
  "$SETTINGS/autofill_page/autofill_page.html.ts" \
  "$SETTINGS/autofill_page/autofill_page.ts" \
  chrome/app/settings_strings.grdp \
  extensions/browser/extension_prefs.cc \
  extensions/browser/webstore_installer.cc \
  extensions/browser/unpacked_installer.cc \
  extensions/browser/updater/extension_downloader.cc \
  extensions/browser/updater/extension_downloader_delegate.cc \
  extensions/browser/updater/extension_downloader_delegate.h \
  extensions/browser/updater/safe_manifest_parser.cc \
  extensions/browser/updater/safe_manifest_parser.h \
  extensions/browser/extension_registrar.cc \
  chrome/browser/extensions/updater/extension_updater.cc \
  chrome/browser/extensions/updater/extension_updater.h \
  extensions/browser/api/webstore_private/webstore_private_api_delegate.h \
  extensions/browser/api/webstore_private/webstore_private_api.h \
  extensions/browser/api/webstore_private/webstore_private_api.cc \
  chrome/browser/extensions/api/webstore_private/chrome_webstore_private_api_delegate.h \
  chrome/browser/extensions/api/webstore_private/chrome_webstore_private_api_delegate.cc \
  chrome/browser/ui/extensions/BUILD.gn \
  extensions/browser/install_prompt_data.h \
  chrome/browser/download/download_crx_util.cc \
  chrome/browser/download/chrome_download_manager_delegate.cc \
  chrome/browser/ui/views/extensions/extension_install_dialog_view.cc \
  chrome/browser/ui/views/extensions/extension_permissions_view.cc \
  extensions/common/extension_features.cc \
  components/update_client/update_checker.cc \
  components/update_client/protocol_serializer.cc \
  components/update_client/protocol_serializer_json.cc \
  components/update_client/ping_manager.cc \
  components/update_client/BUILD.gn \
  components/component_updater/component_updater_service.h \
  chrome/browser/component_updater/widevine_cdm_component_installer.h \
  chrome/browser/component_updater/widevine_cdm_component_installer.cc \
  chrome/browser/component_updater/registration.cc \
  chrome/browser/enterprise/signin/profile_management_disclaimer_service.cc \
  pdf/pdf_features.cc \
  net/proxy_resolution/pac_file_fetcher_impl.cc \
  chrome/browser/ungoogled_platform_flag_entries.h \
  components/os_crypt/async/browser/os_crypt_win.cc \
  components/os_crypt/async/browser/dpapi_key_provider.cc \
  net/dns/host_resolver_dns_task.h \
  net/dns/host_resolver_dns_task.cc \
  net/dns/host_resolver_manager.h \
  net/dns/host_resolver_manager.cc \
  net/BUILD.gn \
  services/cert_verifier/public/mojom/cert_verifier_service_factory.mojom \
  services/cert_verifier/cert_verifier_service_factory.h \
  services/cert_verifier/cert_verifier_service_factory.cc \
  net/cert/cert_verify_proc_builtin.cc \
  services/network/public/mojom/network_service.mojom \
  services/network/network_service.h \
  services/network/network_service.cc \
  chrome/browser/net/stub_resolver_config_reader.cc \
  services/network/BUILD.gn \
  services/network/cors/cors_url_loader.cc \
  services/network/cors/cors_url_loader_factory.cc \
  services/network/network_context.cc \
  services/network/proxy_resolving_socket_factory_mojo.cc \
  services/device/geolocation/location_provider_manager.cc \
  services/device/geolocation/network_location_request.h \
  services/device/geolocation/network_location_request.cc \
  components/safe_browsing/content/common/file_type_policies/BUILD.gn \
  components/resources/BUILD.gn \
  components/resources/safe_browsing_resources.grdp \
  chrome/browser/download/BUILD.gn \
  chrome/browser/download/download_target_determiner.cc \
  chrome/browser/file_system_access/BUILD.gn \
  chrome/browser/file_system_access/chrome_file_system_access_permission_context.cc \
  chrome/browser/ui/file_system_access/BUILD.gn \
  components/download/internal/common/base_file.cc \
  net/http/transport_security_state.cc \
  chrome/browser/devtools/remote_debugging_server.cc

# Chromium's general strings that name "Google Chrome" in English -- the
# Settings search's "Go to Google Chrome help", the password and payment
# re-authentication prompts -- and their translations (LOAF-6). Here, not in
# the branding layer: settings_strings.grdp is this layer's already, and a
# file has one generator. Their translations' patches aren't kept in git:
# they're regenerated here, exactly, whenever this runs (.gitignore).
GC_STRINGS=(
  chrome/app/generated_resources.grd
  components/autofill_payments_strings.grdp
  components/autofill_strings.grdp
  components/facilitated_payments_strings.grdp
  components/password_manager_strings.grdp
)
mapfile -t GC_XTB < <(git -C "$CHROMIUM_SRC" ls-files \
  'chrome/app/resources/generated_resources_*.xtb' \
  'components/strings/components_strings_*.xtb')
# And the ones that say "Chromium" where a person sees it (LOAF-695): the
# crashed page, the page on a managed browser, the one on certificates that
# watch the network, a saved card or address removed, an extension another
# program added. The certificate warnings' own (ssl_errors_strings.grdp) are
# renamed as their page is made (LOAF-668).
CHROMIUM_STRINGS=(
  chrome/app/password_manager_ui_strings.grdp
  components/management_strings.grdp
  components/new_or_sad_tab_strings.grdp
  components/security_interstitials_strings.grdp
  extensions/strings/extensions_chromium_strings.grdp
)
mapfile -t CHROMIUM_XTB < <(git -C "$CHROMIUM_SRC" ls-files \
  'extensions/strings/extensions_strings_*.xtb')
layer_target patches/10-privacy "${GC_STRINGS[@]}" "${GC_XTB[@]}" \
  "${CHROMIUM_STRINGS[@]}" "${CHROMIUM_XTB[@]}"

# gen-doh.py anchors on ungoogled's kOff, which the baseline already carries.
grep -q "net::SecureDnsMode::kOff" "$WORK/$DOH_FILE" || {
  echo "error: ungoogled's DoH patch is not in the baseline for $DOH_FILE" >&2; exit 1; }

echo ">> DNS over HTTPS"
python3 ./scripts/lib/gen-doh.py "$WORK/$DOH_FILE" "$DOH_MODE" "$DOH_TEMPLATE"

echo ">> Settings: remove the Google services surface"
python3 ./scripts/lib/gen-degoogle-settings.py "$WORK"

# ungoogled cuts the Chrome Web Store at build time; Loafer puts the extension
# pieces back behind a per-profile choice, off until asked (LOAF-91).
echo ">> Chrome Web Store, behind a choice"
python3 ./scripts/lib/gen-webstore.py "$WORK"

echo ">> Widevine behind a choice: the component updater's one opening (LOAF-8)"
python3 ./scripts/lib/gen-widevine.py "$WORK"

echo ">> Private windows: \"New private window\" (LOAF-140)"
python3 ./scripts/lib/gen-private-window.py "$WORK"

# Where an ungoogled patch removes something upstream still calls, and Google
# services newer than its patches (the PDF viewer's Save to Drive, LOAF-259).
echo ">> Gaps in ungoogled's own patches"
python3 ./scripts/lib/gen-ungoogled-fixes.py "$WORK"

# Secure DNS keeps an address when the other address query gets a server
# failure, as glibc does: Quad9 SERVFAILs *.plex.direct's AAAA (LOAF-360).
echo ">> DNS: one address query's server failure"
python3 ./scripts/lib/gen-dns-address-failure.py "$WORK"

# Names only the local network's DNS knows skip secure DNS (LOAF-412): a list
# in Local State, handed to the network service's host resolver.
echo ">> DNS: names that skip secure DNS"
python3 ./scripts/lib/gen-dns-exceptions.py "$WORK"

# A site allowed the location: Google was sent the wifi networks nearby, and
# refused, as Loafer has no key (LOAF-630).
echo ">> Location: never asked of Google"
python3 ./scripts/lib/gen-location.py "$WORK"

# What Loafer itself asks of Google is refused in the network service, but for
# a short list (LOAF-633).
echo ">> Google: only what was switched on"
python3 ./scripts/lib/gen-google-guard.py "$WORK"

# Mozilla's list of cancelled certificates (LOAF-614).
echo ">> cancelled certificates: Mozilla's list"
python3 ./scripts/lib/gen-crlite.py "$WORK"

# A program asks before it is kept, and Windows' mark is back on what was
# downloaded, without the address (LOAF-671). The https-only list stays for a
# year (LOAF-672).
echo ">> downloads: programs ask, Windows' mark; the https-only list's year"
python3 ./scripts/lib/gen-downloads.py "$WORK"

# A program that debugs Loafer gets every login of the profile: not the
# everyday one (LOAF-697).
echo ">> remote debugging: not on the everyday profile"
python3 ./scripts/lib/gen-remote-debugging.py "$WORK" "$PRODUCT_NAME_LOWER"

# After every other edit to these files: only a message whose English changes
# by exactly "Google Chrome" -> the product keeps its translations.
echo ">> \"Google Chrome\" in Chromium's general strings: $PRODUCT_NAME (LOAF-6)"
python3 ./scripts/lib/gen-translations.py --word "Google Chrome" \
  --rewrite chrome/app/settings_strings.grdp "${GC_STRINGS[@]}" -- \
  "$BASE" "$WORK" "$CHROMIUM_SRC" "$PRODUCT_NAME" \
  chrome/app/generated_resources.grd components/components_strings.grd
echo ">> \"Chromium\" where a person sees it: $PRODUCT_NAME (LOAF-695)"
python3 ./scripts/lib/gen-translations.py \
  --rewrite "${CHROMIUM_STRINGS[@]}" components/autofill_payments_strings.grdp \
  components/autofill_strings.grdp components/password_manager_strings.grdp -- \
  "$BASE" "$WORK" "$CHROMIUM_SRC" "$PRODUCT_NAME" \
  chrome/app/generated_resources.grd components/components_strings.grd \
  extensions/strings/extensions_strings.grd

layer_save
layer_sync
