#!/usr/bin/env python3
"""A server failure on one address query doesn't fail the lookup while the
other address query answers (LOAF-360).

  gen-dns-address-failure.py <chromium work tree>

Chromium asks DNS for a name's A and AAAA records separately, and a server
failure (SERVFAIL, ERR_DNS_SERVER_FAILURE) on either one fails the whole
lookup, even with the other's addresses in hand. In secure mode nothing falls
back, so the page gets ERR_NAME_NOT_RESOLVED. Quad9, Loafer's default secure
DNS, SERVFAILs AAAA for *.plex.direct about two times in three ("No Reachable
Authority": Plex's nameservers don't reliably answer IPv6 questions) while
its A answer is right, and Plex Web fell back to its relay. glibc's
getaddrinfo, which stock Chromium uses on system DNS, keeps the address that
came.

So a server failure on A or AAAA, when the other was asked for too and hasn't
failed, is held, and that query counts as answered with no records. Once every
query is in, the held failure stands if no address came at all. Both failing,
a timeout, NXDOMAIN, and a fatal failure behave as upstream.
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
        sys.exit("usage: gen-dns-address-failure.py <chromium_src_root>")
    root = sys.argv[1] + "/net/dns/"

    edit(root + "host_resolver_dns_task.h",
         "  std::optional<DohResolutionDetails> doh_details_;\n",
         "  std::optional<DohResolutionDetails> doh_details_;\n"
         "\n"
         "  // Loafer (LOAF-360): a server failure on one address query, held while\n"
         "  // the other address query can still answer.\n"
         "  int loafer_address_failure_ = 0;\n",
         "dns task: the held address failure")

    # M159 renamed TransactionErrorBehavior::kFallback to kFailTask, and
    # OnFailure() takes the expirations rather than the saved results. It
    # also brought upstream's own version of this behind a feature that is
    # off by default (kDnsTaskAllowPartialAddressResults, its
    # kIgnoreIfOtherTransactionResolves); while that is off, A and AAAA
    # are kFailTask and this edit is what keeps the address that came.
    cc = root + "host_resolver_dns_task.cc"
    edit(cc,
         "  if (net_error != OK && !(net_error == ERR_NAME_NOT_RESOLVED && response &&\n"
         "                           response->IsValid())) {\n"
         "    if (transaction_info->error_behavior ==\n"
         "            TransactionErrorBehavior::kFailTask ||\n"
         "        fatal_error) {\n",
         "  if (net_error != OK && !(net_error == ERR_NAME_NOT_RESOLVED && response &&\n"
         "                           response->IsValid())) {\n"
         "    // Loafer (LOAF-360): a server failure on A or AAAA, with the other asked\n"
         "    // for too and not failed, is held, and this query answered empty: the\n"
         "    // other's addresses still count, as glibc keeps them.\n"
         "    const DnsQueryType loafer_other =\n"
         "        transaction_info->type == DnsQueryType::A ? DnsQueryType::AAAA\n"
         "                                                  : DnsQueryType::A;\n"
         "    auto loafer_asks = [loafer_other](\n"
         "                           const std::unique_ptr<TransactionInfo>& info) {\n"
         "      return info->type == loafer_other;\n"
         "    };\n"
         "    const bool loafer_hold =\n"
         "        !fatal_error && net_error == ERR_DNS_SERVER_FAILURE &&\n"
         "        loafer_address_failure_ == OK &&\n"
         "        (transaction_info->type == DnsQueryType::A ||\n"
         "         transaction_info->type == DnsQueryType::AAAA) &&\n"
         "        (std::ranges::any_of(transactions_needed_, loafer_asks) ||\n"
         "         std::ranges::any_of(transactions_in_progress_, loafer_asks) ||\n"
         "         std::ranges::any_of(\n"
         "             saved_results_,\n"
         "             [loafer_other](\n"
         "                 const std::unique_ptr<HostResolverInternalResult>& r) {\n"
         "               return r->query_type() == loafer_other;\n"
         "             }));\n"
         "    if (loafer_hold) {\n"
         "      loafer_address_failure_ = net_error;\n"
         "    }\n"
         "    if (!loafer_hold && (transaction_info->error_behavior ==\n"
         "                             TransactionErrorBehavior::kFailTask ||\n"
         "                         fatal_error)) {\n",
         "dns task: hold a server failure on one address query")
    edit(cc,
         "      DCHECK((transaction_info->error_behavior ==\n"
         "                  TransactionErrorBehavior::kFatalOrEmpty &&\n"
         "              !fatal_error) ||\n",
         "      DCHECK(loafer_hold ||\n"
         "             (transaction_info->error_behavior ==\n"
         "                  TransactionErrorBehavior::kFatalOrEmpty &&\n"
         "              !fatal_error) ||\n",
         "dns task: the held failure in the empty answer's check")
    edit(cc,
         "  timeout_timer_.Stop();\n"
         "\n"
         "  // If using HostResolverCache or individual transaction sort, transactions are\n",
         "  timeout_timer_.Stop();\n"
         "\n"
         "  // Loafer (LOAF-360): with no address from the other query either, the\n"
         "  // held server failure is the lookup's.\n"
         "  if (loafer_address_failure_ != OK &&\n"
         "      std::ranges::none_of(\n"
         "          saved_results_,\n"
         "          [](const std::unique_ptr<HostResolverInternalResult>& r) {\n"
         "            return r->type() == HostResolverInternalResult::Type::kData &&\n"
         "                   !r->AsData().endpoints().empty();\n"
         "          })) {\n"
         "    OnFailure(loafer_address_failure_, /*allow_fallback=*/true,\n"
         "              GetMinExpirations(saved_results_));\n"
         "    return;\n"
         "  }\n"
         "\n"
         "  // If using HostResolverCache or individual transaction sort, transactions are\n",
         "dns task: the held failure stands with no address")


if __name__ == "__main__":
    main()
