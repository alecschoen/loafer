#!/usr/bin/env python3
"""Loafer itself never talks to Google (LOAF-633).

  gen-google-guard.py <chromium work tree>

ungoogled-chromium's patches close the ways to Google it knows of, and its
domain substitution catches the rest by breaking every Google address in the
source. Loafer doesn't take that step (scripts/vendor-ungoogled.sh), and
location, speech recognition and address rules went to Google when used. This
puts the network service's four ways out behind
overrides/services/network/loafer_google_guard.cc, which holds the rule:

  - a request, in CorsURLLoaderFactory::CreateLoaderAndStart;
  - where it is redirected to, in CorsURLLoader::OnReceiveRedirect;
  - a connection opened ahead of time, a web socket of the browser's own, in
    NetworkContext;
  - a raw connection, push messages', in ProxyResolvingSocketFactoryMojo.

scripts/verify-google.mjs uses what would ask Google, and sees it isn't.
"""
import sys

INCLUDE = '#include "services/network/loafer_google_guard.h"\n'


def edit(path, old, new, what):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != 1:
        sys.exit("error: %s: anchor found %d times in %s" % (what, src.count(old), path))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    print("   %s: done" % what)


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-google-guard.py <chromium_src_root>")
    base = sys.argv[1] + "/services/network/"

    edit(base + "BUILD.gn",
         '    "network_context.cc",\n',
         '    "loafer_google_guard.cc",\n'
         '    "loafer_google_guard.h",\n'
         '    "network_context.cc",\n',
         "google guard: the build")

    path = base + "cors/cors_url_loader_factory.cc"
    edit(path,
         '#include "services/network/network_service.h"\n',
         INCLUDE + '#include "services/network/network_service.h"\n',
         "google guard: the factory's include")
    edit(path,
         "  if (!IsValidRequest(resource_request, options, traffic_annotation)) {\n",
         "  // Loafer (LOAF-633): the browser's own requests don't go to Google.\n"
         "  if (LoaferBlocksGoogleRequest(resource_request, resource_request.url,\n"
         "                                process_id_.is_browser(),\n"
         "                                traffic_annotation.unique_id_hash_code)) {\n"
         "    mojo::Remote<mojom::URLLoaderClient>(std::move(client))\n"
         "        ->OnComplete(URLLoaderCompletionStatus(net::ERR_BLOCKED_BY_CLIENT));\n"
         "    return;\n"
         "  }\n"
         "\n"
         "  if (!IsValidRequest(resource_request, options, traffic_annotation)) {\n",
         "google guard: requests")

    path = base + "cors/cors_url_loader.cc"
    edit(path,
         '#include "services/network/cors/cors_url_loader.h"\n',
         '#include "services/network/cors/cors_url_loader.h"\n'
         "\n" + INCLUDE,
         "google guard: the loader's include")
    edit(path,
         "  DCHECK(!deferred_redirect_url_);\n"
         "\n"
         "  if (redirect_count_ == 0 && network_restrictions_id_) {\n",
         "  DCHECK(!deferred_redirect_url_);\n"
         "\n"
         "  // Loafer (LOAF-633): nor by a redirect.\n"
         "  if (LoaferBlocksGoogleRequest(request_, redirect_info.new_url,\n"
         "                                process_id_.is_browser(),\n"
         "                                traffic_annotation_.unique_id_hash_code)) {\n"
         "    HandleComplete(URLLoaderCompletionStatus(net::ERR_BLOCKED_BY_CLIENT));\n"
         "    return;\n"
         "  }\n"
         "\n"
         "  if (redirect_count_ == 0 && network_restrictions_id_) {\n",
         "google guard: redirects")

    path = base + "network_context.cc"
    edit(path,
         '#include "services/network/network_context.h"\n',
         '#include "services/network/network_context.h"\n'
         "\n" + INCLUDE,
         "google guard: the context's include")
    edit(path,
         "#if BUILDFLAG(ENABLE_WEBSOCKETS)\n"
         "  if (!websocket_factory_) {\n",
         "#if BUILDFLAG(ENABLE_WEBSOCKETS)\n"
         "  // Loafer (LOAF-633): a page's web sockets are its own.\n"
         "  if (process_id.is_browser() &&\n"
         "      LoaferBlocksGoogle(url, traffic_annotation.unique_id_hash_code)) {\n"
         "    return;\n"
         "  }\n"
         "  if (!websocket_factory_) {\n",
         "google guard: web sockets")
    edit(path,
         "        connection_change_observer_client) {\n"
         "  DCHECK(!require_network_anonymization_key_ ||\n"
         "         !network_anonymization_key.IsEmpty());\n",
         "        connection_change_observer_client) {\n"
         "  // Loafer (LOAF-633).\n"
         "  if (LoaferBlocksGoogle(original_url,\n"
         "                         traffic_annotation.unique_id_hash_code)) {\n"
         "    return;\n"
         "  }\n"
         "\n"
         "  DCHECK(!require_network_anonymization_key_ ||\n"
         "         !network_anonymization_key.IsEmpty());\n",
         "google guard: connections ahead of time")

    path = base + "proxy_resolving_socket_factory_mojo.cc"
    edit(path,
         "    CreateProxyResolvingSocketCallback callback) {\n",
         "    CreateProxyResolvingSocketCallback callback) {\n"
         "  // Loafer (LOAF-633): push messages' connection.\n"
         "  if (LoaferBlocksGoogle(url, traffic_annotation.unique_id_hash_code)) {\n"
         "    std::move(callback).Run(net::ERR_BLOCKED_BY_CLIENT, std::nullopt,\n"
         "                            std::nullopt, mojo::ScopedDataPipeConsumerHandle(),\n"
         "                            mojo::ScopedDataPipeProducerHandle());\n"
         "    return;\n"
         "  }\n",
         "google guard: raw connections")
    edit(path,
         '#include "services/network/proxy_resolving_socket_factory_mojo.h"\n',
         '#include "services/network/proxy_resolving_socket_factory_mojo.h"\n'
         "\n" + INCLUDE,
         "google guard: the sockets' include")


if __name__ == "__main__":
    main()
