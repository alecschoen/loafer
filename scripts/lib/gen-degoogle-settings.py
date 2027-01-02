#!/usr/bin/env python3
"""Remove the Google services surface from Settings.

ungoogled removes the services themselves; the People page still shows a
"Google services" row (and its /googleServices subpage) whenever the
ReplaceSyncPromosWithSignInPromos flag is on, and titles the section
"You and Google". The maintainer's call (2026-09-02): remove, do not rename.

Web-resource edits plus one string; all deletions except the title:

  people_page/people_page.html.ts    the row
  people_page/people_page_index.html.ts
                                     the subpage view (would throw on the
                                     missing route otherwise)
  people_page/people_page_index.ts   the route -> view switch case
  people_page/people_page.ts         the now-unused click handler
  route.ts                           the /googleServices route itself, so the
                                     page is unreachable by URL too
  chrome/app/settings_strings.grdp   IDS_SETTINGS_PEOPLE "You and Google" -> "You"
  autofill_page/autofill_page.html.ts
                                     the Google Wallet and Google Account rows
  autofill_page/autofill_page.ts     their click handlers (LOAF-266)

  gen-degoogle-settings.py <work_root>
"""
import sys


def edit(path, old, new, what):
    src = open(path, encoding="utf-8").read()
    if new and new in src and old not in src:
        return "%-40s already applied" % what
    if old not in src:
        sys.exit("error: anchor for %s not found in %s" % (what, path))
    open(path, "w", encoding="utf-8").write(src.replace(old, new, 1))
    return "%-40s done" % what


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-degoogle-settings.py <work_root>")
    root = sys.argv[1] + "/"
    s = root + "chrome/browser/resources/settings/"

    # M154 moved the People page from Polymer to Lit: .html -> .html.ts.
    # M159 took the row out of a nested template, four spaces shallower.
    row_m154 = (
        '        <cr-link-row id="google-services"\n'
        '            label="$i18n{googleServicesPageTitle}"\n'
        '            @click="${this.onGoogleServicesClick_}"\n'
        '            role-description="$i18n{subpageArrowRoleDescription}"\n'
        '            ?hidden="${!this.shouldHideSyncSetupLinkRow_()}">\n'
        '        </cr-link-row>\n\n')
    row_m159 = (
        '    <cr-link-row id="google-services" label="$i18n{googleServicesPageTitle}"\n'
        '        @click="${this.onGoogleServicesClick_}"\n'
        '        role-description="$i18n{subpageArrowRoleDescription}"\n'
        '        ?hidden="${!this.shouldHideSyncSetupLinkRow_()}">\n'
        '    </cr-link-row>\n\n')
    people = s + "people_page/people_page.html.ts"
    row = row_m159 if row_m159 in open(people, encoding="utf-8").read() \
        else row_m154
    print("   " + edit(people, row, "", "people_page.html.ts: Google services row"))

    # Since M154 the account page shares this conditional: only this view goes.
    print("   " + edit(
        s + "people_page/people_page_index.html.ts",
        '    <settings-google-services-page slot="view" id="googleServices"\n'
        '        data-parent-view-id="parent"\n'
        '        route-path="${this.routes_.GOOGLE_SERVICES.path}">\n'
        '    </settings-google-services-page>\n',
        "", "people_page_index.html.ts: subpage view"))

    print("   " + edit(
        s + "people_page/people_page_index.ts",
        "        case routes.GOOGLE_SERVICES:\n"
        "          assert(this.replaceSyncPromosWithSignInPromos_);\n"
        "          this.$.viewManager.switchView(\n"
        "              'googleServices', 'no-animation', 'no-animation');\n"
        "          break;\n",
        "", "people_page_index.ts: view switch"))

    print("   " + edit(
        s + "people_page/people_page.ts",
        "  protected onGoogleServicesClick_() {\n"
        "    Router.getInstance().navigateTo(routes.GOOGLE_SERVICES);\n"
        "  }\n\n",
        "", "people_page.ts: click handler"))

    # M159 builds the People routes from a `parent` variable.
    route_old = "      r.GOOGLE_SERVICES = r.PEOPLE.createChild('/googleServices');\n"
    if route_old not in open(s + "route.ts", encoding="utf-8").read():
        route_old = "    r.GOOGLE_SERVICES = parent.createChild('/googleServices');\n"
    print("   " + edit(
        s + "route.ts", route_old, "", "route.ts: /googleServices route"))

    print("   " + edit(
        root + "chrome/app/settings_strings.grdp",
        '    <message name="IDS_SETTINGS_PEOPLE" desc="Name of the settings page which manages the user\'s relationship to Google.">\n'
        '      You and Google\n',
        '    <message name="IDS_SETTINGS_PEOPLE" desc="Name of the settings page which manages the user\'s relationship to Google.">\n'
        '      You\n',
        "settings_strings.grdp: section title"))

    # Autofill's "Related services" card (LOAF-266): Google Wallet and Google
    # Account links beside the local Password Manager, which stays. The
    # Wallet pass-detection switch needs a signed-in Google account, so it
    # never shows and is left alone. M157 moved the page from Polymer to
    # Lit: .html -> .html.ts, on-click -> @click, the handlers protected.
    print("   " + edit(
        s + "autofill_page/autofill_page.html.ts",
        '    <cr-link-row id="googleWalletButton" label="$i18n{googleWalletTitle}"\n'
        '        @click="${this.onGoogleWalletRelatedServiceClick_}"\n'
        '        start-icon="settings20:wallet" external>\n'
        '    </cr-link-row>\n'
        '    <cr-link-row id="googleAccountButton" label="$i18n{googleAccount}"\n'
        '        @click="${this.onGoogleAccountRelatedServiceClick_}"\n'
        '        start-icon="settings20:google" external>\n'
        '    </cr-link-row>\n',
        "", "autofill_page.html.ts: Wallet, Account rows"))

    print("   " + edit(
        s + "autofill_page/autofill_page.ts",
        "\n"
        "  /**\n"
        "   * Opens Wallet page in a new tab.\n"
        "   */\n"
        "  protected onGoogleWalletRelatedServiceClick_() {\n"
        "    this.metricsBrowserProxy_.recordYourSavedInfoRelatedServiceClick(\n"
        "        YourSavedInfoRelatedService.GOOGLE_WALLET);\n"
        "    OpenWindowProxyImpl.getInstance().openUrl(\n"
        "        loadTimeData.getString('googleWalletUrl'));\n"
        "  }\n"
        "\n"
        "  /**\n"
        "   * Opens Google Account page in a new tab.\n"
        "   */\n"
        "  protected onGoogleAccountRelatedServiceClick_() {\n"
        "    this.metricsBrowserProxy_.recordYourSavedInfoRelatedServiceClick(\n"
        "        YourSavedInfoRelatedService.GOOGLE_ACCOUNT);\n"
        "    OpenWindowProxyImpl.getInstance().openUrl(\n"
        "        loadTimeData.getString('googleAccountUrl'));\n"
        "  }\n",
        "", "autofill_page.ts: their click handlers"))

    # Only those handlers used it; an unused import fails the TS build.
    print("   " + edit(
        s + "autofill_page/autofill_page.ts",
        "import {OpenWindowProxyImpl} from 'chrome://resources/js/open_window_proxy.js';\n",
        "", "autofill_page.ts: OpenWindowProxyImpl"))


if __name__ == "__main__":
    main()
