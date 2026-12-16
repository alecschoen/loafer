#!/usr/bin/env python3
"""Product identity edits that are not the BRANDING file or icons.

Called by scripts/gen-branding.sh with values from config.sh, so a rename
carries all of it. Each edit is idempotent and anchored on text upstream has
kept stable across milestones; a missing anchor is a hard error rather than a
silent no-op, because a silently skipped branding edit looks exactly like a
successful build.

  1. omnibox     chrome/browser/autocomplete/chrome_autocomplete_provider_client.cc
                 BuiltinProvider builds every chrome:// suggestion by prefixing
                 GetEmbedderRepresentationOfAboutScheme() onto its host list.
                 Point it at our scheme and loafer:// autocompletes exactly as
                 chrome:// did. chrome:// keeps working, it just stops being
                 suggested.

  2. strings     chrome/app/chromium_strings.grd
                 Replace every "Chromium" with the product name, not just
                 IDS_PRODUCT_NAME. Affordable because this patch is GENERATED:
                 on a Chromium upgrade we regenerate from pristine rather than
                 merging, so its size costs nothing to maintain.

  3. names       the executable (chrome/BUILD.gn, chrome_constants.cc;
                 loafer.exe on Windows, LOAF-475), the
                 profile lock (process_singleton_posix.cc), the crash handler
                 (components/crash/core/app/BUILD.gn) and the temp-file
                 prefix (file_util_posix.cc): loafer, and BUNDLE_ID for the
                 prefix (LOAF-179). On Windows, kChromeVersion and GN's
                 chrome_version_full are Loafer's version (LOAF-495).

The Linux-only names -- the desktop file and WM_CLASS, the crash handler's
path, the app id and portal session, the icon, the installer's files, the
media controls' D-Bus name and the default data folder -- are
scripts/lib/linux/gen-identity.py's (patches/30-linux).
"""
import re
import sys


def edit(path, old, new, what, allow_missing=False):
    src = open(path, encoding="utf-8").read()
    if new in src:
        return "%s: already applied" % what
    if old not in src:
        if allow_missing:
            return "%s: ANCHOR MISSING (skipped)" % what
        sys.exit("error: %s anchor not found in %s" % (what, path))
    open(path, "w", encoding="utf-8").write(src.replace(old, new, 1))
    return "%s: done" % what


def omnibox_scheme(path, scheme):
    old = (
        "ChromeAutocompleteProviderClient::GetEmbedderRepresentationOfAboutScheme()\n"
        "    const {\n"
        "  return content::kChromeUIScheme;\n"
        "}"
    )
    new = (
        "ChromeAutocompleteProviderClient::GetEmbedderRepresentationOfAboutScheme()\n"
        "    const {\n"
        "  // BuiltinProvider prefixes this scheme onto every builtin host to build\n"
        "  // omnibox suggestions, so returning our own scheme is what makes\n"
        "  // \"%s://set...\" autocomplete to \"%s://settings\". chrome:// URLs\n"
        "  // still resolve -- they simply stop being suggested.\n"
        "  return \"%s\";\n"
        "}"
    ) % (scheme, scheme, scheme)
    return edit(path, old, new, "omnibox scheme")


# The user-type builtins list (GetBuiltinsToProvideAsUserTypes) is handled by
# gen-internal-urls.py, which derives every entry from the upstream constants.
# An earlier version here rewrote two of the four entries as literals, which is
# how a half-branded suggestion list shipped.


def omnibox_builtin_relevance(path):
    old = "const int BuiltinProvider::kRelevance = 860;"
    new = (
        "// Loafer: 860 loses to history/shortcut matches (1200-1400), which is why\n"
        "// stale chrome:// history outranked correct loafer:// suggestions for\n"
        "// scheme-prefixed input. 1330 wins against ordinary history while still\n"
        "// losing to an exact what-you-typed URL (1400+).\n"
        "const int BuiltinProvider::kRelevance = 1330;"
    )
    return edit(path, old, new, "builtin relevance")


