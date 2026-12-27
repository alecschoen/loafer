#!/usr/bin/env python3
"""Links for other apps leave no empty window behind (LOAF-550).

  gen-app-links.py <chromium work tree>

A page can open an app's own link (zoommtg:, certumkoalaservice:) in a new tab
or a popup. The tab never gets a page: Chromium closes it once the link is
handed over, but not a popup, whose tab is its only one, and not a tab whose
link was refused in the dialog. Both go now, as long as nothing was ever
loaded in them.

What the link is handed to on Linux is linux/gen-app-links.py's.
"""
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit("error: anchor for %s found %d times in %s (want %d)"
                 % (what, src.count(old), path, count))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    print("   %s: done" % what)


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-app-links.py <chromium_src_root>")
    root = sys.argv[1]
    base = root + "/chrome/browser/external_protocol/external_protocol_handler"

    edit(base + ".h",
         "  // Checks to see if the protocol is allowed, if it is allowlisted,\n",
         "  // Loafer (LOAF-550): closes the tab or popup opened only for an app's\n"
         "  // link: nothing was ever loaded in it.\n"
         "  static void LoaferCloseEmptyTab(content::WebContents* web_contents);\n"
         "\n"
         "  // Checks to see if the protocol is allowed, if it is allowlisted,\n",
         "external_protocol_handler.h: LoaferCloseEmptyTab")

    body = (
        "  BrowserWindowInterface* browser =\n"
        "      GlobalBrowserCollection::GetInstance()->FindBrowserWithTab(web_contents);\n"
        "  if (browser && web_contents->GetController().IsInitialNavigation() &&\n"
        "      browser->GetTabStripModel()->count() > 1 &&\n"
        "      browser->GetTabStripModel()->GetIndexOfWebContents(web_contents) !=\n"
        "          TabStripModel::kNoTab) {\n"
        "    // Defer destruction of `WebContents` to avoid synchronously destroying\n"
        "    // NavigationURLLoader(Impl) here. See https://issues.chromium.org/361600654\n"
        "    content::GetUIThreadTaskRunner({})->PostTask(\n"
        "        FROM_HERE, base::BindOnce(&content::WebContents::Close,\n"
        "                                  web_contents->GetWeakPtr()));\n"
        "  }\n")
    edit(base + ".cc", body,
         "  // Loafer (LOAF-550): a popup's too, its only tab.\n"
         "  ExternalProtocolHandler::LoaferCloseEmptyTab(web_contents);\n",
         "external_protocol_handler.cc: the empty tab, by one function")
    edit(base + ".cc",
         "void ExternalProtocolHandler::LaunchUrlWithoutSecurityCheck(\n",
         "void ExternalProtocolHandler::LoaferCloseEmptyTab(\n"
         "    content::WebContents* web_contents) {\n"
         "#if !BUILDFLAG(IS_ANDROID) && !BUILDFLAG(IS_CHROMEOS)\n"
         + body.replace(
             "      browser->GetTabStripModel()->count() > 1 &&\n",
             "      (browser->GetTabStripModel()->count() > 1 ||\n"
             "       browser->GetType() == BrowserWindowInterface::TYPE_POPUP) &&\n")
         + "#endif\n"
         "}\n"
         "\n"
         "// static\n"
         "void ExternalProtocolHandler::LaunchUrlWithoutSecurityCheck(\n",
         "external_protocol_handler.cc: LoaferCloseEmptyTab")

    edit(root + "/chrome/browser/ui/views/external_protocol_dialog.cc",
         "  SetCancelCallback(base::BindOnce(\n"
         "      &ExternalProtocolHandler::RecordHandleStateMetrics,\n"
         "      false /* checkbox_selected */, ExternalProtocolHandler::BLOCK));\n"
         "  SetCloseCallback(base::BindOnce(\n"
         "      &ExternalProtocolHandler::RecordHandleStateMetrics,\n"
         "      false /* checkbox_selected */, ExternalProtocolHandler::BLOCK));\n",
         "  // Loafer (LOAF-550): refused, an empty tab or popup goes as well.\n"
         "  auto refused = [](base::WeakPtr<content::WebContents> contents) {\n"
         "    ExternalProtocolHandler::RecordHandleStateMetrics(\n"
         "        false /* checkbox_selected */, ExternalProtocolHandler::BLOCK);\n"
         "    if (contents) {\n"
         "      ExternalProtocolHandler::LoaferCloseEmptyTab(contents.get());\n"
         "    }\n"
         "  };\n"
         "  SetCancelCallback(base::BindOnce(refused, web_contents_));\n"
         "  SetCloseCallback(base::BindOnce(refused, web_contents_));\n",
         "external_protocol_dialog.cc: refused")


if __name__ == "__main__":
    main()
