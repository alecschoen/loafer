#!/usr/bin/env python3
"""Mozilla's lists of cancelled certificates, asked in Chromium's certificate
check (LOAF-614, LOAF-676): overrides/net/cert/loafer_crlite.h.

  gen-crlite.py <chromium work tree>

Chromium asks Google's own list (CRLSet) for each finished chain; Loafer has
only the old one in the tree, as nothing is fetched from Google. Mozilla's is
asked right after it, for the site's own certificate, and a cancelled one gets
the same error, so the same warning page, with words of its own there
(SSLErrorUI): Chromium's said a visit was worth another try and linked to
Google's help. After it their other one, OneCRL, for every certificate of the
chain but the anchor; one on it rules out that chain, not another that leads to
the same site's certificate. When a list changes, or goes, LoaferListChanged() makes the
verifiers forget the answers they kept, up to half an hour old.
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
        sys.exit("usage: gen-crlite.py <chromium_src_root>")
    net = sys.argv[1] + "/net/"

    cc = net + "cert/cert_verify_proc_builtin.cc"
    edit(cc, '#include "net/cert/ev_root_ca_metadata.h"\n',
         '#include "net/cert/ev_root_ca_metadata.h"\n'
         '#include "net/cert/loafer_crlite.h"\n', "certificate check: include")
    edit(cc,
         "      case CRLSet::Result::UNKNOWN:\n"
         "        // CRLSet was inconclusive.\n"
         "        break;\n"
         "    }\n"
         "\n"
         "    if (path->trust_anchor.MTCAnchor()) {\n",
         "      case CRLSet::Result::UNKNOWN:\n"
         "        // CRLSet was inconclusive.\n"
         "        break;\n"
         "    }\n"
         "\n"
         "    // Loafer (LOAF-614): and Mozilla's list.\n"
         "    if (!path->trust_anchor.MTCAnchor() && path->certs.size() > 1 &&\n"
         "        loafer::crlite::IsRevoked(*path->certs[0], *path->certs[1],\n"
         "                                  delegate_data->scts)) {\n"
         "      path->errors.GetErrorsForCert(0)->AddError(\n"
         "          bssl::cert_errors::kCertificateRevoked);\n"
         "      return;\n"
         "    }\n"
         "    // Loafer (LOAF-676): and their list of cancelled authorities.\n"
         "    if (!path->trust_anchor.MTCAnchor()) {\n"
         "      if (const std::optional<size_t> cancelled =\n"
         "              loafer::crlite::FindOnOneCrl(path->certs)) {\n"
         "        path->errors.GetErrorsForCert(*cancelled)\n"
         "            ->AddError(bssl::cert_errors::kCertificateRevoked);\n"
         "        return;\n"
         "      }\n"
         "    }\n"
         "\n"
         "    if (path->trust_anchor.MTCAnchor()) {\n",
         "certificate check: Mozilla's lists")

    gn = net + "BUILD.gn"
    edit(gn, 'component("net") {\n',
         "# Loafer (LOAF-614): Mozilla's reader for its list of cancelled\n"
         "# certificates.\n"
         'rust_static_library("loafer_crlite_rust") {\n'
         '  crate_root = "cert/loafer_crlite.rs"\n'
         '  sources = [ "cert/loafer_crlite.rs" ]\n'
         '  cxx_bindings = [ "cert/loafer_crlite.rs" ]\n'
         '  deps = [ "//third_party/rust/clubcard_crlite/v0_6:lib" ]\n'
         '  visibility = [ ":*" ]\n'
         "  allow_unsafe = true\n"
         "}\n"
         "\n"
         'component("net") {\n', "net: the reader's target")
    edit(gn, '    "cert/known_roots.cc",\n',
         '    "cert/known_roots.cc",\n'
         '    "cert/loafer_crlite.cc",\n'
         '    "cert/loafer_crlite.h",\n', "net: its sources")
    edit(gn, '    ":cronet_buildflags",\n    ":http_chunked_decoder_rust",\n',
         '    ":cronet_buildflags",\n    ":http_chunked_decoder_rust",\n'
         '    ":loafer_crlite_rust",\n', "net: its dep")

    cv = sys.argv[1] + "/services/cert_verifier/"
    edit(cv + "public/mojom/cert_verifier_service_factory.mojom",
         "                    mojo_base.mojom.TimeDelta uncertainty);\n};\n",
         "                    mojo_base.mojom.TimeDelta uncertainty);\n"
         "\n"
         "  // Loafer (LOAF-614): Mozilla's list of cancelled certificates changed,\n"
         "  // or was switched off: every verifier asks again.\n"
         "  LoaferListChanged();\n"
         "};\n", "verifiers: the call")
    edit(cv + "cert_verifier_service_factory.h",
         "  void UpdateNetworkTime(base::Time system_time,\n",
         "  void LoaferListChanged() override;\n"
         "  void UpdateNetworkTime(base::Time system_time,\n", "verifiers: its line")
    edit(cv + "cert_verifier_service_factory.cc",
         "void CertVerifierServiceFactoryImpl::UpdateNetworkTime(\n",
         "void CertVerifierServiceFactoryImpl::LoaferListChanged() {\n"
         "  UpdateVerifierServices();\n"
         "}\n"
         "\n"
         "void CertVerifierServiceFactoryImpl::UpdateNetworkTime(\n",
         "verifiers: asking again")


if __name__ == "__main__":
    main()