def product_icon(path, product):
    """cr:chrome-product -- the Chromium logo as an INLINE SVG PATH in shared
    WebUI resources. Immune to every pak replacement; shows on the settings
    About menu row (and certificate manager, context hub). Replaced with the
    product arch, transformed into the icon set's 960-unit coordinate space."""
    old_needle = '<g id="chrome-product" viewBox="0 -960 960 960">'
    src = open(path, encoding="utf-8").read()
    if old_needle not in src:
        sys.exit("error: chrome-product icon anchor not found in " + path)
    start = src.index(old_needle)
    end = src.index("</g>", start) + len("</g>")
    arch = (
        '<g id="chrome-product" viewBox="0 -960 960 960">\n'
        '        <g transform="translate(0,-960) scale(0.9375)">'
        '<path fill-rule="evenodd" d="M408.6 817.5C402.9 817.2 397.1 817.8 391.4 817.5C385.8 817.2 380.2 816.4 374.5 815.8C368.9 815.3 363.3 814.5 357.6 814.2C351.9 813.9 346.1 814.4 340.5 814.1C334.8 813.8 329.2 813 323.5 812.4C317.9 811.9 312.2 811.3 306.6 810.7C301 810.2 295.3 809.6 289.7 809C284 808.5 278.4 807.9 272.8 807.4C267.1 806.8 261.5 806.2 255.8 805.7C250.2 805.1 244.5 804.6 238.9 804C233.3 803.3 227.7 802.6 222 801.8C216.4 801 210.9 799.9 205.3 798.9C199.7 797.9 194.1 797 188.5 796C182.9 795.1 177.3 794.3 171.7 793.2C166.2 792 160.5 790.7 155.1 789C149.7 787.3 144.4 785.3 139.3 783.1C134.2 780.8 129 778.4 124.3 775.4C119.5 772.4 114.7 769.2 110.7 765.3C106.7 761.4 103.2 756.9 100.2 752.2C97.1 747.5 94.5 742.5 92.4 737.3C90.4 732.1 88.5 726.6 87.6 721.1C86.8 715.6 87.1 709.8 87.2 704.2C87.3 698.6 87.5 692.9 88.4 687.4C89.3 681.9 90.5 676.2 92.4 671C94.3 665.7 96.8 660.7 99.7 655.9C102.5 651.1 105.9 646.4 109.5 642.1C113.2 637.9 117.2 634.1 121.4 630.4C125.7 626.7 130.2 623.3 134.9 620.2C139.5 617 144.5 614.3 149.5 611.6C154.5 609 159.6 606.6 164.7 604.4C169.9 602.1 175.1 600 180.4 598.1C185.7 596.2 191.1 594.5 196.5 592.8C201.9 591.2 207.4 589.7 212.8 588C218.2 586.3 223.6 584.6 228.9 582.7C234.2 580.8 239.4 578.6 244.7 576.7C250 574.7 255.4 573.2 260.6 571C265.8 568.9 270.8 566.3 275.8 563.8C280.9 561.3 285.9 558.8 290.9 556.1C295.8 553.4 300.7 550.5 305.5 547.6C310.4 544.7 315.2 541.7 320 538.6C324.7 535.5 329.3 532.2 333.9 528.9C338.4 525.5 342.8 522 347.2 518.5C351.6 515 356.1 511.6 360.3 508C364.6 504.4 368.5 500.4 372.7 496.7C376.9 493 381.3 489.6 385.4 485.8C389.5 482 393.4 478 397.3 474C401.2 470 404.9 465.9 408.7 461.8C412.6 457.8 416.4 453.7 420.3 449.7C424.2 445.8 428.4 442.1 432.2 438C436 433.9 439.3 429.3 443.1 425.2C446.9 421.1 451 417.4 455 413.5C458.9 409.6 462.7 405.5 466.9 401.7C471 398 475.6 394.7 479.7 390.9C483.8 387.1 487.3 382.8 491.5 379.1C495.7 375.4 500.4 372.2 504.8 368.7C509.2 365.2 513.5 361.6 517.9 358.1C522.3 354.7 526.6 351.1 531.2 347.8C535.8 344.5 540.7 341.5 545.5 338.4C550.3 335.4 555 332.3 559.9 329.4C564.8 326.6 569.7 323.9 574.8 321.3C579.8 318.8 585 316.6 590.1 314.3C595.2 312.1 600.4 309.8 605.6 307.7C610.9 305.7 616.2 303.9 621.6 302.3C627.1 300.7 632.7 299.5 638.3 298.2C643.8 296.9 649.3 295.4 654.9 294.5C660.5 293.6 666.2 293.1 671.9 292.8C677.5 292.5 683.3 292.8 689 292.8C694.7 292.8 700.5 292.5 706.1 292.8C711.8 293.1 717.5 293.6 723.1 294.5C728.7 295.4 734.2 296.8 739.7 298.2C745.3 299.6 750.8 301 756.2 302.8C761.5 304.5 766.8 306.4 772 308.7C777.1 311 782.1 313.7 787 316.4C792 319.1 797 321.8 801.7 324.9C806.4 328 810.9 331.5 815.2 335C819.6 338.5 823.6 342.4 827.8 346.1C831.9 349.8 836.2 353.4 840.1 357.4C844 361.3 847.8 365.5 851.3 369.8C854.9 374.1 858.2 378.7 861.5 383.3C864.8 387.8 868 392.6 871 397.4C874.1 402.1 876.8 407 879.7 411.9C882.5 416.7 885.5 421.5 888.1 426.5C890.7 431.4 893 436.5 895.3 441.6C897.6 446.7 899.6 451.9 901.8 457C903.9 462.2 906.3 467.2 908.2 472.5C910.2 477.7 911.8 483.1 913.6 488.4C915.3 493.8 916.9 499.1 918.5 504.5C920.1 509.9 921.6 515.4 923 520.8C924.5 526.3 925.9 531.8 927.2 537.3C928.4 542.8 929.5 548.3 930.5 553.8C931.5 559.4 932.4 564.9 933.4 570.5C934.4 576 935.5 581.5 936.3 587.1C937.2 592.6 937.9 598.2 938.5 603.8C939.2 609.3 939.8 614.9 940.2 620.5C940.7 626.1 941 631.7 941.3 637.4C941.6 643 941.8 648.6 941.9 654.2C942 659.9 941.9 665.6 941.9 671.2C941.9 676.9 942.1 682.5 941.9 688.2C941.8 693.8 941.3 699.4 940.9 705C940.5 710.6 940.3 716.2 939.6 721.8C938.9 727.4 938.1 733 936.7 738.4C935.3 743.8 933.2 749.1 931 754.2C928.8 759.3 926.4 764.5 923.3 769.1C920.1 773.7 916.3 777.9 912.3 781.8C908.3 785.6 903.8 789.2 899.1 792.2C894.3 795.2 889.2 797.6 884 799.7C878.8 801.8 873.3 803.4 867.8 805C862.4 806.5 856.9 807.8 851.3 809C845.8 810.3 840.2 811.5 834.6 812.3C829 813.2 823.3 813.4 817.7 814.1C812.1 814.8 806.5 815.9 800.9 816.5C795.2 817.1 789.5 817.2 783.9 817.7C778.2 818.2 772.6 818.7 766.9 819.2C761.3 819.7 755.7 820.6 750 820.9C744.3 821.2 738.5 820.6 732.9 820.9C727.2 821.2 721.6 822.3 715.9 822.6C710.3 822.9 704.5 822.3 698.8 822.6C693.1 822.9 687.6 824 681.9 824.3C676.2 824.6 670.5 824.3 664.8 824.3C659 824.3 653.3 824.3 647.6 824.3C641.9 824.3 636.2 824.3 630.5 824.3C624.8 824.3 619.1 824.3 613.4 824.3C607.6 824.3 601.9 824.3 596.2 824.3C590.5 824.3 584.8 824.3 579.1 824.3C573.4 824.3 567.7 824.3 561.9 824.3C556.2 824.3 550.5 824.6 544.8 824.3C539.1 824 533.6 822.9 527.9 822.6C522.2 822.3 516.5 822.6 510.8 822.6C505 822.6 499.3 822.9 493.6 822.6C487.9 822.3 482.4 821.2 476.7 820.9C471 820.6 465.2 821.2 459.6 820.9C453.9 820.6 448.3 819.5 442.6 819.2C437 818.9 431.2 819.5 425.5 819.2C419.8 818.9 414.3 817.8 408.6 817.5ZM213.7 724.4C219.3 725.4 224.8 726.4 230.4 727.3C236 728.1 241.6 728.8 247.2 729.5C252.8 730.1 258.4 730.6 264 731.2C269.6 731.8 275.2 732.3 280.8 732.9C286.5 733.4 292.1 734 297.7 734.6C303.3 735.1 308.9 735.7 314.5 736.3C320.1 736.8 325.7 737.6 331.4 737.9C337 738.2 342.8 737.7 348.4 738C354.1 738.3 359.7 739.1 365.3 739.6C370.9 740.2 376.5 741 382.1 741.3C387.7 741.7 393.4 741.7 399.1 742C404.7 742.2 410.4 742.6 416 743C421.6 743.4 427.2 744.1 432.9 744.4C438.5 744.7 444.2 744.5 449.9 744.7C455.6 744.9 461.2 745.3 466.8 745.6C472.5 745.9 478.1 746.3 483.8 746.4C489.5 746.6 495.2 746.1 500.8 746.4C506.5 746.7 512 747.8 517.7 748.1C523.3 748.4 529.1 748.1 534.7 748.1C540.4 748.1 546.1 748.1 551.8 748.1C557.5 748.1 563.2 748.1 568.8 748.1C574.5 748.1 580.2 748.1 585.9 748.1C591.6 748.1 597.3 748.1 603 748.1C608.6 748.1 614.3 748.1 620 748.1C625.7 748.1 631.4 748.1 637.1 748.1C642.7 748.1 648.4 748.1 654.1 748.1C659.8 748.1 665.5 748.1 671.2 748.1C676.8 748.1 682.5 748.1 688.2 748.1C693.9 748.1 699.6 748.4 705.3 748.1C710.9 747.8 716.5 746.7 722.1 746.4C727.8 746.1 733.5 746.5 739.2 746.4C744.8 746.3 750.5 746.1 756.1 745.9C761.8 745.6 767.4 745.2 773.1 744.7C778.7 744.3 784.3 743.6 789.9 743C795.5 742.5 801.1 742 806.7 741.3C812.3 740.7 818 740 823.5 738.9C829 737.8 834.6 736.6 839.9 734.9C845.2 733.1 850.8 731.4 855.4 728.5C860.1 725.6 864.5 721.7 867.9 717.4C871.4 713.1 874 708 876 702.8C878.1 697.7 879.2 692 880.1 686.6C881.1 681.1 881.5 675.5 881.8 669.9C882.1 664.3 882.3 658.6 882.1 653C881.9 647.4 881 641.9 880.4 636.3C879.8 630.8 879.3 625.2 878.7 619.7C878.2 614.1 877.7 608.5 877 603C876.3 597.5 875.6 591.9 874.6 586.4C873.7 580.9 872.5 575.4 871.3 569.9C870.1 564.5 868.6 559.1 867.2 553.7C865.8 548.3 864.3 542.8 862.7 537.5C861 532.1 859.2 526.8 857.4 521.6C855.6 516.3 853.9 511 851.7 505.9C849.6 500.8 846.9 495.8 844.5 490.8C842.1 485.8 839.9 480.7 837.2 475.8C834.6 470.9 831.7 466.1 828.7 461.4C825.7 456.7 822.5 451.9 819.2 447.3C815.9 442.8 812.4 438.4 808.7 434.3C805 430.2 800.9 426.5 796.9 422.6C792.9 418.8 789 414.8 784.7 411.3C780.3 407.8 775.6 404.6 770.8 401.6C766.1 398.6 761.2 395.7 756.2 393.2C751.2 390.8 746 388.6 740.7 386.9C735.3 385.1 729.8 383.6 724.3 382.5C718.7 381.4 713.1 380.8 707.5 380.3C701.9 379.8 696.3 379.3 690.6 379.6C685 379.8 679.4 380.6 673.8 381.6C668.3 382.6 662.7 383.8 657.2 385.3C651.8 386.8 646.4 388.5 641.2 390.5C636 392.6 631 395 626 397.6C621 400.1 616.1 402.8 611.2 405.6C606.4 408.4 601.5 411.4 596.8 414.5C592.2 417.7 587.8 421.2 583.3 424.6C578.9 428 574.5 431.4 570.2 435C565.8 438.5 561.5 442 557.4 445.8C553.3 449.5 549.4 453.5 545.6 457.5C541.8 461.5 538.2 465.8 534.4 469.8C530.6 473.9 526.7 477.8 522.9 481.8C519.2 485.9 515.5 490.1 511.9 494.3C508.2 498.5 504.5 502.7 500.9 506.9C497.3 511.1 493.6 515.3 490.1 519.6C486.5 523.9 483.2 528.3 479.6 532.6C476.1 536.9 472.4 541.1 468.8 545.3C465.2 549.5 461.6 553.8 457.9 558C454.3 562.2 450.7 566.4 446.9 570.5C443.1 574.5 439 578.2 435.1 582.2C431.3 586.2 427.7 590.5 423.8 594.4C419.8 598.3 415.5 601.8 411.5 605.7C407.5 609.5 403.9 613.8 399.7 617.4C395.5 621 390.7 624.1 386.2 627.5C381.8 630.9 377.5 634.4 373.1 637.8C368.6 641.2 364.2 644.7 359.6 647.9C354.9 651 350 653.8 345.2 656.8C340.4 659.8 335.6 662.9 330.8 665.7C325.9 668.6 321 671.3 316 673.8C311 676.3 305.8 678.3 300.7 680.6C295.6 682.9 290.6 685.4 285.4 687.6C280.3 689.8 275 691.6 269.8 693.6C264.5 695.6 259.3 697.7 254.1 699.6C248.8 701.5 243.4 703.1 238 704.9C232.7 706.6 227.4 708.4 222 710.1C216.6 711.8 210 713 205.8 714.9C201.6 716.9 195.7 720 197 721.6C198.3 723.1 208.1 723.5 213.7 724.4Z"/>'
        '</g>\n'
        '      </g>'
    )
    if arch in src:
        return "product icon: already applied"
    src = src[:start] + arch + src[end:]
    open(path, "w", encoding="utf-8").write(src)
    return "product icon: done"


