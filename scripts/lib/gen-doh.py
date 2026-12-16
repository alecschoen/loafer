#!/usr/bin/env python3
"""Set the default DNS-over-HTTPS mode and resolver.

Patches chrome/browser/net/default_dns_over_https_config_source.cc, which is
where Chromium seeds the DoH prefs before the NetworkService reads them.

Ordering note: this runs AFTER the ungoogled patch set, which rewrites the
same line from kAutomatic to kOff. We anchor on ungoogled's kOff rather than
upstream's kAutomatic, so if that patch ever changes, this fails loudly
instead of silently leaving DNS in cleartext.

Setting a default (SetDefaultPrefValue) rather than a value keeps the setting
user-overridable in Settings > Privacy > Use secure DNS.
"""
import sys


MODES = {"off": "kOff", "automatic": "kAutomatic", "secure": "kSecure"}


def main():
    if len(sys.argv) != 4:
        sys.exit("usage: gen-doh.py <config_source.cc> <mode> <template>")
    path, mode, template = sys.argv[1:4]

    if mode not in MODES:
        sys.exit("error: DOH_MODE must be one of %s (got %r)"
                 % ("/".join(MODES), mode))
    if mode != "off" and not template.startswith("https://"):
        sys.exit("error: DOH_TEMPLATE must be an https:// URI (got %r)" % template)

    src = open(path, encoding="utf-8").read()

    if "kDnsOverHttpsTemplates" in src and "SetDefaultPrefValue" in src \
            and template in src:
        print("   doh: already applied")
        return

    old = (
        "    local_state->SetDefaultPrefValue(prefs::kDnsOverHttpsMode,\n"
        "                                     base::Value(SecureDnsConfig::ModeToString(\n"
        "                                         net::SecureDnsMode::kOff)));\n"
    )
    if old not in src:
        sys.exit("error: expected ungoogled's kOff default in %s -- the "
                 "doh-changes.patch may have changed shape. Refusing to guess, "
                 "because failing open here means cleartext DNS." % path)

    new = (
        "    // DoH default. ungoogled-chromium sets this to kOff, which leaves every\n"
        "    // lookup in cleartext to whatever resolver DHCP supplied.\n"
        "    //\n"
        "    // kSecure means DoH only -- no silent fallback to cleartext when the\n"
        "    // resolver is unreachable. Resolution fails visibly instead, which is\n"
        "    // the right failure mode for a browser whose point is not leaking.\n"
        "    // The cost is captive portals, which need the setting changed in\n"
        "    // Settings > Privacy > Use secure DNS.\n"
        "    //\n"
        "    // SetDefaultPrefValue, not SetValue: this is a default the user can\n"
        "    // still override in Settings.\n"
        "    local_state->SetDefaultPrefValue(prefs::kDnsOverHttpsMode,\n"
        "                                     base::Value(SecureDnsConfig::ModeToString(\n"
        "                                         net::SecureDnsMode::%s)));\n"
        "    local_state->SetDefaultPrefValue(prefs::kDnsOverHttpsTemplates,\n"
        "                                     base::Value(\"%s\"));\n"
    ) % (MODES[mode], template)

    open(path, "w", encoding="utf-8").write(src.replace(old, new, 1))
    print("   doh: mode=%s resolver=%s" % (mode, template))


if __name__ == "__main__":
    main()
