#!/usr/bin/env python3
"""A location request never goes to Google (LOAF-630).

  gen-location.py <chromium work tree>

Allowed a site's location on Linux, Chromium posts the wifi networks nearby to
www.googleapis.com/geolocation, as it does on Windows without Windows' own
location service. Loafer has no key for it, so Google refused each one: the
networks were sent for nothing. ungoogled-chromium has no patch for this; its
domain substitution covers it, which Loafer doesn't take
(scripts/vendor-ungoogled.sh).

Every such request is NetworkLocationRequest::MakeRequest's, the location by IP
address too, so it is stopped there and not in the callers. It answers as it
did when Google refused, POSITION_UNAVAILABLE with upstream's own words: a site
sees nothing of Loafer's in it. The answer is posted, never run inside
MakeRequest, as its callers expect the network's delay.

LocationProviderManager doesn't start the network provider either: it says
POSITION_UNAVAILABLE itself, at once and every time, where a second ask waited
up to 20 seconds for new wifi data, and the networks nearby aren't read at all.

The rest of MakeRequest stays, behind a constant the compiler drops it by.
scripts/verify-location.mjs checks that nothing is asked.
"""
import sys


def edit(path, old, new, what):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != 1:
        sys.exit("error: %s: anchor found %d times in %s" % (what, src.count(old), path))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    print("   %s: done" % what)


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-location.py <chromium_src_root>")
    base = sys.argv[1] + "/services/device/geolocation/network_location_request"

    edit(base + ".h",
         '#include "base/time/time.h"\n',
         '#include "base/memory/weak_ptr.h"\n'
         '#include "base/time/time.h"\n',
         "location request: weak_ptr.h")
    edit(base + ".h",
         "  void OnRequestComplete(std::optional<std::string> data);\n",
         "  void OnRequestComplete(std::optional<std::string> data);\n"
         "\n"
         "  // Loafer (LOAF-630): the answer in place of asking Google.\n"
         "  void LoaferRefuse();\n",
         "location request: the refusal")
    edit(base + ".h",
         "  base::Time wifi_timestamp_;\n};\n",
         "  base::Time wifi_timestamp_;\n"
         "\n"
         "  base::WeakPtrFactory<NetworkLocationRequest> loafer_weak_factory_{this};\n"
         "};\n",
         "location request: its weak pointers")

    cc = base + ".cc"
    edit(cc,
         '#include "base/strings/stringprintf.h"\n',
         '#include "base/strings/stringprintf.h"\n'
         '#include "base/task/sequenced_task_runner.h"\n',
         "location request: the task runner")
    edit(cc,
         "const char kNetworkLocationBaseUrl[] =\n",
         "// Loafer (LOAF-630): where someone is is never asked of Google.\n"
         "constexpr bool kLoaferAskGoogle = false;\n"
         "\n"
         "const char kNetworkLocationBaseUrl[] =\n",
         "location request: never Google")
    edit(cc,
         "    NetworkLocationRequestSource network_location_request_source) {\n"
         "  GEOLOCATION_LOG(DEBUG)\n",
         "    NetworkLocationRequestSource network_location_request_source) {\n"
         "  if (!kLoaferAskGoogle) {\n"
         "    wifi_data_ = wifi_data;\n"
         "    // One answer for the newest request, as upstream cancels a pending one.\n"
         "    loafer_weak_factory_.InvalidateWeakPtrs();\n"
         "    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(\n"
         "        FROM_HERE, base::BindOnce(&NetworkLocationRequest::LoaferRefuse,\n"
         "                                  loafer_weak_factory_.GetWeakPtr()));\n"
         "    return;\n"
         "  }\n"
         "\n"
         "  GEOLOCATION_LOG(DEBUG)\n",
         "location request: refused before anything is sent")
    edit(cc,
         "void NetworkLocationRequest::OnRequestComplete(\n",
         "void NetworkLocationRequest::LoaferRefuse() {\n"
         "  LocationResponseResult result{\n"
         "      CreateGeopositionErrorResult(\n"
         "          GURL(),\n"
         "          \"Failed to query location from network service. Check \"\n"
         "          \"the DevTools console for more information.\",\n"
         "          \"\"),\n"
         "      NetworkLocationRequestResult::kResponseNotOk,\n"
         "      mojom::NetworkLocationResponsePtr()};\n"
         "  // Last: a caller may delete this in its callback.\n"
         "  location_response_callback_.Run(std::move(result), wifi_data_);\n"
         "}\n"
         "\n"
         "void NetworkLocationRequest::OnRequestComplete(\n",
         "location request: what a refusal says")

    # Without a provider StartProvider() reports kPositionUnavailable.
    edit(sys.argv[1] + "/services/device/geolocation/location_provider_manager.cc",
         "    case kNetworkOnly:\n"
         "    case kHybridFallbackNetwork:\n"
         "      if (!url_loader_factory_) {\n"
         "        return false;\n"
         "      }\n",
         "    case kNetworkOnly:\n"
         "    case kHybridFallbackNetwork:\n"
         "      // Loafer (LOAF-630): the network provider asks Google; there is none.\n"
         "      if (!kLoaferNetworkProvider || !url_loader_factory_) {\n"
         "        return false;\n"
         "      }\n",
         "location manager: no network provider")
    edit(sys.argv[1] + "/services/device/geolocation/location_provider_manager.cc",
         "namespace device {\n",
         "namespace device {\n"
         "\n"
         "namespace {\n"
         "constexpr bool kLoaferNetworkProvider = false;\n"
         "}  // namespace\n",
         "location manager: the constant")


if __name__ == "__main__":
    main()
