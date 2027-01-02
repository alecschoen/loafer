#!/usr/bin/env python3
"""Names that skip secure DNS (LOAF-412).

  gen-dns-exceptions.py <chromium work tree>

Names only a local network's DNS knows -- nas.home.arpa, router.lan --
secure DNS can never find. A list in Local State, loafer.dns.insecure_names
(Settings > Privacy > Secure DNS), names them: an exact name, or "*.domain"
for every name under it (not the domain itself). A lookup of a listed name
goes to the system's DNS, unencrypted, whatever asked for it -- a page, its
fetches, a worker, a WebSocket -- and every other name stays on secure DNS.

Chromium has no such list outside ChromeOS's (whose is its shill daemon's),
so it's added where a lookup's secure DNS mode is decided: the host
resolver's job key. The browser hands the list to the network service as it
configures the stub resolver, and again whenever the list changes; a network
service that restarts gets it with the rest of that configuration.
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
        sys.exit("usage: gen-dns-exceptions.py <chromium_src_root>")
    root = sys.argv[1] + "/"

    # --- the resolver ---------------------------------------------------------------
    h = root + "net/dns/host_resolver_manager.h"
    edit(h,
         "  void SetIsHappyEyeballsV3Enabled(bool enabled);\n",
         "  void SetIsHappyEyeballsV3Enabled(bool enabled);\n"
         "\n"
         "  // Loafer (LOAF-412): names looked up without secure DNS -- exact, or\n"
         "  // \"*.domain\" for every name under it. Lower case.\n"
         "  void SetLoaferInsecureNames(std::vector<std::string> names) {\n"
         "    loafer_insecure_names_ = std::move(names);\n"
         "  }\n",
         "host_resolver_manager.h: the setter")
    edit(h,
         "  bool is_happy_eyeballs_v3_enabled_;\n",
         "  bool is_happy_eyeballs_v3_enabled_;\n"
         "\n"
         "  // Loafer (LOAF-412).\n"
         "  std::vector<std::string> loafer_insecure_names_;\n",
         "host_resolver_manager.h: the list")

    cc = root + "net/dns/host_resolver_manager.cc"
    edit(cc,
         "  out_job_key.secure_dns_mode =\n"
         "      GetEffectiveSecureDnsMode(parameters.secure_dns_policy);\n",
         "  out_job_key.secure_dns_mode =\n"
         "      GetEffectiveSecureDnsMode(parameters.secure_dns_policy);\n"
         "  // Loafer (LOAF-412): a name only the local network's DNS knows.\n"
         "  if (!is_ip && !loafer_insecure_names_.empty()) {\n"
         "    const std::string loafer_name = base::ToLowerASCII(\n"
         "        out_job_key.host.GetHostnameWithoutBrackets());\n"
         "    for (const std::string& pattern : loafer_insecure_names_) {\n"
         "      if (pattern.starts_with(\"*.\")\n"
         "              ? loafer_name.ends_with(pattern.substr(1))\n"
         "              : loafer_name == pattern) {\n"
         "        out_job_key.secure_dns_mode = SecureDnsMode::kOff;\n"
         "        break;\n"
         "      }\n"
         "    }\n"
         "  }\n",
         "host_resolver_manager.cc: listed names skip secure DNS")

    # --- the network service ----------------------------------------------------------
    mojom = root + "services/network/public/mojom/network_service.mojom"
    edit(mojom,
         "                            array<IPEndPoint> fallback_doh_nameservers);\n",
         "                            array<IPEndPoint> fallback_doh_nameservers);\n"
         "\n"
         "  // Loafer (LOAF-412): names looked up without secure DNS, exact or\n"
         "  // \"*.domain\" for every name under it.\n"
         "  LoaferSetInsecureDnsNames(array<string> names);\n",
         "network_service.mojom: the method")

    nh = root + "services/network/network_service.h"
    edit(nh,
         "      const std::vector<net::IPEndPoint>& fallback_doh_nameservers) override;\n"
         "  void DisableQuic() override;\n",
         "      const std::vector<net::IPEndPoint>& fallback_doh_nameservers) override;\n"
         "  void LoaferSetInsecureDnsNames(\n"
         "      const std::vector<std::string>& names) override;\n"
         "  void DisableQuic() override;\n",
         "network_service.h: the method")

    ncc = root + "services/network/network_service.cc"
    edit(ncc,
         '#include "base/strings/string_number_conversions.h"\n',
         '#include "base/strings/string_number_conversions.h"\n'
         '#include "base/strings/string_util.h"\n',
         "network_service.cc: include")
    edit(ncc,
         "void NetworkService::DisableQuic() {\n",
         "void NetworkService::LoaferSetInsecureDnsNames(\n"
         "    const std::vector<std::string>& names) {\n"
         "  std::vector<std::string> clean;\n"
         "  for (const std::string& name : names) {\n"
         "    if (!name.empty() && name.size() <= 253 && clean.size() < 1000) {\n"
         "      clean.push_back(base::ToLowerASCII(name));\n"
         "    }\n"
         "  }\n"
         "  host_resolver_manager_->SetLoaferInsecureNames(std::move(clean));\n"
         "}\n"
         "\n"
         "void NetworkService::DisableQuic() {\n",
         "network_service.cc: the method")

    # --- the browser: the list, sent ----------------------------------------------------
    reader = root + "chrome/browser/net/stub_resolver_config_reader.cc"
    edit(reader,
         '#include "chrome/browser/policy/chrome_browser_policy_connector.h"\n',
         '#include "chrome/browser/lifetime/browser_shutdown.h"\n'
         '#include "chrome/browser/policy/chrome_browser_policy_connector.h"\n'
         '#include "chrome/browser/ui/loafer/dns/dns_retry.h"\n',
         "stub_resolver_config_reader.cc: include")
    edit(reader,
         "  registry->RegisterBooleanPref(prefs::kHappyEyeballsV3Enabled, false);\n"
         "}\n",
         "  registry->RegisterBooleanPref(prefs::kHappyEyeballsV3Enabled, false);\n"
         "  // Loafer (LOAF-412): names that skip secure DNS.\n"
         "  registry->RegisterListPref(\"loafer.dns.insecure_names\");\n"
         "}\n",
         "stub_resolver_config_reader.cc: the pref")
    edit(reader,
         "  pref_change_registrar_.Add(prefs::kHappyEyeballsV3Enabled, pref_callback);\n",
         "  pref_change_registrar_.Add(prefs::kHappyEyeballsV3Enabled, pref_callback);\n"
         "  pref_change_registrar_.Add(\"loafer.dns.insecure_names\", pref_callback);\n"
         "  // Loafer (LOAF-689): \"Retry without private DNS\" listed a host, or a\n"
         "  // private window took its own with it. Not as Loafer quits.\n"
         "  loafer::dns_retry::SetChangedCallback(base::BindRepeating(\n"
         "      [](const base::RepeatingClosure& send) {\n"
         "        if (!browser_shutdown::HasShutdownStarted()) {\n"
         "          send.Run();\n"
         "        }\n"
         "      },\n"
         "      pref_callback));\n",
         "stub_resolver_config_reader.cc: watching it")
    edit(reader,
         "StubResolverConfigReader::~StubResolverConfigReader() = default;\n",
         "StubResolverConfigReader::~StubResolverConfigReader() {\n"
         "  loafer::dns_retry::SetChangedCallback({});  // Loafer (LOAF-689)\n"
         "}\n",
         "stub_resolver_config_reader.cc: its end")
    edit(reader,
         "        doh_config, additional_dns_query_types_enabled,\n"
         "        fallback_doh_nameservers);\n",
         "        doh_config, additional_dns_query_types_enabled,\n"
         "        fallback_doh_nameservers);\n"
         "    // Loafer (LOAF-412): with the rest, so a restarted network service\n"
         "    // has it too.\n"
         "    std::vector<std::string> loafer_names;\n"
         "    for (const base::Value& v :\n"
         "         local_state_->GetList(\"loafer.dns.insecure_names\")) {\n"
         "      if (v.is_string()) {\n"
         "        loafer_names.push_back(v.GetString());\n"
         "      }\n"
         "    }\n"
         "    // And this session's \"Retry without private DNS\" (LOAF-9): those\n"
         "    // names alone, not all their pages ask for (LOAF-689).\n"
         "    for (std::string& name : loafer::dns_retry::Names()) {\n"
         "      loafer_names.push_back(std::move(name));\n"
         "    }\n"
         "    content::GetNetworkService()->LoaferSetInsecureDnsNames(loafer_names);\n",
         "stub_resolver_config_reader.cc: sending it")


if __name__ == "__main__":
    main()
