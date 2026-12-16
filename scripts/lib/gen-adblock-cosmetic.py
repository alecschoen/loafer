#!/usr/bin/env python3
"""The ad blocker's hiding rules (LOAF-383) and scriptlets (LOAF-384): wired
into Blink, the browser and the renderer.

  gen-adblock-cosmetic.py <chromium work tree>

The message is blink.mojom.LoaferAdblockCosmetic (overrides/third_party/
blink/public/mojom/loafer/loafer_adblock.mojom); the browser answers it in
chrome/browser/ui/loafer/adblock/adblock_cosmetic.* (its sources join the ui
target in gen-shell.py), the renderer asks and inserts in chrome/renderer/
loafer/adblock_cosmetic.*. This adds:

  - Blink's mojom list: loafer_adblock.mojom, beside loafer_widevine.mojom;
  - chrome_browser_interface_binders.cc: bound for every frame, beside
    Widevine's host;
  - chrome/renderer: the sources, one per frame from
    ChromeContentRendererClient::RenderFrameCreated, and the scriptlets run
    from its RunScriptsAtDocumentStart.

Run after gen-widevine-prompt.py, whose lines it is anchored beside. Every
edit is anchored; a missing anchor is an error, not a silent skip.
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
        sys.exit("usage: gen-adblock-cosmetic.py <chromium_src_root>")
    root = sys.argv[1]

    # 1. Blink: the message.
    edit(root + "/third_party/blink/public/mojom/BUILD.gn",
         '    "loafer/loafer_widevine.mojom",\n',
         '    "loafer/loafer_adblock.mojom",\n'
         '    "loafer/loafer_widevine.mojom",\n',
         "blink mojom BUILD.gn: loafer_adblock.mojom")

    # 2. The browser: bound for every frame.
    binders = root + "/chrome/browser/chrome_browser_interface_binders.cc"
    edit(binders,
         '#include "chrome/browser/ui/loafer/widevine/widevine_prompt.h"\n',
         '#include "chrome/browser/ui/loafer/adblock/adblock_cosmetic.h"\n'
         '#include "chrome/browser/ui/loafer/widevine/widevine_prompt.h"\n',
         "binders: adblock include")
    # After the Widevine host's desktop-only block: the blocker is on
    # Android too (LMOB-6).
    edit(binders,
         '      &loafer::BindLoaferWidevineHost);\n'
         '#endif\n',
         '      &loafer::BindLoaferWidevineHost);\n'
         '#endif\n'
         '  // Loafer (LOAF-383): the ad blocker\'s hiding rules for a document.\n'
         '  map->Add<blink::mojom::LoaferAdblockCosmetic>(\n'
         '      &loafer::adblock::BindCosmetic);\n',
         "binders: LoaferAdblockCosmetic")

    # 3. The renderer: one per frame.
    client = root + "/chrome/renderer/chrome_content_renderer_client.cc"
    edit(client,
         '#include "chrome/renderer/chrome_render_frame_observer.h"\n',
         '#include "chrome/renderer/chrome_render_frame_observer.h"\n'
         '#include "chrome/renderer/loafer/adblock_cosmetic.h"\n',
         "renderer client: include")
    edit(client,
         '  new prerender::NoStatePrefetchRenderFrameObserver(render_frame);\n',
         '  new prerender::NoStatePrefetchRenderFrameObserver(render_frame);\n'
         '\n'
         '  // Loafer (LOAF-383): the ad blocker\'s hiding rules, asked for as\n'
         '  // each document starts. Owns itself.\n'
         '  new loafer::AdblockCosmetic(render_frame);\n',
         "renderer client: AdblockCosmetic")
    # LOAF-384: the scriptlets, before the page's first script -- and before
    # extensions', after which the frame may be gone.
    edit(client,
         'void ChromeContentRendererClient::RunScriptsAtDocumentStart(\n'
         '    content::RenderFrame* render_frame) {\n',
         'void ChromeContentRendererClient::RunScriptsAtDocumentStart(\n'
         '    content::RenderFrame* render_frame) {\n'
         '  // Loafer (LOAF-384): the ad blocker\'s scriptlets.\n'
         '  loafer::AdblockCosmetic::RunScriptlets(render_frame);\n',
         "renderer client: scriptlets at document start")
    edit(root + "/chrome/renderer/BUILD.gn",
         '    "chrome_content_renderer_client.h",\n',
         '    "chrome_content_renderer_client.h",\n'
         '    "loafer/adblock_cosmetic.cc",\n'
         '    "loafer/adblock_cosmetic.h",\n',
         "renderer BUILD.gn: adblock_cosmetic")


if __name__ == "__main__":
    main()
