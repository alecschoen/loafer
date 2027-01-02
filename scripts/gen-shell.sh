#!/usr/bin/env bash
# Generate the Loafer shell registration patches (patches/20-ui): the edits to
# files Chromium already has that wire in our WebUI sidebar, Mojo binders,
# resources and (phase C) the SpacesService. New files ship via overrides/.
#
# Baseline reconstruction and the guarded tree sync come from
# scripts/lib/gen-layer.sh: most of these files are ALSO edited by ungoogled,
# so they are diffed against the post-ungoogled state, never HEAD, and the
# tree is only written where content changes (docs/patching.md).
#
# Linux-only files (the frame's *_linux.cc, Wayland's ozone host, Linux's
# font fallback) are gen-linux.sh's, in patches/30-linux.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./config.sh
source ./scripts/lib/gen-layer.sh
layer_init "$@"

layer_target patches/20-ui \
  chrome/browser/ui/webui/BUILD.gn \
  chrome/browser/BUILD.gn \
  chrome/browser/resources/BUILD.gn \
  chrome/browser/ui/webui/chrome_web_ui_configs.cc \
  chrome/browser/ui/webui/chrome_web_ui_controller_factory.cc \
  chrome/browser/chrome_browser_interface_binders_webui.cc \
  tools/metrics/histograms/metadata/page/histograms.xml \
  tools/gritsettings/resource_ids.spec \
  chrome/browser/prefs/browser_prefs.cc \
  chrome/browser/profiles/chrome_browser_main_extra_parts_profiles.cc \
  chrome/browser/ui/browser_tabrestore.cc \
  chrome/browser/ui/browser_live_tab_context.cc \
  chrome/browser/ui/navigator/browser_navigator.cc \
  chrome/browser/resource_coordinator/tab_lifecycle_unit.cc \
  components/download/public/common/download_url_parameters.h \
  content/browser/download/download_manager_impl.cc \
  chrome/browser/ui/BUILD.gn \
  chrome/browser/sessions/session_service_base.cc \
  chrome/browser/browsing_data/chrome_browsing_data_remover_delegate.cc \
  chrome/browser/ui/browser.cc \
  chrome/browser/ui/browser_tabstrip.cc \
  chrome/browser/spellchecker/spellcheck_hunspell_dictionary.cc \
  chrome/browser/spellchecker/BUILD.gn \
  chrome/tools/convert_dict/BUILD.gn \
  chrome/browser/ui/browser_view_prefs.cc \
  chrome/browser/ui/views/frame/layout/browser_view_tabbed_layout_impl.cc \
  chrome/browser/ui/views/frame/layout/browser_view_popup_layout_impl.cc \
  chrome/app/chrome_command_ids.h \
  chrome/browser/ui/accelerator_table.cc \
  chrome/browser/ui/views/renderer_context_menu/render_view_context_menu_views.cc \
  chrome/browser/ui/views/frame/system_menu_model_builder.cc \
  chrome/browser/ui/browser_command_controller.cc \
  chrome/browser/ui/chrome_pages.cc \
  chrome/browser/renderer_context_menu/render_view_context_menu.cc \
  chrome/browser/renderer_context_menu/link_to_text_menu_observer.cc \
  chrome/browser/ui/webui/history_clusters/history_clusters_handler.cc \
  chrome/common/extensions/api/_api_features.json \
  extensions/common/api/_api_features.json \
  chrome/browser/ui/views/download/bubble/download_toolbar_ui_controller.cc \
  chrome/browser/ui/views/frame/browser_view.h \
  chrome/browser/ui/views/frame/browser_view.cc \
  chrome/browser/ui/webui/settings/BUILD.gn \
  chrome/browser/ui/webui/settings/settings_ui.cc \
  chrome/browser/ui/webui/settings/settings_localized_strings_provider.cc \
  chrome/browser/ui/window_feature_controller/window_feature_controller.cc \
  chrome/browser/ui/startup/default_browser_prompt/default_browser_prompt.cc \
  chrome/browser/ui/startup/startup_tab_provider.cc \
  chrome/browser/ui/startup/startup_browser_creator_impl.cc \
  chrome/browser/prefs/session_startup_pref.cc \
  chrome/browser/sessions/session_common_utils.cc \
  chrome/browser/sessions/session_restore.cc \
  chrome/browser/ui/startup/startup_browser_creator.cc \
  chrome/browser/ui/views/toolbar/browser_app_menu_button.h \
  chrome/browser/ui/views/toolbar/browser_app_menu_button.cc \
  chrome/browser/ui/views/extensions/extensions_toolbar_desktop.cc \
  chrome/browser/ui/views/extensions/extension_action_delegate_desktop.cc \
  chrome/browser/extensions/api/extension_action/extension_action_api.cc \
  ui/native_theme/features/native_theme_features.cc \
  chrome/browser/ui/color/chrome_color_mixers.cc \
  chrome/browser/ui/color/BUILD.gn \
  third_party/blink/public/common/web_preferences/web_preferences.h \
  third_party/blink/public/mojom/webpreferences/web_preferences.mojom \
  third_party/blink/public/common/web_preferences/web_preferences_mojom_traits.h \
  third_party/blink/common/web_preferences/web_preferences_mojom_traits.cc \
  third_party/blink/renderer/core/exported/web_view_impl.cc \
  third_party/blink/renderer/core/dom/node.cc \
  chrome/browser/chrome_content_browser_client.cc \
  chrome/browser/ui/tabs/tab_features.cc \
  chrome/browser/ui/toasts/api/toast_id.h \
  chrome/browser/ui/toasts/api/toast_id.cc \
  chrome/browser/ui/toasts/toast_service.cc \
  chrome/browser/chrome_browser_main.cc \
  chrome/browser/ssl/https_only_mode_tab_helper.cc \
  components/webui/flags/resources/flags.html \
  components/webui/flags/resources/app.css \
  components/webui/flags/resources/experiment.css \
  components/webui/version/resources/about_version.html \
  components/webui/version/resources/about_version.css \
  components/webui/version/resources/about_version.ts \
  chrome/browser/resources/about_sys/about_sys.html \
  chrome/browser/resources/about_sys/app.css \
  chrome/browser/resources/key_value_pair_viewer_shared/key_value_pair_viewer.css \
  chrome/browser/resources/key_value_pair_viewer_shared/key_value_pair_entry.css \
  chrome/browser/resources/app_home/app_home.html \
  chrome/browser/resources/app_home/app_home_empty_page.css \
  chrome/browser/resources/inspect/inspect.html \
  components/policy/resources/webui/policy.html \
  components/policy/resources/webui/policy_shared_vars.css \
  chrome/browser/ui/webui/about/about_ui.cc \
  components/security_interstitials/core/common/resources/interstitial_core.css \
  components/security_interstitials/content/security_interstitial_page.cc \
  components/security_interstitials/core/ssl_error_ui.cc \
  components/security_interstitials/core/browser/resources/interstitial_large.js \
  components/security_interstitials/core/browser/resources/interstitial_ssl.css \
  components/security_interstitials/core/browser/resources/interstitial_enterpriseblock.css \
  components/security_interstitials/core/browser/resources/interstitial_badclock.css \
  components/security_interstitials/core/browser/resources/interstitial_captiveportal.css \
  components/security_interstitials/core/browser/resources/interstitial_lookalikeurl.css \
  components/security_interstitials/core/browser/resources/interstitial_managedprofilerequired.css \
  chrome/app/vector_icons/crashed_tab_old.icon \
  chrome/app/vector_icons/sad_tab.icon \
  chrome/browser/ui/views/sad_tab_view.cc \
  chrome/browser/ui/views/extensions/extension_popup.cc \
  chrome/browser/ui/views/extensions/extension_popup.h \
  chrome/browser/ui/prefs/pref_watcher.cc \
  chrome/browser/ui/views/frame/layout/browser_view_layout_delegate_impl.cc \
  chrome/browser/ui/browser_commands.cc \
  chrome/browser/ui/toasts/toast_view.cc \
  chrome/browser/ui/toasts/toast_view.h \
  chrome/browser/ui/toasts/toast_controller.cc \
  chrome/browser/ui/unload_controller.cc \
  chrome/browser/ui/views/bubble_anchor_util_views.cc \
  chrome/browser/external_protocol/external_protocol_handler.h \
  chrome/browser/external_protocol/external_protocol_handler.cc \
  chrome/browser/ui/views/external_protocol_dialog.cc \
  components/permissions/permission_request_manager.cc \
  chrome/browser/resources/certificate_viewer/certificate_viewer.html \
  chrome/browser/resources/certificate_viewer/certificate_viewer.css \
  third_party/blink/public/mojom/BUILD.gn \
  third_party/blink/renderer/modules/encryptedmedia/navigator_request_media_key_system_access.cc \
  third_party/blink/renderer/modules/encryptedmedia/media_key_session.cc \
  chrome/browser/chrome_browser_interface_binders.cc \
  chrome/renderer/chrome_content_renderer_client.cc \
  chrome/renderer/BUILD.gn \
  chrome/common/renderer_configuration.mojom \
  chrome/browser/profiles/renderer_updater.cc \
  chrome/renderer/chrome_render_thread_observer.h \
  chrome/renderer/chrome_render_thread_observer.cc \
  third_party/blink/common/BUILD.gn \
  third_party/blink/public/common/BUILD.gn \
  third_party/blink/renderer/core/canvas_interventions/build.gni \
  third_party/blink/renderer/core/loader/document_loader.cc \
  third_party/blink/renderer/core/workers/worker_global_scope.cc \
  third_party/blink/renderer/core/html/canvas/html_canvas_element.cc \
  third_party/blink/renderer/core/html/canvas/canvas_async_blob_creator.cc \
  third_party/blink/renderer/modules/canvas/canvas2d/base_rendering_context_2d.cc \
  third_party/blink/renderer/modules/webgl/webgl_rendering_context_base.cc \
  components/permissions/request_type.h \
  components/permissions/request_type.cc \
  components/permissions/permission_uma_constants.h \
  components/permissions/permission_uma_util.cc \
  components/permissions/permission_util.cc \
  components/permissions/permission_request.h \
  components/permissions/permission_request.cc \
  chrome/browser/ui/views/permissions/permission_prompt_bubble_base_view.cc \
  chrome/browser/ui/views/permissions/permission_prompt_bubble_one_origin_view.cc \
  chrome/browser/ui/extensions/extension_action_view_model.cc \
  chrome/browser/ui/extensions/extension_dialog_utils_views.cc \
  chrome/browser/extensions/browser_extension_window_controller.cc \
  chrome/browser/ui/views/media_preview/media_view_controller_base.cc \
  chrome/browser/ui/views/global_media_controls/media_item_ui_helper.cc \
  chrome/browser/ui/views/location_bar/location_bar_view.cc \
  ui/views/controls/label.cc \
  ui/views/widget/widget.h \
  ui/views/widget/widget.cc \
  chrome/browser/ui/views/frame/layout/browser_view_layout_impl.cc \
  chrome/browser/ui/views/frame/tab_modal_dialog_host.cc \
  chrome/browser/ui/views/frame/multi_contents_view.h \
  chrome/browser/ui/views/frame/multi_contents_view.cc \
  chrome/browser/ui/views/frame/contents_container_view.cc \
  chrome/browser/ui/views/frame/multi_contents_resize_area.cc \
  chrome/browser/ui/views/frame/multi_contents_resize_area.h \
  chrome/browser/ui/views/frame/multi_contents_drop_target_view.cc \
  chrome/browser/devtools/devtools_ui_controller.cc \
  chrome/browser/devtools/devtools_window.cc \
  third_party/devtools-frontend/src/front_end/ui/legacy/rootView.css \
  third_party/devtools-frontend/src/front_end/ui/legacy/inspectorCommon.css \
  third_party/devtools-frontend/src/front_end/ui/legacy/splitWidget.css \
  third_party/devtools-frontend/src/front_end/ui/legacy/tabbedPane.css \
  third_party/devtools-frontend/src/front_end/ui/legacy/TabbedPane.ts \
  third_party/devtools-frontend/src/front_end/ui/legacy/statusBar.css \
  third_party/devtools-frontend/src/front_end/ui/components/icon_button/iconButton.css \
  third_party/devtools-frontend/src/front_end/ui/legacy/InspectorView.ts \
  third_party/devtools-frontend/src/front_end/panels/emulation/inspectedPagePlaceholder.css \
  third_party/devtools-frontend/src/front_end/panels/emulation/deviceModeView.css \
  third_party/devtools-frontend/src/front_end/panels/emulation/AdvancedApp.ts \
  third_party/devtools-frontend/src/front_end/panels/elements/ElementsPanel.ts \
  chrome/browser/ui/tabs/features.cc \
  third_party/blink/renderer/platform/runtime_enabled_features.json5 \
  components/content_settings/core/browser/content_settings_registry.cc \
  media/base/media_switches.cc \
  chrome/browser/picture_in_picture/auto_picture_in_picture_tab_helper.cc \
  chrome/browser/picture_in_picture/auto_picture_in_picture_tab_helper.h \
  chrome/browser/picture_in_picture/auto_pip_setting_helper.cc \
  chrome/browser/picture_in_picture/auto_pip_setting_helper.h \
  chrome/browser/picture_in_picture/picture_in_picture_window_manager.cc \
  chrome/browser/picture_in_picture/picture_in_picture_occlusion_tracker.cc \
  chrome/browser/ui/views/overlay/constants.h \
  chrome/browser/ui/views/overlay/overlay_window_image_button.cc \
  chrome/browser/ui/views/overlay/playback_image_button.cc \
  chrome/browser/ui/views/overlay/close_image_button.cc \
  chrome/browser/ui/views/overlay/back_to_tab_button.cc \
  chrome/browser/ui/views/overlay/minimize_button.cc \
  chrome/browser/ui/views/overlay/video_overlay_window_views.cc \
  chrome/browser/ui/tabs/back_to_opener/back_to_opener_controller.h \
  chrome/browser/ui/tabs/back_to_opener/back_to_opener_controller.cc \
  content/public/browser/web_contents_delegate.h \
  content/public/browser/web_contents_delegate.cc \
  content/browser/web_contents/web_contents_impl.cc \
  content/browser/web_contents/aura/gesture_nav_simple.cc \
  content/browser/BUILD.gn \
  content/public/browser/BUILD.gn \
  content/browser/renderer_host/navigation_request.cc \
  content/browser/preloading/preconnect/preconnect_manager_impl.cc \
  content/browser/preloading/prefetch/prefetch_service.cc \
  content/browser/loader/navigation_early_hints_manager.cc \
  content/browser/file_system_access/file_system_access_safe_move_helper.cc \
  content/browser/notifications/notification_id_generator.h \
  content/browser/notifications/notification_id_generator.cc \
  content/browser/notifications/notification_event_dispatcher_impl.cc \
  content/browser/notifications/devtools_event_logging.cc \
  content/browser/storage_partition_impl.cc \
  chrome/browser/notifications/persistent_notification_handler.cc \
  chrome/browser/notifications/non_persistent_notification_handler.cc \
  content/browser/web_contents/web_contents_view_aura.h \
  content/browser/web_contents/web_contents_view_aura.cc \
  content/browser/renderer_host/overscroll_controller.cc \
  content/browser/renderer_host/overscroll_controller_delegate.h \
  content/browser/renderer_host/overscroll_controller_delegate.cc \
  ui/events/base_event_utils.h \
  ui/events/base_event_utils.cc \
  ui/aura/window_event_dispatcher.cc \
  chrome/browser/ui/browser_web_contents_delegate/browser_web_contents_delegate.h \
  chrome/browser/ui/browser_web_contents_delegate/browser_web_contents_delegate.cc \
  chrome/browser/ui/browser_web_contents_delegate/BUILD.gn \
  components/soda/soda_installer.cc \
  chrome/browser/ui/ui_features.cc \
  chrome/browser/ui/webui/settings/import_data_handler.cc \
  chrome/browser/ui/webui/theme_source.cc \
  chrome/browser/resources/settings/settings_page/settings_subpage.css \
  chrome/browser/ui/views/autofill/popup/popup_base_view.cc \
  ui/views/bubble/bubble_border.cc \
  chrome/browser/ui/views/bubble/webui_bubble_dialog_view.h \
  chrome/browser/ui/views/bubble/webui_bubble_dialog_view.cc \
  chrome/browser/ui/webui/top_chrome/webui_contents_wrapper.h \
  chrome/browser/ui/webui/top_chrome/webui_contents_wrapper.cc \
  chrome/browser/ui/views/frame/shadow_frame_view.h \
  chrome/browser/ui/views/frame/shadow_frame_view.cc \
  chrome/browser/resources/print_preview/print_preview.html \
  chrome/browser/resources/print_preview/ui/print_preview_vars.css \
  chrome/browser/resources/print_preview/ui/sidebar.css \
  chrome/browser/resources/print_preview/ui/header.css \
  chrome/browser/resources/print_preview/ui/button_strip.css \
  chrome/browser/resources/pdf/index.html \
  chrome/browser/resources/pdf/elements/shared_vars.css \
  chrome/browser/resources/pdf/pdf_viewer.css \
  chrome/browser/resources/pdf/elements/viewer_toolbar.css \
  chrome/browser/resources/pdf/elements/viewer_page_selector.css \
  chrome/browser/resources/pdf/pdf_viewer.ts \
  chrome/browser/resources/pdf/elements/viewer_thumbnail.css \
  chrome/browser/resources/pdf/elements/viewer_toolbar.html \
  chrome/browser/resources/pdf/elements/viewer_pdf_sidenav.css \
  chrome/browser/resources/pdf/elements/viewer_thumbnail_bar.css \
  chrome/browser/ui/views/constrained_web_dialog_delegate_views.cc \
  chrome/browser/printing/print_preview_dialog_controller.cc \
  chrome/browser/resources/print_preview/ui/settings_section.css \
  chrome/browser/resources/print_preview/ui/print_preview_shared.css \
  chrome/browser/resources/print_preview/ui/preview_area.css \
  chrome/browser/resources/print_preview/ui/app.css \
  pdf/pdfium/pdfium_engine.cc \
  pdf/paint_manager.cc \
  components/pdf/browser/plugin_response_writer.cc \
  chrome/browser/resources/pdf/index_print.html \
  chrome/browser/resources/pdf/pdf_viewer_print.ts \
  components/error_page/common/localized_error.cc \
  components/neterror/resources/neterror.ts \
  components/neterror/resources/neterror.css \
  chrome/renderer/net/net_error_page_controller.h \
  chrome/renderer/net/net_error_page_controller.cc \
  chrome/renderer/net/net_error_helper_core.h \
  chrome/renderer/net/net_error_helper_core.cc \
  chrome/renderer/net/net_error_helper.h \
  chrome/renderer/net/net_error_helper.cc \
  chrome/common/net/net_error_page_support.mojom \
  chrome/browser/net/net_error_tab_helper.h \
  chrome/browser/net/net_error_tab_helper.cc \
  chrome/browser/net/BUILD.gn \
  chrome/browser/performance_manager/policies/background_tab_loading_policy.cc \
  components/performance_manager/features.cc \
  ui/webui/resources/BUILD.gn \
  ui/webui/resources/css/BUILD.gn \
  ui/webui/resources/js/BUILD.gn \
  ui/webui/resources/css/text_defaults_md.css \
  ui/base/webui/web_ui_util.h \
  ui/gfx/platform_font_skia.h \
  ui/gfx/platform_font_skia.cc \
  ui/gfx/render_text_harfbuzz.cc \
  ui/views/controls/menu/menu_config.cc \
  chrome/browser/ui/views/chrome_typography_provider.cc \
  components/ui_devtools/views/view_element.cc \
  ui/base/webui/web_ui_util.cc \
  components/user_data_importer/common/importer_type.h \
  chrome/common/importer/profile_import_process_param_traits_macros.h \
  chrome/browser/importer/importer_uma.cc \
  chrome/browser/importer/importer_list.cc \
  chrome/browser/importer/BUILD.gn \
  chrome/utility/importer/importer_creator.cc \
  chrome/utility/BUILD.gn

