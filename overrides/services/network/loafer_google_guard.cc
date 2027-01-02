// Copyright 2026 The Loafer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "services/network/loafer_google_guard.h"

#include <algorithm>
#include <string>

#include "base/logging.h"
#include "base/strings/string_util.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"
#include "net/traffic_annotation/network_traffic_annotation.h"
#include "services/network/public/cpp/resource_request.h"
#include "services/network/public/mojom/fetch_api.mojom-shared.h"
#include "url/gurl.h"
#include "url/origin.h"
#include "url/url_constants.h"

namespace network {

namespace {

// Google's domains besides google.<country> and its own top-level ones.
constexpr std::string_view kGoogleDomains[] = {
    "1e100.net",
    "android.com",
    "appspot.com",
    "chrome.com",
    "chromium.org",
    "crbug.com",
    "doubleclick.com",
    "doubleclick.net",
    "g.co",
    "ggpht.com",
    "goo.gl",
    "google-analytics.com",
    "googleadservices.com",
    "googleapis.com",
    "googlesource.com",
    "googlesyndication.com",
    "googletagmanager.com",
    "googleusercontent.com",
    "googlevideo.com",
    "googlezip.net",
    "gstatic.com",
    "gvt1.com",
    "gvt2.com",
    "gvt3.com",
    "recaptcha.net",
    "withgoogle.com",
    "youtu.be",
    "youtube.com",
    "ytimg.com",
};

// What may go to Google. A kind of request that isn't here is refused, one a
// later Chromium brings included. The names are Chromium's own: each is the
// first argument of the DefineNetworkTrafficAnnotation() beside the request.
constexpr net::internal::StringLiteralToHash kAllowed[] = {
    // Switched on in Settings > Privacy: the Chrome Web Store (installs and
    // updates) and Widevine. While they are off nothing makes these.
    "cws_fetch_item_snippet",
    "extension_crx_fetcher",
    "extension_manifest_fetcher",
    "loafer_extension_elsewhere_store_on",
    "update_client",
    "webstore_install_helper",
    "webstore_installer",

    // Asked for by the person: a page opened, a file saved, suggestions while
    // typing (off by default, and Google's only if it is the search engine).
    "download_bubble_retry_download",
    "download_manager_resume",
    "download_web_contents_frame",
    "downloads_api_run_async",
    "drag_download_file",
    "loafer_downloads_sheet",
    "navigation_url_loader",
    "omnibox_suggest",
    "parallel_download_job",
    "render_view_context_menu",
    "renderer_initiated_download",
    "save_file_manager",

    // A website's own, which the browser process carries out for it.
    "background_fetch_context",
    "blink_extension_resource_loader",
    "blink_fetch_later_manager",
    "blink_resource_loader",
    "certificate_verifier_url_loader",
    "devtools_cdp_network_resource",
    "early_hints_preload",
    "favicon_loader",
    "fedcm",
    "keepalive_fetch_retry",
    "network_hints_preconnect",
    "payment_manifest_downloader",
    "service_worker_navigation_preload",
    "service_worker_race_network_request",
    "service_worker_script_load",
    "service_worker_update_checker",
    "sigined_exchange_cert_fetcher",
    "speculation_rules_prefetch",
    "speculation_rules_prefetch_probe",
    "webauthn_rp_id_check",
    "websocket_stream",
    "worker_script_load",
};

// Updates of extensions that aren't from the store (LOAF-675): only over
// https. The first one is not on the list above: with the store off, an
// extension's own site can't send its update check on to Google either.
constexpr net::internal::StringLiteralToHash kHttpsOnly[] = {
    "loafer_extension_elsewhere",
    "loafer_extension_elsewhere_store_on",
};

bool IsAllowed(int32_t annotation_hash) {
  return std::ranges::any_of(kAllowed, [&](const auto& allowed) {
    return allowed.hash_value == annotation_hash;
  });
}

// Chromium's own pages: a request of theirs is the browser's.
bool IsInternalPage(const url::Origin& origin) {
  const std::string& scheme =
      origin.GetTupleOrPrecursorTupleIfOpaque().scheme();
  return scheme == "chrome" || scheme == "chrome-untrusted" ||
         scheme == "devtools";
}

}  // namespace

bool LoaferIsGoogleHost(std::string_view host) {
  while (host.ends_with('.')) {
    host.remove_suffix(1);
  }
  const std::string name = base::ToLowerASCII(host);
  // Google's own top-level domains, and google.com, google.co.uk and on.
  if (name.ends_with(".google") || name.ends_with(".goog") ||
      name.ends_with(".youtube") || name.ends_with(".gle")) {
    return true;
  }
  const std::string domain =
      net::registry_controlled_domains::GetDomainAndRegistry(
          name, net::registry_controlled_domains::EXCLUDE_PRIVATE_REGISTRIES);
  return domain.starts_with("google.") ||
         std::ranges::contains(kGoogleDomains, std::string_view(domain));
}

bool LoaferBlocksGoogle(const GURL& url, int32_t annotation_hash) {
  if (!url.has_host() || IsAllowed(annotation_hash) ||
      !LoaferIsGoogleHost(url.host())) {
    return false;
  }
  VLOG(1) << "Loafer kept a request from Google: " << url.host()
          << ", kind " << annotation_hash;
  return true;
}

bool LoaferBlocksGoogleRequest(const ResourceRequest& request,
                               const GURL& url,
                               bool from_browser,
                               int32_t annotation_hash) {
  if (from_browser && !url.SchemeIs(url::kHttpsScheme) &&
      std::ranges::any_of(kHttpsOnly, [&](const auto& kind) {
        return kind.hash_value == annotation_hash;
      })) {
    return true;
  }
  if (!url.has_host() || !LoaferIsGoogleHost(url.host())) {
    return false;
  }
  // From an internal page only a page opened from it goes through, a link of
  // the person's; no frame, picture, script or fetch in it.
  if (request.request_initiator && IsInternalPage(*request.request_initiator)) {
    if (request.destination == mojom::RequestDestination::kDocument) {
      return false;
    }
    // What the store does for its settings starts in the browser itself, and
    // names no page.
    VLOG(1) << "Loafer kept an internal page's request from Google: "
            << url.host();
    return true;
  }
  return from_browser && LoaferBlocksGoogle(url, annotation_hash);
}

}  // namespace network