def product_strings(path, product):
    """Replace Chromium -> product in user-visible text only.

    Deliberately NOT touching:
      - the <translations> block: those are .xtb filenames on disk
      - desc="..." attributes: notes to translators, never shown to a user
      - URLs, and chromium.org anywhere

    Whole-file, not line-by-line: desc="..." routinely spans several lines in
    this file, so a line-scoped regex silently fails to match the ones that do.
    """
    src = open(path, encoding="utf-8").read()
    if "Chromium" not in src:
        return "strings: already applied"

    protected = []

    def stash(m):
        protected.append(m.group(0))
        return "\x01P%d\x01" % (len(protected) - 1)

    # Order matters only in that everything stashed is restored in REVERSE
    # below. A later pattern can capture a region that already contains an
    # earlier placeholder; restoring ascending would then put the inner text
    # back before the outer text re-inserted a reference to it, leaving a raw
    # placeholder in the output.
    src = re.sub(r"<translations>.*?</translations>", stash, src, flags=re.S)
    src = re.sub(r'desc="[^"]*"', stash, src, flags=re.S)
    src = re.sub(r"[a-z]+://[^\s\"<]+", stash, src)
    src = re.sub(r"chromium\.org", stash, src)

    src, replaced = re.subn(r"\bChromium\b", product, src)

    for i in range(len(protected) - 1, -1, -1):
        src = src.replace("\x01P%d\x01" % i, protected[i])

    # A surviving placeholder means a restore was missed, which would write a
    # control character into a build input and fail in a confusing place.
    if "\x01" in src:
        sys.exit("error: unrestored placeholder in %s -- refusing to write" % path)

    open(path, "w", encoding="utf-8").write(src)
    return "strings: %d replaced" % replaced