# The product:// scheme's URL handler, in a file this layer owns (see
# gen-branding.sh, which installs the scheme itself).
echo ">> $PRODUCT_NAME_LOWER:// URL handler"
python3 ./scripts/lib/gen-scheme.py \
  - "$WORK/chrome/browser/chrome_content_browser_client.cc" \
  "$PRODUCT_NAME_LOWER" "$PRODUCT_NAME"

echo ">> registrations"
python3 ./scripts/lib/gen-shell.py "$WORK"

echo ">> split view in Loafer's framing (LOAF-112)"
python3 ./scripts/lib/gen-split-view.py "$WORK"

echo ">> picture-in-picture: on a switch, its look, its shape kept (LOAF-116)"
python3 ./scripts/lib/gen-pip.py "$WORK"

echo ">> back on a tab opened from a link returns to its opener (LOAF-184)"
python3 ./scripts/lib/gen-back-to-opener.py "$WORK"

echo ">> the touchpad swipe slides the page, the previous one's picture underneath (LOAF-345)"
python3 ./scripts/lib/gen-swipe-nav.py "$WORK"

echo ">> Windows' mark on a file a page saves (LOAF-671)"
python3 ./scripts/lib/gen-saved-file-mark.py "$WORK"

echo ">> Widevine's prompts: the site asks, Loafer offers (LOAF-8)"
python3 ./scripts/lib/gen-widevine-prompt.py "$WORK"

