#!/usr/bin/env python3
"""Notifications in a space with logins of its own, and where a site's worker
opens a page (LOAF-696).

  gen-space-notifications.py <chromium work tree>

Such a space's pages are in a storage partition of their own (space_storage.h),
which Chromium doesn't expect to show notifications: it refuses them there, and
looks for a pressed one's data and worker in the default partition only. Here:

  - permission_util.cc: a space's own storage isn't refused. Guests, isolated
    apps and every other partition still are; so is Android, whose Java side
    reads a notification's id its own way.
  - notification_id_generator.{h,cc}: the id of a notification from such a
    storage names it (loafer_space_storage.h). The id is the one thing that
    goes the whole way -- the database, Linux's and Windows' bridges, Windows'
    launch id after a restart, the page's listeners -- so the same site's
    notifications with the same tag are two in two storages.
  - storage_partition_impl.cc: each partition's ids get its mark.
  - notification_event_dispatcher_impl.cc, devtools_event_logging.cc: a press
    or a close goes to the partition the id names.
  - persistent_notification_handler.cc: one whose storage was deleted with its
    space's profile is closed, its storage not made anew.
  - chrome_content_browser_client.cc, non_persistent_notification_handler.cc:
    a page the worker opens, or a press opens once the page is gone, opens in
    a space with the same storage, not the one on screen (AimAtStorage).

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
        sys.exit("usage: gen-space-notifications.py <chromium_src_root>")
    root = sys.argv[1]
    include = '#include "content/public/browser/loafer_space_storage.h"\n'
    storage_include = '#include "chrome/browser/ui/loafer/spaces/space_storage.h"\n'

    edit(root + "/content/public/browser/BUILD.gn",
         '    "loafer_connect_ahead.h",\n',
         '    "loafer_connect_ahead.h",\n'
         '    "loafer_space_storage.cc",  # Loafer (LOAF-696)\n'
         '    "loafer_space_storage.h",\n',
         "content/public BUILD.gn: loafer_space_storage")

    # The refusal.
    util = root + "/components/permissions/permission_util.cc"
    edit(util,
         '#include "content/public/browser/browser_context.h"\n',
         '#include "content/public/browser/browser_context.h"\n' + include,
         "permission_util.cc: include")
    edit(util,
         '#include "content/public/browser/render_process_host.h"\n',
         '#include "content/public/browser/render_process_host.h"\n'
         '#include "content/public/browser/storage_partition.h"\n'
         '#include "content/public/browser/storage_partition_config.h"\n',
         "permission_util.cc: partition includes")
    edit(util,
         "              requesting_origin);\n"
         "      return requesting_home_partition !=\n"
         "             render_process_host->GetStoragePartition();\n",
         "              requesting_origin);\n"
         "#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n"
         "      // Loafer (LOAF-696): a web site is at home in a space's own storage\n"
         "      // too. Not one that has a partition of its own, nor a guest.\n"
         "      if (!render_process_host->IsForGuestsOnly() &&\n"
         "          content::IsLoaferSpaceStorage(\n"
         "              render_process_host->GetStoragePartition()->GetConfig()) &&\n"
         "          requesting_home_partition->GetConfig().is_default()) {\n"
         "        return false;\n"
         "      }\n"
         "#endif\n"
         "      return requesting_home_partition !=\n"
         "             render_process_host->GetStoragePartition();\n",
         "permission_util.cc: a space's own storage")

    # The mark in the ids.
    notes = root + "/content/browser/notifications/"
    gen = notes + "notification_id_generator."
    edit(gen + "h",
         "  // Returns whether |notification_id| belongs to a persistent notification.\n",
         "  // Loafer (LOAF-696): what every id made here carries behind its first\n"
         "  // letter (LoaferNotificationMark()).\n"
         "  void set_loafer_mark(const std::string& mark) { loafer_mark_ = mark; }\n"
         "\n"
         "  // Returns whether |notification_id| belongs to a persistent notification.\n",
         "id generator: the mark's setter")
    edit(gen + "h",
         "      const url::Origin& origin,\n"
         "      const std::string& token) const;\n",
         "      const url::Origin& origin,\n"
         "      const std::string& token) const;\n"
         "\n"
         " private:\n"
         "  std::string loafer_mark_;  // Loafer (LOAF-696)\n",
         "id generator: the mark")
    edit(gen + "cc",
         "    stream << kNotificationShownByBrowserFlag;\n",
         "    stream << kNotificationShownByBrowserFlag;\n"
         "\n"
         "  stream << loafer_mark_;  // Loafer (LOAF-696)\n",
         "id generator: a persistent one's")
    edit(gen + "cc",
         '      "%c%c%s%c%s", kNonPersistentNotificationPrefix, kNotificationTagSeparator,\n'
         "      origin.Serialize().c_str(), kNotificationTagSeparator, token.c_str());\n",
         '      "%c%s%c%s%c%s", kNonPersistentNotificationPrefix,\n'
         "      loafer_mark_.c_str(),  // Loafer (LOAF-696)\n"
         "      kNotificationTagSeparator, origin.Serialize().c_str(),\n"
         "      kNotificationTagSeparator, token.c_str());\n",
         "id generator: a page's own")
    part = root + "/content/browser/storage_partition_impl.cc"
    edit(part,
         '#include "content/public/browser/login_delegate.h"\n',
         include + '#include "content/public/browser/login_delegate.h"\n',
         "storage_partition_impl.cc: include")
    edit(part,
         "  platform_notification_context_->Initialize();\n",
         "  // Loafer (LOAF-696): ids from a space's own storage say so.\n"
         "  platform_notification_context_->notification_id_generator()\n"
         "      ->set_loafer_mark(LoaferNotificationMark(config_));\n"
         "  platform_notification_context_->Initialize();\n",
         "storage_partition_impl.cc: the partition's mark")

    # The way back.
    disp = notes + "notification_event_dispatcher_impl.cc"
    edit(disp,
         '#include "content/public/browser/render_frame_host.h"\n',
         include + '#include "content/public/browser/render_frame_host.h"\n',
         "dispatcher: include")
    edit(disp,
         "  StoragePartition* partition =\n"
         "      browser_context->GetStoragePartitionForUrl(origin);\n",
         "  // Loafer (LOAF-696): the partition it was shown from.\n"
         "  StoragePartition* partition = LoaferPartitionOfNotification(\n"
         "      browser_context, notification_id, origin);\n",
         "dispatcher: the notification's partition")
    dev = notes + "devtools_event_logging.cc"
    edit(dev,
         '#include "content/public/browser/notification_database_data.h"\n',
         include + '#include "content/public/browser/notification_database_data.h"\n',
         "devtools log: include")
    edit(dev,
         "    BrowserContext* browser_context,\n"
         "    const GURL& origin) {\n"
         "  auto* storage_partition = browser_context->GetStoragePartitionForUrl(origin);\n",
         "    BrowserContext* browser_context,\n"
         "    const std::string& notification_id,\n"
         "    const GURL& origin) {\n"
         "  // Loafer (LOAF-696): the partition it was shown from.\n"
         "  auto* storage_partition = LoaferPartitionOfNotification(\n"
         "      browser_context, notification_id, origin);\n",
         "devtools log: the notification's partition")
    edit(dev,
         "  auto* devtools_context = GetDevToolsContext(browser_context, data.origin);\n",
         "  auto* devtools_context = GetDevToolsContext(\n"
         "      browser_context, data.notification_id, data.origin);\n",
         "devtools log: a notification's")
    edit(dev,
         "  return GetDevToolsContext(browser_context, origin) != nullptr;\n",
         "  return GetDevToolsContext(browser_context, std::string(), origin) != nullptr;\n",
         "devtools log: a site's")

    # A deleted profile's.
    chrome = root + "/chrome/browser/notifications/"
    pers = chrome + "persistent_notification_handler.cc"
    edit(pers,
         "#if BUILDFLAG(IS_ANDROID)\n"
         '#include "chrome/browser/safe_browsing/android/notification_content_detection_manager_android.h"\n'
         "#endif  // BUILDFLAG(IS_ANDROID)\n",
         "#if BUILDFLAG(IS_ANDROID)\n"
         '#include "chrome/browser/safe_browsing/android/notification_content_detection_manager_android.h"\n'
         "#else  // Loafer (LOAF-696)\n" + storage_include +
         "#endif  // BUILDFLAG(IS_ANDROID)\n",
         "persistent handler: include")
    edit(pers,
         "      service && service->WasClosedProgrammatically(notification_id)) {\n"
         "    std::move(completed_closure).Run();\n"
         "    return;\n"
         "  }\n",
         "      service && service->WasClosedProgrammatically(notification_id)) {\n"
         "    std::move(completed_closure).Run();\n"
         "    return;\n"
         "  }\n"
         "\n"
         "#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n"
         "  // Loafer (LOAF-696): its space's profile is deleted, its worker with it.\n"
         "  if (loafer::NotificationStorageGone(profile, notification_id)) {\n"
         "    std::move(completed_closure).Run();\n"
         "    return;\n"
         "  }\n"
         "#endif\n",
         "persistent handler: a deleted profile's, closed")
    edit(pers,
         "  NotificationMetricsLogger* metrics_logger =\n"
         "      NotificationMetricsLoggerFactory::GetForBrowserContext(profile);\n"
         "\n"
         "#if BUILDFLAG(ENABLE_BACKGROUND_MODE)\n"
         "  click_event_keep_alive_state_.AddKeepAlive(profile);\n",
         "#if !BUILDFLAG(IS_ANDROID)  // desktop for now (LOAF-426)\n"
         "  // Loafer (LOAF-696): its space's profile is deleted, its worker with it.\n"
         "  if (loafer::NotificationStorageGone(profile, notification_id)) {\n"
         "    PlatformNotificationServiceFactory::GetForProfile(profile)\n"
         "        ->ClosePersistentNotification(notification_id);\n"
         "    std::move(completed_closure).Run();\n"
         "    return;\n"
         "  }\n"
         "#endif\n"
         "\n"
         "  NotificationMetricsLogger* metrics_logger =\n"
         "      NotificationMetricsLoggerFactory::GetForBrowserContext(profile);\n"
         "\n"
         "#if BUILDFLAG(ENABLE_BACKGROUND_MODE)\n"
         "  click_event_keep_alive_state_.AddKeepAlive(profile);\n",
         "persistent handler: a deleted profile's, pressed")

    # Where a page opens.
    ccbc = root + "/chrome/browser/chrome_content_browser_client.cc"
    edit(ccbc,
         "  nav_params.FillNavigateParamsFromOpenURLParams(params);\n"
         "\n"
         "  Navigate(&nav_params);\n"
         "  std::move(callback).Run(nav_params.navigated_or_inserted_contents);\n",
         "  nav_params.FillNavigateParamsFromOpenURLParams(params);\n"
         "\n"
         "  // Loafer (LOAF-696): in a space with the worker's own logins, or not at\n"
         "  // all.\n"
         "  if (!loafer::AimAtStorage(\n"
         "          nav_params,\n"
         "          browser_context->GetStoragePartition(site_instance)->GetConfig(),\n"
         "          params.initiator_origin ? params.initiator_origin->GetURL()\n"
         "                                  : GURL())) {\n"
         "    std::move(callback).Run(nullptr);\n"
         "    return;\n"
         "  }\n"
         "  Navigate(&nav_params);\n"
         "  std::move(callback).Run(nav_params.navigated_or_inserted_contents);\n",
         "chrome_content_browser_client.cc: where a worker's page opens")
    nonp = chrome + "non_persistent_notification_handler.cc"
    edit(nonp,
         '#include "chrome/browser/ui/navigator/browser_navigator.h"\n',
         storage_include +
         '#include "chrome/browser/ui/navigator/browser_navigator.h"\n',
         "non-persistent handler: include")
    edit(nonp,
         "    params.window_action = NavigateParams::WindowAction::kShowWindow;\n"
         "    Navigate(&params);\n",
         "    params.window_action = NavigateParams::WindowAction::kShowWindow;\n"
         "    // Loafer (LOAF-696): in a space with the page's own logins, or not at\n"
         "    // all.\n"
         "    if (loafer::AimAtStorage(\n"
         "            params, loafer::StorageOfNotification(profile, notification_id),\n"
         "            origin)) {\n"
         "      Navigate(&params);\n"
         "    }\n",
         "non-persistent handler: where a press opens the site")


if __name__ == "__main__":
    main()
