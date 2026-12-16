# Loafer's desktop entries, for install-desktop.sh and package-arch.sh.
# Source it after config.sh, then:
#
#   write_desktop_entries <Exec path> <dir>
#
# writes two, as Chromium's own installer does (installer.py, "rdn desktop
# file"):
#   <lower>.desktop      the menu entry; holds the default-browser setting,
#                        and its StartupWMClass matches the window's class.
#   <BUNDLE_ID>.desktop  hidden (NoDisplay), matching the app id the browser
#                        gives systemd's scope and the desktop portals
#                        (LOAF-179) -- how KDE's System Monitor and the
#                        portals find Loafer's name and icon. No MimeType, so
#                        it is never offered as a second browser, and no
#                        StartupWMClass, so windows group under the first.

write_desktop_entries() {
  local exec="$1" dir="$2"
  local wmclass
  # WM_CLASS class string: base name with the first letter capitalised,
  # matching shell_integration_linux.cc GetProgramClassClass().
  wmclass="$(printf '%s' "${PRODUCT_NAME_LOWER:0:1}" | tr '[:lower:]' '[:upper:]')${PRODUCT_NAME_LOWER:1}"
  mkdir -p "$dir"
  sed -e "s|@PRODUCT@|$PRODUCT_NAME|g" -e "s|@EXEC@|$exec|g" \
      -e "s|@LOWER@|$PRODUCT_NAME_LOWER|g" -e "s|@WMCLASS@|$wmclass|g" \
      packaging/linux/loafer.desktop.in >"$dir/$PRODUCT_NAME_LOWER.desktop"
  awk -v lower="$PRODUCT_NAME_LOWER" '
    /^# Must match the WM_CLASS/ { skip = 1 }
    skip && /^StartupWMClass=/ { skip = 0; next }
    skip { next }
    /^MimeType=/ { next }
    { print }
    /^Type=Application$/ && !done {
      print "# The same as " lower ".desktop, hidden: its name is the app id the"
      print "# browser gives systemd and the desktop portals (LOAF-179). The menu"
      print "# entry and the default-browser setting stay with " lower ".desktop."
      print "NoDisplay=true"
      done = 1
    }' "$dir/$PRODUCT_NAME_LOWER.desktop" >"$dir/$BUNDLE_ID.desktop"
  chmod 644 "$dir/$PRODUCT_NAME_LOWER.desktop" "$dir/$BUNDLE_ID.desktop"
}