echo ">> links for other apps leave no empty window (LOAF-550)"
python3 ./scripts/lib/gen-app-links.py "$WORK"

echo ">> the ad blocker hides what's left of ads (LOAF-383)"
python3 ./scripts/lib/gen-adblock-cosmetic.py "$WORK"

echo ">> loafer:// pages that crash or are dead don't open in a tab (LOAF-302); no connection ahead to a site with a warning (LOAF-694)"
python3 ./scripts/lib/gen-blocked-pages.py "$WORK"

echo ">> harder to recognise: a picture read back is a little different on every site (LOAF-629)"
python3 ./scripts/lib/gen-picture-noise.py "$WORK"

echo ">> notifications in a space with its own logins; a worker's page in its own space (LOAF-696)"
python3 ./scripts/lib/gen-space-notifications.py "$WORK"

echo ">> Chrome and its family in Chromium's importer (LOAF-527)"
python3 ./scripts/lib/gen-chromium-import.py "$WORK"

echo ">> no Ask-before-HTTP dialog over a real error page (LOAF-305)"
python3 ./scripts/lib/gen-https-dialog.py "$WORK"

echo ">> retry without private DNS, from the error page (LOAF-9)"
python3 ./scripts/lib/gen-dns-retry.py "$WORK"

echo ">> the error page, warnings and the crashed page in Loafer's look (LOAF-304, LOAF-306)"
python3 ./scripts/lib/gen-error-page.py "$WORK"

