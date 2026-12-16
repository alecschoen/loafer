#!/usr/bin/env python3
"""Retry without private DNS (LOAF-9): the error page offers it, once.

  gen-dns-retry.py <chromium work tree>

Loafer resolves names with DoH in secure mode, so a name only the local
network knows (a NAS, a router, a work intranet) can't be found, and in that
mode every failed lookup is a "secure DNS network error", typos too. So the
error page of any such failure gets a button, "Retry without private DNS",
and a line saying why; a click lists the host for this profile until Loafer
quits (chrome/browser/ui/loafer/dns/dns_retry.*, overrides/; its sources
join the ui target in gen-shell.py) and reloads. This wires it:

  - localized_error.cc: the button's data, for a hostname-resolution error
    that secure DNS gave, on an http(s) host name.
  - neterror.ts / neterror.css: the button beside Reload, and the line.
  - The click's way to the browser, beside the existing buttons':
    NetErrorPageController -> NetErrorHelperCore (a Button of its own) ->
    NetErrorHelper -> NetErrorPageSupport.RetryWithoutSecureDns() ->
    NetErrorTabHelper, which lists the failed URL's host and reloads.
  - NetErrorHelperCore::GetUpdatedError: a secure-DNS failure keeps its own
    page. The DNS probe's result would replace it with a "dnsprobe" error
    that no longer knows secure DNS gave it, taking the button away.
  - chrome_content_browser_client.cc: a listed host's page loads carry
    disable_secure_dns (a throttle, as the captive-portal window's do), and
    so does the factory its documents load their subresources with.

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


BUTTON = "Retry without private DNS"
NOTE = ("Loafer looks names up privately, through your secure DNS provider. "
        "Names only your own network knows, such as a NAS, a router or a work "
        "intranet, can\\u2019t be found that way. Retrying asks your network instead, "
        "for this site, until Loafer quits.")


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-dns-retry.py <chromium_src_root>")
    root = sys.argv[1]

    # 1. The button's data.
    anchor = ('    reload_button.Set("reloadUrl", failed_url.spec());\n'
              '    result.strings.Set("reloadButton", std::move(reload_button));\n'
              '  }\n')
    edit(root + "/components/error_page/common/localized_error.cc", anchor, anchor +
         '\n'
         '  // Loafer (LOAF-9): a name secure DNS couldn\'t find may be one only the\n'
         '  // local network knows. Offer to ask it, for this host, this session.\n'
         '  if (error_domain == Error::kNetErrorDomain &&\n'
         '      is_secure_dns_network_error &&\n'
         '      net::IsHostnameResolutionError(error_code) &&\n'
         '      failed_url.SchemeIsHTTPOrHTTPS() && !failed_url.HostIsIPAddress()) {\n'
         '    base::DictValue retry_button;\n'
         '    retry_button.Set("msg", u"%s");\n'
         '    retry_button.Set("note", u"%s");\n'
         '    result.strings.Set("secureDnsRetryButton", std::move(retry_button));\n'
         '  }\n' % (BUTTON, NOTE),
         "localized_error.cc: the retry button's data")

    # 2. The page: its type, the click, the line and the button.
    ts = root + "/components/neterror/resources/neterror.ts"
    edit(ts, '  portalSigninButtonClick(): void;\n',
         '  portalSigninButtonClick(): void;\n'
         '  secureDnsRetryButtonClick(): void;\n',
         "neterror.ts: the controller's method")
    edit(ts, '  reloadButton?: {\n'
             '    msg: string,\n'
             '    reloadUrl: string,\n'
             '  };\n',
         '  reloadButton?: {\n'
         '    msg: string,\n'
         '    reloadUrl: string,\n'
         '  };\n'
         '\n'
         '  // Loafer (LOAF-9).\n'
         '  secureDnsRetryButton?: {\n'
         '    msg: string,\n'
         '    note: string,\n'
         '  };\n',
         "neterror.ts: the button's data")
    edit(ts, 'function detailsButtonClick() {\n',
         'function secureDnsRetryButtonClick() {\n'
         '  if (window.errorPageController) {\n'
         '    window.errorPageController.secureDnsRetryButtonClick();\n'
         '  }\n'
         '}\n'
         '\n'
         'function detailsButtonClick() {\n',
         "neterror.ts: the click")
    edit(ts, '  return reloadButtonVisible || downloadButtonVisible;\n',
         '  const secureDnsRetryVisible =\n'
         '      !isSubFrame && !!data.secureDnsRetryButton;\n'
         '  return reloadButtonVisible || downloadButtonVisible ||\n'
         '      secureDnsRetryVisible;\n',
         "neterror.ts: the control buttons shown for it")
    edit(ts, '          <div class="error-code">${data.errorCode}</div>\n',
         '          ${data.secureDnsRetryButton && !isSubFrame ? html`\n'
         '            <p id="secure-dns-retry-note">${data.secureDnsRetryButton.note}</p>\n'
         '          ` : \'\'}\n'
         '\n'
         '          <div class="error-code">${data.errorCode}</div>\n',
         "neterror.ts: the line")
    edit(ts, '        <div id="control-buttons" ?hidden="${!shouldShowControlButtons(data)}">\n',
         '        <div id="control-buttons" ?hidden="${!shouldShowControlButtons(data)}">\n'
         '          ${data.secureDnsRetryButton && !isSubFrame ? html`\n'
         '            <button id="secure-dns-retry-button"\n'
         '                class="blue-button text-button"\n'
         '                @click="${secureDnsRetryButtonClick}">\n'
         '              ${data.secureDnsRetryButton.msg}\n'
         '            </button>\n'
         '          ` : \'\'}\n',
         "neterror.ts: the button")
    edit(root + "/components/neterror/resources/neterror.css",
         '}\n\n.secondary-button {\n',
         '}\n'
         '\n'
         '/* Loafer (LOAF-9): beside Reload (the row is reversed: its start). */\n'
         '#secure-dns-retry-button {\n'
         '  margin-inline-start: 8px;\n'
         '}\n'
         '\n'
         '.secondary-button {\n',
         "neterror.css: the button's room")

    # 3. The click, page to browser.
    ctl = root + "/chrome/renderer/net/net_error_page_controller"
    edit(ctl + ".h", '  bool PortalSigninButtonClick();\n',
         '  bool PortalSigninButtonClick();\n'
         '\n'
         '  // Execute a "Retry without private DNS" button click (Loafer, LOAF-9).\n'
         '  bool SecureDnsRetryButtonClick();\n',
         "net_error_page_controller.h")
    edit(ctl + ".cc", 'bool NetErrorPageController::PortalSigninButtonClick() {\n'
                      '  return ButtonClick(NetErrorHelperCore::PORTAL_SIGNIN);\n'
                      '}\n',
         'bool NetErrorPageController::PortalSigninButtonClick() {\n'
         '  return ButtonClick(NetErrorHelperCore::PORTAL_SIGNIN);\n'
         '}\n'
         '\n'
         'bool NetErrorPageController::SecureDnsRetryButtonClick() {\n'
         '  return ButtonClick(NetErrorHelperCore::SECURE_DNS_RETRY);\n'
         '}\n',
         "net_error_page_controller.cc: the click")
    edit(ctl + ".cc", '      .SetMethod<&NetErrorPageController::PortalSigninButtonClick>(\n'
                      '          "portalSigninButtonClick")\n',
         '      .SetMethod<&NetErrorPageController::PortalSigninButtonClick>(\n'
         '          "portalSigninButtonClick")\n'
         '      .SetMethod<&NetErrorPageController::SecureDnsRetryButtonClick>(\n'
         '          "secureDnsRetryButtonClick")\n',
         "net_error_page_controller.cc: the page's method")

    core = root + "/chrome/renderer/net/net_error_helper_core"
    edit(core + ".h", '    DOWNLOAD_BUTTON,  // "Download page later" experiment.\n',
         '    DOWNLOAD_BUTTON,  // "Download page later" experiment.\n'
         '    SECURE_DNS_RETRY,  // Loafer: "Retry without private DNS" (LOAF-9).\n',
         "net_error_helper_core.h: the button")
    edit(core + ".h", '    // Show the captive portal signin page.\n'
                      '    virtual void PortalSignin() = 0;\n',
         '    // Show the captive portal signin page.\n'
         '    virtual void PortalSignin() = 0;\n'
         '\n'
         '    // Loafer (LOAF-9): resolve the failed page\'s host without secure DNS\n'
         '    // for the rest of the session, and reload.\n'
         '    virtual void RetryWithoutSecureDns() {}\n',
         "net_error_helper_core.h: the delegate's method")
    edit(core + ".cc", '    case DOWNLOAD_BUTTON:\n'
                       '      RecordEvent(error_page::NETWORK_ERROR_PAGE_DOWNLOAD_BUTTON_CLICKED);\n'
                       '      delegate_->DownloadPageLater();\n'
                       '      return;\n',
         '    case DOWNLOAD_BUTTON:\n'
         '      RecordEvent(error_page::NETWORK_ERROR_PAGE_DOWNLOAD_BUTTON_CLICKED);\n'
         '      delegate_->DownloadPageLater();\n'
         '      return;\n'
         '    case SECURE_DNS_RETRY:\n'
         '      delegate_->RetryWithoutSecureDns();\n'
         '      return;\n',
         "net_error_helper_core.cc: the click")
    edit(core + ".cc", '  if (!dns_probe_used || last_probe_status_ == error_page::DNS_PROBE_NOT_RUN ||\n',
         '  // Loafer (LOAF-9): a secure-DNS failure keeps its own page, and its\n'
         '  // "Retry without private DNS"; the probe\'s error wouldn\'t know secure\n'
         '  // DNS gave it.\n'
         '  if (error_info.error.resolve_error_info().is_secure_network_error) {\n'
         '    return error_info.error;\n'
         '  }\n'
         '  if (!dns_probe_used || last_probe_status_ == error_page::DNS_PROBE_NOT_RUN ||\n',
         "net_error_helper_core.cc: the secure-DNS page kept through the probe")

    helper = root + "/chrome/renderer/net/net_error_helper"
    edit(helper + ".h", '  void PortalSignin() override;\n',
         '  void PortalSignin() override;\n'
         '  void RetryWithoutSecureDns() override;\n',
         "net_error_helper.h")
    edit(helper + ".cc", 'void NetErrorHelper::DownloadPageLater() {\n',
         'void NetErrorHelper::RetryWithoutSecureDns() {\n'
         '  GetRemoteNetErrorPageSupport()->RetryWithoutSecureDns();\n'
         '}\n'
         '\n'
         'void NetErrorHelper::DownloadPageLater() {\n',
         "net_error_helper.cc")

    # At the top of the interface: M155 rewrote the portal signin entry we
    # anchored on before (ShowPortalSignin, ChromeOS and Android only).
    edit(root + "/chrome/common/net/net_error_page_support.mojom",
         'interface NetErrorPageSupport {\n',
         'interface NetErrorPageSupport {\n'
         '  // Loafer (LOAF-9): resolve the failed page\'s host without secure DNS\n'
         '  // for the rest of the session, and reload. Error pages only.\n'
         '  RetryWithoutSecureDns();\n'
         '\n',
         "net_error_page_support.mojom")

    tab = root + "/chrome/browser/net/net_error_tab_helper"
    edit(tab + ".h", '  // chrome::mojom::NetErrorPageSupport:\n',
         '  // chrome::mojom::NetErrorPageSupport:\n'
         '  void RetryWithoutSecureDns() override;\n',
         "net_error_tab_helper.h")
    edit(tab + ".cc", '#include "chrome/browser/net/net_error_diagnostics_dialog.h"\n',
         '#include "chrome/browser/net/net_error_diagnostics_dialog.h"\n'
         '#include "chrome/browser/ui/loafer/dns/dns_retry.h"\n',
         "net_error_tab_helper.cc: include")
    # M157 made the helper the tab's (TabInterface&); still a
    # WebContentsObserver.
    edit(tab + ".cc", 'NetErrorTabHelper::NetErrorTabHelper(tabs::TabInterface& tab,\n',
         '// Loafer (LOAF-9): the page asking is the main frame\'s error page; its URL\n'
         '// is the one that failed.\n'
         'void NetErrorTabHelper::RetryWithoutSecureDns() {\n'
         '  content::RenderFrameHost& frame =\n'
         '      net_error_page_support_.CurrentTargetFrame();\n'
         '  if (!frame.IsInPrimaryMainFrame() || !frame.IsErrorDocument()) {\n'
         '    return;\n'
         '  }\n'
         '  loafer::dns_retry::Allow(web_contents()->GetBrowserContext(),\n'
         '                           frame.GetLastCommittedURL());\n'
         '  web_contents()->GetController().Reload(content::ReloadType::NORMAL,\n'
         '                                         /*check_for_repost=*/true);\n'
         '}\n'
         '\n'
         'NetErrorTabHelper::NetErrorTabHelper(tabs::TabInterface& tab,\n',
         "net_error_tab_helper.cc: the retry")

    # 4. A listed host's requests, without DoH.
    ccbc = root + "/chrome/browser/chrome_content_browser_client.cc"
    edit(ccbc, '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
         '#include "chrome/browser/ui/loafer/dns/dns_retry.h"\n'
         '#include "chrome/browser/ui/loafer/shell/shell_prefs.h"\n',
         "chrome_content_browser_client.cc: include")
    edit(ccbc, '#if BUILDFLAG(ENABLE_CAPTIVE_PORTAL_DETECTION)\n'
               '  result.push_back(\n'
               '      std::make_unique<captive_portal::CaptivePortalURLLoaderThrottle>(\n'
               '          wc_getter.Run()));\n'
               '#endif\n',
         '#if BUILDFLAG(ENABLE_CAPTIVE_PORTAL_DETECTION)\n'
         '  result.push_back(\n'
         '      std::make_unique<captive_portal::CaptivePortalURLLoaderThrottle>(\n'
         '          wc_getter.Run()));\n'
         '#endif\n'
         '\n'
         '  // Loafer (LOAF-9): a host listed by "Retry without private DNS".\n'
         '  if (auto dns_retry_throttle =\n'
         '          loafer::dns_retry::MaybeCreateThrottle(browser_context, request.url)) {\n'
         '    result.push_back(std::move(dns_retry_throttle));\n'
         '  }\n',
         "chrome_content_browser_client.cc: the throttle")
    edit(ccbc, '        captive_portal::CaptivePortalTabHelper::FromWebContents(web_contents)\n'
               '            ->is_captive_portal_window();\n'
               '  }\n'
               '#endif\n',
         '        captive_portal::CaptivePortalTabHelper::FromWebContents(web_contents)\n'
         '            ->is_captive_portal_window();\n'
         '  }\n'
         '#endif\n'
         '  // Loafer (LOAF-9): a listed host\'s documents load their subresources\n'
         '  // without DoH too. They come from the renderer, which can\'t ask per\n'
         '  // request, so it\'s the whole factory.\n'
         '  if (disable_secure_dns && type == URLLoaderFactoryType::kDocumentSubResource &&\n'
         '      loafer::dns_retry::IsAllowed(browser_context,\n'
         '                                   request_initiator.GetURL())) {\n'
         '    *disable_secure_dns = true;\n'
         '  }\n',
         "chrome_content_browser_client.cc: the subresources' factory")


if __name__ == "__main__":
    main()