# Every file in the tree carrying branded user-visible strings. grd files
# pull in .grdp parts via <part>, which a rewrite of the parent NEVER touches
# -- settings_chromium_strings.grdp hid 145 "Chromium"s that way and shipped
# an About page saying "About Chromium" in an otherwise-branded build.
BRANDED_STRING_FILES = [
    "chrome/app/chromium_strings.grd",
    "chrome/app/settings_chromium_strings.grdp",
    "components/components_chromium_strings.grd",
]


def process_names(root, lower, app_id):
    """The names the desktop sees (LOAF-179, Alec 2026-09-28). A Linux process
    is named after its executable, and every helper is exec'd from the same
    file, so all ~20 processes said "chrome"; the crash handler
    "chrome_crashpad". And GetAppName() gave systemd's scope
    (app-org.chromium.Chromium-PID.scope), the portal registration and temp
    files org.chromium.Chromium, for which no desktop file exists. Upstream's
    installer ships a hidden org.chromium.Chromium.desktop beside the menu
    entry for exactly this; Loafer's packaging installs a hidden
    <app_id>.desktop beside loafer.desktop, which keeps the default-browser
    setting (packaging/, install-desktop.sh). The names only Linux
    builds use are scripts/lib/linux/gen-identity.py's."""
    out = []
    out.append(edit(root + "/chrome/BUILD.gn",
                    '  } else {\n    _chrome_output_name = "chrome"\n  }\n',
                    '  } else {\n'
                    '    # Loafer (LOAF-179): the process name is the executable\'s.\n'
                    '    _chrome_output_name = "%s"\n'
                    '  }\n' % lower,
                    "executable name"))
    # The Linux symbol targets name both files; GN checks each is generated.
    out.append(edit(root + "/chrome/BUILD.gn",
                    '    extract_symbols("chrome_symbols") {\n'
                    '      binary = "$root_out_dir/chrome"\n',
                    '    extract_symbols("chrome_symbols") {\n'
                    '      binary = "$root_out_dir/%s"  # Loafer (LOAF-179)\n' % lower,
                    "symbols: executable"))
    out.append(edit(root + "/chrome/BUILD.gn",
                    '    extract_symbols("chrome_crashpad_symbols") {\n'
                    '      binary = "$root_out_dir/chrome_crashpad_handler"\n',
                    '    extract_symbols("chrome_crashpad_symbols") {\n'
                    '      binary = "$root_out_dir/%s_crashpad_handler"  # Loafer (LOAF-179)\n' % lower,
                    "symbols: crash handler"))
    out.append(edit(root + "/chrome/common/chrome_constants.cc",
                    '#elif BUILDFLAG(IS_POSIX)\n'
                    'const base::FilePath::CharType kBrowserProcessExecutableName[] = FPL("chrome");\n',
                    '#elif BUILDFLAG(IS_POSIX)\n'
                    '// Loafer (LOAF-179): chrome/BUILD.gn names the executable so.\n'
                    'const base::FilePath::CharType kBrowserProcessExecutableName[] = FPL("%s");\n' % lower,
                    "executable name constant"))
    # The profile lock: a holder whose executable has another name is taken
    # for dead and its lock removed -- so a 0.1 still running, named
    # "chrome", would get a second browser on its profile from 0.2.
    out.append(edit(root + "/chrome/browser/process_singleton_posix.cc",
                    "  base::FilePath other_chrome_path(base::GetProcessExecutablePath(pid));\n"
                    "  return (!other_chrome_path.empty() &&\n"
                    "          other_chrome_path.BaseName() ==\n"
                    "              base::FilePath(chrome::kBrowserProcessExecutableName));\n",
                    "  base::FilePath other_chrome_path(base::GetProcessExecutablePath(pid));\n"
                    "  // Loafer (LOAF-179): builds before 0.2 were named \"chrome\"; one of\n"
                    "  // those holding the profile is alive, not a stale lock.\n"
                    "  return (!other_chrome_path.empty() &&\n"
                    "          (other_chrome_path.BaseName() ==\n"
                    "               base::FilePath(chrome::kBrowserProcessExecutableName) ||\n"
                    "           other_chrome_path.BaseName() == base::FilePath(\"chrome\")));\n",
                    "profile lock: both names"))
    out.append(edit(root + "/components/crash/core/app/BUILD.gn",
                    '  executable("chrome_crashpad_handler") {\n'
                    '    sources = [ "chrome_crashpad_handler.cc" ]\n',
                    '  executable("chrome_crashpad_handler") {\n'
                    '    sources = [ "chrome_crashpad_handler.cc" ]\n'
                    '    if (is_linux) {\n'
                    '      # Loafer (LOAF-179), as crashpad_linux.cc looks for it.\n'
                    '      output_name = "%s_crashpad_handler"\n'
                    '    }\n' % lower,
                    "crash handler name"))
    # Windows (LOAF-475): loafer.exe. The link writes initialexe/, which
    # reorder_imports rewrites into the out dir (its script's names are
    # scripts/lib/win/gen-identity.py's). The DLLs keep Chromium's names.
    out.append(edit(root + "/chrome/BUILD.gn",
                    '  if (is_win) {\n    _chrome_output_name = "initialexe/chrome"\n',
                    '  if (is_win) {\n'
                    '    # Loafer (LOAF-475): loafer.exe, as Linux\'s loafer.\n'
                    '    _chrome_output_name = "initialexe/%s"\n' % lower,
                    "executable name (Windows)"))
    out.append(edit(root + "/chrome/BUILD.gn",
                    '    inputs = [\n'
                    '      "$root_out_dir/initialexe/chrome.exe",\n'
                    '      "$root_out_dir/initialexe/chrome.exe.pdb",\n'
                    '    ]\n'
                    '    outputs = [\n'
                    '      "$root_out_dir/chrome.exe",\n'
                    '      "$root_out_dir/chrome.exe.pdb",\n'
                    '    ]\n',
                    '    inputs = [\n'
                    '      "$root_out_dir/initialexe/%s.exe",  # Loafer (LOAF-475)\n'
                    '      "$root_out_dir/initialexe/%s.exe.pdb",\n'
                    '    ]\n'
                    '    outputs = [\n'
                    '      "$root_out_dir/%s.exe",\n'
                    '      "$root_out_dir/%s.exe.pdb",\n'
                    '    ]\n' % (lower, lower, lower, lower),
                    "reorder_imports: files"))
    # Windows looks for <exe name>.VisualElementsManifest.xml beside the
    # executable; Loafer's is in overrides/.
    out.append(edit(root + "/chrome/BUILD.gn",
                    '    "app/visual_elements_resources/chrome.VisualElementsManifest.xml",\n',
                    '    # Loafer (LOAF-475): named after loafer.exe, in overrides/.\n'
                    '    "app/visual_elements_resources/%s.VisualElementsManifest.xml",\n' % lower,
                    "visual elements manifest"))
    out.append(edit(root + "/chrome/common/chrome_constants.cc",
                    '#if BUILDFLAG(IS_WIN)\n'
                    'const base::FilePath::CharType kBrowserProcessExecutableName[] =\n'
                    '    FPL("chrome.exe");\n'
                    'const base::FilePath::CharType kHelperProcessExecutableName[] =\n'
                    '    FPL("chrome.exe");\n',
                    '#if BUILDFLAG(IS_WIN)\n'
                    '// Loafer (LOAF-475): chrome/BUILD.gn names the executable so.\n'
                    'const base::FilePath::CharType kBrowserProcessExecutableName[] =\n'
                    '    FPL("%s.exe");\n'
                    'const base::FilePath::CharType kHelperProcessExecutableName[] =\n'
                    '    FPL("%s.exe");\n' % (lower, lower),
                    "executable name constants (Windows)"))
    out.append(edit(root + "/chrome/common/chrome_constants.cc",
                    '#if BUILDFLAG(IS_WIN)\n'
                    'const base::FilePath::CharType kBrowserProcessExecutablePath[] =\n'
                    '    FPL("chrome.exe");\n'
                    'const base::FilePath::CharType kHelperProcessExecutablePath[] =\n'
                    '    FPL("chrome.exe");\n',
                    '#if BUILDFLAG(IS_WIN)\n'
                    'const base::FilePath::CharType kBrowserProcessExecutablePath[] =\n'
                    '    FPL("%s.exe");  // Loafer (LOAF-475)\n'
                    'const base::FilePath::CharType kHelperProcessExecutablePath[] =\n'
                    '    FPL("%s.exe");\n' % (lower, lower),
                    "executable path constants (Windows)"))
    # Loafer's version as Windows' (LOAF-495): kChromeVersion is the folder
    # an installed loafer.exe loads chrome.dll from, and must match the
    # installer's archive and the version resources, which
    # win/gen-installer.py points at chrome/LOAFER_VERSION too (written by
    # scripts/build.sh). Not chrome_version.h itself: its CHROME_VERSION_MAJOR
    # is flag expiry's and others', which need Chromium's -- a header of its
    # own, overrides/chrome/common/loafer_install_version.h.in, read by
    # chrome_constants.cc alone, so one file recompiles per version.
    out.append(edit(root + "/chrome/common/BUILD.gn",
                    '# Separate out the constants that aren\'t intermingled with or dependent on code\n',
                    'if (is_win) {\n'
                    '  # Loafer (LOAF-495): its version as Windows sees it, kChromeVersion.\n'
                    '  process_version("loafer_install_version") {\n'
                    '    sources = [\n'
                    '      "//chrome/VERSION",\n'
                    '      "//chrome/LOAFER_VERSION",\n'
                    '    ]\n'
                    '    template_file = "loafer_install_version.h.in"\n'
                    '    output = "$target_gen_dir/loafer_install_version.h"\n'
                    '  }\n'
                    '}\n'
                    '\n'
                    '# Separate out the constants that aren\'t intermingled with or dependent on code\n',
                    "kChromeVersion's header (Windows)"))
    out.append(edit(root + "/chrome/common/BUILD.gn",
                    '  if (is_win) {\n'
                    '    sources += [ "chrome_icon_resources_win.h" ]\n'
                    '  }\n',
                    '  if (is_win) {\n'
                    '    sources += [ "chrome_icon_resources_win.h" ]\n'
                    '    deps += [ ":loafer_install_version" ]  # Loafer (LOAF-495)\n'
                    '  }\n',
                    "kChromeVersion's header: dep (Windows)"))
    out.append(edit(root + "/chrome/common/chrome_constants.cc",
                    'const char kChromeVersion[] = CHROME_VERSION_STRING;\n',
                    '#if BUILDFLAG(IS_WIN)\n'
                    '// Loafer (LOAF-495): Windows\' version is Loafer\'s, the installed\n'
                    '// version folder\'s name; what sites see stays Chromium\'s.\n'
                    'const char kChromeVersion[] = LOAFER_INSTALL_VERSION_STRING;\n'
                    '#else\n'
                    'const char kChromeVersion[] = CHROME_VERSION_STRING;\n'
                    '#endif\n',
                    "kChromeVersion (Windows)"))
    out.append(edit(root + "/chrome/common/chrome_constants.cc",
                    '#include "chrome/common/chrome_version.h"\n',
                    '#include "chrome/common/chrome_version.h"\n'
                    '\n'
                    '#if BUILDFLAG(IS_WIN)\n'
                    '#include "chrome/common/loafer_install_version.h"  // Loafer (LOAF-495)\n'
                    '#endif\n',
                    "kChromeVersion's header: include (Windows)"))
    # And GN's chrome_version_full alone: the version folder's assembly
    # manifest, <version>.manifest, is named by it, and the installer's
    # archive looks for it by the archive's version. Not the major, minor,
    # build and patch beside it: the policy generator and others need
    # Chromium's (a major of 0 broke the policy templates' build).
    out.append(edit(root + "/chrome/version.gni",
                    'chrome_version_full = _result.full\n',
                    'chrome_version_full = _result.full\n'
                    'if (is_win) {\n'
                    '  # Loafer (LOAF-495): the Windows version is Loafer\'s, read after\n'
                    '  # VERSION; only the full string, the parts below stay Chromium\'s.\n'
                    '  chrome_version_full =\n'
                    '      exec_script("//build/util/version.py",\n'
                    '                  [\n'
                    '                    "-f",\n'
                    '                    rebase_path(chrome_version_file, root_build_dir),\n'
                    '                    "-f",\n'
                    '                    rebase_path("//chrome/LOAFER_VERSION", root_build_dir),\n'
                    '                    "-t",\n'
                    '                    "@MAJOR@.@MINOR@.@BUILD@.@PATCH@",\n'
                    '                  ],\n'
                    '                  "trim string",\n'
                    '                  [\n'
                    '                    chrome_version_file,\n'
                    '                    "//chrome/LOAFER_VERSION",\n'
                    '                  ])\n'
                    '}\n',
                    "version.gni: Loafer's version (Windows)"))
    out.append(edit(root + "/base/files/file_util_posix.cc",
                    '#else\n  std::string_view prefix = "org.chromium.Chromium";\n#endif\n'
                    '  return FilePath(StrCat({hidden ? "." : "", prefix, ".", identifier}));\n',
                    '#else\n  std::string_view prefix = "%s";  // Loafer (LOAF-179)\n#endif\n'
                    '  return FilePath(StrCat({hidden ? "." : "", prefix, ".", identifier}));\n' % app_id,
                    "temp file prefix"))
    return out


def main():
    if len(sys.argv) != 6:
        sys.exit("usage: gen-identity.py <src_root> <scheme> <lower> <Product> <app id>")
    root, scheme, lower, product, app_id = sys.argv[1:6]
    print("   " + omnibox_scheme(
        root + "/chrome/browser/autocomplete/chrome_autocomplete_provider_client.cc",
        scheme))
    print("   " + omnibox_builtin_relevance(
        root + "/components/omnibox/browser/builtin_provider.cc"))
    print("   " + product_icon(
        root + "/ui/webui/resources/cr_elements/icons.html.ts", product))
    for f in BRANDED_STRING_FILES:
        print("   " + product_strings(root + "/" + f, product) + "  (" + f.split("/")[-1] + ")")
    for line in process_names(root, lower, app_id):
        print("   " + line)


if __name__ == "__main__":
    main()
