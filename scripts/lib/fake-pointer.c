// A pointer for a nested KWin, through org_kde_kwin_fake_input: reads
// "abs X Y", "down", "up", "rdown", "rup" (the right button) and "sleep MS"
// lines from stdin -- and a keyboard: "kdown CODE" and "kup CODE", evdev key
// codes (29 left Ctrl, 51 comma), for verify-settings-keys.mjs (LOAF-408).
// Built and run by
// verify-pip-resize.mjs (LOAF-116); KWin allows it with
// KWIN_WAYLAND_NO_PERMISSION_CHECKS=1, which only that nested KWin gets.
#include <stdio.h>
#include <string.h>
#include <unistd.h>
#include <wayland-client.h>
#include "fake-input.h"
static struct org_kde_kwin_fake_input *fi;
static void reg(void *d, struct wl_registry *r, uint32_t name, const char *iface, uint32_t v) {
  if (!strcmp(iface, org_kde_kwin_fake_input_interface.name))
    fi = wl_registry_bind(r, name, &org_kde_kwin_fake_input_interface, v < 4 ? v : 4);
}
static void rem(void *d, struct wl_registry *r, uint32_t n) {}
static const struct wl_registry_listener rl = {reg, rem};
int main() {
  struct wl_display *dpy = wl_display_connect(NULL);
  if (!dpy) { fprintf(stderr, "no display\n"); return 1; }
  struct wl_registry *r = wl_display_get_registry(dpy);
  wl_registry_add_listener(r, &rl, NULL);
  wl_display_roundtrip(dpy);
  if (!fi) { fprintf(stderr, "no fake input\n"); return 1; }
  org_kde_kwin_fake_input_authenticate(fi, "loafer-verify", "PiP resize test");
  wl_display_roundtrip(dpy);
  char line[256];
  while (fgets(line, sizeof line, stdin)) {
    double x, y; int ms;
    if (sscanf(line, "abs %lf %lf", &x, &y) == 2)
      org_kde_kwin_fake_input_pointer_motion_absolute(fi, wl_fixed_from_double(x), wl_fixed_from_double(y));
    else if (!strncmp(line, "rdown", 5)) org_kde_kwin_fake_input_button(fi, 0x111, 1);
    else if (!strncmp(line, "rup", 3)) org_kde_kwin_fake_input_button(fi, 0x111, 0);
    else if (!strncmp(line, "down", 4)) org_kde_kwin_fake_input_button(fi, 0x110, 1);
    else if (!strncmp(line, "up", 2)) org_kde_kwin_fake_input_button(fi, 0x110, 0);
    else if (sscanf(line, "kdown %d", &ms) == 1) org_kde_kwin_fake_input_keyboard_key(fi, ms, 1);
    else if (sscanf(line, "kup %d", &ms) == 1) org_kde_kwin_fake_input_keyboard_key(fi, ms, 0);
    else if (sscanf(line, "sleep %d", &ms) == 1) usleep(ms * 1000);
    wl_display_roundtrip(dpy);
    printf("ok %s", line); fflush(stdout);
  }
  return 0;
}
