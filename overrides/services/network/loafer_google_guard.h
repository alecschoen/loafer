// Copyright 2026 The Loafer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef SERVICES_NETWORK_LOAFER_GOOGLE_GUARD_H_
#define SERVICES_NETWORK_LOAFER_GOOGLE_GUARD_H_

#include <stdint.h>

#include <string_view>

class GURL;

namespace network {

struct ResourceRequest;

// Loafer never talks to Google by itself (LOAF-633): only for what someone
// switched on, the Chrome Web Store and Widevine, and for what they or a page
// asked for. Chromium asks Google in many more places than ungoogled-chromium's
// patches close (their domain substitution catches the rest, and Loafer
// doesn't take it), and each new Chromium can bring another. So a request the
// browser makes to a Google address is refused here unless its traffic
// annotation, the name Chromium gives each kind of request, is on the list in
// the .cc. What a website loads from Google is the website's, and isn't looked
// at.

// Whether |host| is one of Google's.
bool LoaferIsGoogleHost(std::string_view host);

// A connection the browser opens to |url|, for the kind of request
// |annotation_hash| names.
bool LoaferBlocksGoogle(const GURL& url, int32_t annotation_hash);

// A request through a URLLoaderFactory, to |url|: its own or one it was
// redirected to. |from_browser| says the factory is the browser process's own.
// Chromium's internal pages count as the browser. The update of an extension
// that isn't from the Chrome Web Store is also refused when |url| isn't https.
bool LoaferBlocksGoogleRequest(const ResourceRequest& request,
                               const GURL& url,
                               bool from_browser,
                               int32_t annotation_hash);

}  // namespace network

#endif  // SERVICES_NETWORK_LOAFER_GOOGLE_GUARD_H_