echo ">> after a restart, tabs load only when opened, when asked to (LOAF-233); popups load at full priority (LOAF-575)"
python3 ./scripts/lib/gen-memory.py "$WORK"

echo ">> Chromium's WebUI pages tinted with the space (LOAF-253)"
python3 ./scripts/lib/gen-webui-colors.py "$WORK"

echo ">> the interface font in Chromium's WebUI too, and the motion timings (LOAF-326, LOAF-331)"
python3 ./scripts/lib/gen-ui-font.py "$WORK"

echo ">> the interface font in native views too, never shown to web pages (LOAF-330)"
python3 ./scripts/lib/gen-native-font.py "$WORK"

echo ">> loafer://version in Loafer's look (LOAF-308)"
python3 ./scripts/lib/gen-version-page.py "$WORK"

echo ">> docked DevTools on the window, its panels cards, one chip (LOAF-292)"
python3 ./scripts/lib/gen-devtools.py "$WORK"

echo ">> print preview and the PDF viewer in the space's colours (LOAF-247)"
python3 ./scripts/lib/gen-pdf-print-colors.py "$WORK"

echo ">> no crash quitting with an autofill drop-down open (LOAF-254)"
python3 ./scripts/lib/gen-autofill-popup-quit.py "$WORK"

echo ">> bubbles: outlines in their window's colours, the bar following its window, Esc to its page (LOAF-181, LOAF-258, LOAF-347)"
python3 ./scripts/lib/gen-bubbles.py "$WORK"

layer_save
layer_sync
