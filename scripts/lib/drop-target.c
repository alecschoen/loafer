// A window that takes dropped files, as a file manager's folder does, for a
// nested KWin (LOAF-314): verify-download-drag.mjs drags a download out of
// the sidebar's downloads sheet onto it. Its title and app id are
// "loafer-drop-target"; argv[1] is the folder it moves files into.
//
// It accepts text/uri-list, and what it does with a drop is set by lines on
// stdin:
//   "move"    -- asks for a move and moves the file, as GNOME Files does;
//   "copy"    -- asks for a copy and copies nothing (the path is enough);
//   "dolphin" -- asks for a copy, then moves the file 1.5 s later, as
//                Dolphin does when "Move here" is picked from its menu after
//                the drop.
// It prints "ready", then per drop "drop <action> <uri>" and, for a move,
// "moved <path>".
#define _GNU_SOURCE
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <time.h>
#include <unistd.h>
#include <wayland-client.h>
#include "xdg-shell.h"

static struct wl_compositor *compositor;
static struct wl_shm *shm;
static struct xdg_wm_base *wm_base;
static struct wl_seat *seat;
static struct wl_data_device_manager *ddm;
static struct wl_surface *surface;
static int configured;
static const char *folder;
static char mode[64] = "move";
static uint32_t offer_action;
static char pending_move[4096];
static double pending_at;

static double now(void) {
  struct timespec t;
  clock_gettime(CLOCK_MONOTONIC, &t);
  return t.tv_sec + t.tv_nsec / 1e9;
}

static void ping(void *d, struct xdg_wm_base *b, uint32_t serial) { xdg_wm_base_pong(b, serial); }
static const struct xdg_wm_base_listener wm_listener = {ping};

static void reg(void *d, struct wl_registry *r, uint32_t name, const char *iface, uint32_t v) {
  if (!strcmp(iface, wl_compositor_interface.name))
    compositor = wl_registry_bind(r, name, &wl_compositor_interface, 4);
  else if (!strcmp(iface, wl_shm_interface.name))
    shm = wl_registry_bind(r, name, &wl_shm_interface, 1);
  else if (!strcmp(iface, xdg_wm_base_interface.name)) {
    wm_base = wl_registry_bind(r, name, &xdg_wm_base_interface, 1);
    xdg_wm_base_add_listener(wm_base, &wm_listener, NULL);
  } else if (!strcmp(iface, wl_seat_interface.name))
    seat = wl_registry_bind(r, name, &wl_seat_interface, 1);
  else if (!strcmp(iface, wl_data_device_manager_interface.name))
    ddm = wl_registry_bind(r, name, &wl_data_device_manager_interface, v < 3 ? v : 3);
}
static void rem(void *d, struct wl_registry *r, uint32_t n) {}
static const struct wl_registry_listener rl = {reg, rem};

// A plain grey buffer: something for the pointer to be over.
static void draw(int w, int h) {
  int stride = w * 4, size = stride * h;
  int fd = memfd_create("drop-target", 0);
  if (fd < 0 || ftruncate(fd, size) < 0) { perror("buffer"); exit(1); }
  uint32_t *px = mmap(NULL, size, PROT_READ | PROT_WRITE, MAP_SHARED, fd, 0);
  for (int i = 0; i < w * h; i++) px[i] = 0xff808080;
  struct wl_shm_pool *pool = wl_shm_create_pool(shm, fd, size);
  struct wl_buffer *buf = wl_shm_pool_create_buffer(pool, 0, w, h, stride, WL_SHM_FORMAT_XRGB8888);
  wl_shm_pool_destroy(pool);
  close(fd);
  wl_surface_attach(surface, buf, 0, 0);
  wl_surface_damage(surface, 0, 0, w, h);
  wl_surface_commit(surface);
}

static void xs_configure(void *d, struct xdg_surface *xs, uint32_t serial) {
  xdg_surface_ack_configure(xs, serial);
  if (!configured) {
    configured = 1;
    draw(400, 400);
    printf("ready\n");
    fflush(stdout);
  }
}
static const struct xdg_surface_listener xs_listener = {xs_configure};
static void tl_configure(void *d, struct xdg_toplevel *t, int32_t w, int32_t h, struct wl_array *s) {}
static void tl_close(void *d, struct xdg_toplevel *t) {}
static const struct xdg_toplevel_listener tl_listener = {tl_configure, tl_close};

static void of_offer(void *d, struct wl_data_offer *o, const char *mime) {}
static void of_source_actions(void *d, struct wl_data_offer *o, uint32_t a) {}
static void of_action(void *d, struct wl_data_offer *o, uint32_t a) { offer_action = a; }
static const struct wl_data_offer_listener of_listener = {of_offer, of_source_actions, of_action};

static void dd_data_offer(void *d, struct wl_data_device *dd, struct wl_data_offer *o) {
  wl_data_offer_add_listener(o, &of_listener, NULL);
}
static struct wl_data_offer *current;
static void dd_enter(void *d, struct wl_data_device *dd, uint32_t serial, struct wl_surface *s,
                     wl_fixed_t x, wl_fixed_t y, struct wl_data_offer *o) {
  current = o;
  if (!o) return;
  wl_data_offer_accept(o, serial, "text/uri-list");
  uint32_t want = !strcmp(mode, "move") ? WL_DATA_DEVICE_MANAGER_DND_ACTION_MOVE
                                        : WL_DATA_DEVICE_MANAGER_DND_ACTION_COPY;
  wl_data_offer_set_actions(o, WL_DATA_DEVICE_MANAGER_DND_ACTION_COPY |
                                   WL_DATA_DEVICE_MANAGER_DND_ACTION_MOVE, want);
}
static void dd_leave(void *d, struct wl_data_device *dd) { current = NULL; }
static void dd_motion(void *d, struct wl_data_device *dd, uint32_t t, wl_fixed_t x, wl_fixed_t y) {}

// file:///a%20b -> /a b
static void uri_to_path(const char *uri, char *out, size_t n) {
  const char *p = strncmp(uri, "file://", 7) ? uri : uri + 7;
  size_t j = 0;
  for (; *p && *p != '\r' && *p != '\n' && j + 1 < n; p++) {
    if (*p == '%' && p[1] && p[2]) {
      char h[3] = {p[1], p[2], 0};
      out[j++] = (char)strtol(h, NULL, 16);
      p += 2;
    } else {
      out[j++] = *p;
    }
  }
  out[j] = 0;
}

static void move_file(const char *from) {
  const char *base = strrchr(from, '/');
  char to[4096];
  snprintf(to, sizeof to, "%s/%s", folder, base ? base + 1 : from);
  if (rename(from, to) == 0)
    printf("moved %s\n", to);
  else
    printf("move failed %s: %s\n", from, strerror(errno));
  fflush(stdout);
}

static void dd_drop(void *d, struct wl_data_device *dd) {
  struct wl_data_offer *o = current;
  if (!o) return;
  int fds[2];
  if (pipe(fds) < 0) return;
  wl_data_offer_receive(o, "text/uri-list", fds[1]);
  close(fds[1]);
  wl_display_flush(wl_proxy_get_display((struct wl_proxy *)o));
  char data[8192];
  size_t len = 0;
  // The browser answers from its own loop: wait for it, dispatching.
  struct wl_display *dpy = wl_proxy_get_display((struct wl_proxy *)o);
  for (;;) {
    struct pollfd p = {fds[0], POLLIN, 0};
    wl_display_flush(dpy);
    if (poll(&p, 1, 5000) <= 0) break;
    ssize_t r = read(fds[0], data + len, sizeof data - 1 - len);
    if (r <= 0) break;
    len += r;
  }
  close(fds[0]);
  data[len] = 0;
  const char *name = offer_action == WL_DATA_DEVICE_MANAGER_DND_ACTION_MOVE ? "move"
                     : offer_action == WL_DATA_DEVICE_MANAGER_DND_ACTION_COPY ? "copy" : "none";
  char *nl = strpbrk(data, "\r\n");
  if (nl) *nl = 0;
  printf("drop %s %s\n", name, data);
  fflush(stdout);
  char path[4096];
  uri_to_path(data, path, sizeof path);
  if (!strcmp(mode, "move")) {
    move_file(path);
  } else if (!strcmp(mode, "dolphin")) {
    snprintf(pending_move, sizeof pending_move, "%s", path);
    pending_at = now() + 1.5;
  }
  wl_data_offer_finish(o);
  wl_data_offer_destroy(o);
  current = NULL;
}
static void dd_selection(void *d, struct wl_data_device *dd, struct wl_data_offer *o) {}
static const struct wl_data_device_listener dd_listener = {
    dd_data_offer, dd_enter, dd_leave, dd_motion, dd_drop, dd_selection};

int main(int argc, char **argv) {
  if (argc < 2) { fprintf(stderr, "usage: drop-target <folder>\n"); return 2; }
  folder = argv[1];
  struct wl_display *dpy = wl_display_connect(NULL);
  if (!dpy) { fprintf(stderr, "no display\n"); return 1; }
  struct wl_registry *r = wl_display_get_registry(dpy);
  wl_registry_add_listener(r, &rl, NULL);
  wl_display_roundtrip(dpy);
  if (!compositor || !shm || !wm_base || !seat || !ddm) { fprintf(stderr, "missing globals\n"); return 1; }
  struct wl_data_device *dd = wl_data_device_manager_get_data_device(ddm, seat);
  wl_data_device_add_listener(dd, &dd_listener, NULL);
  surface = wl_compositor_create_surface(compositor);
  struct xdg_surface *xs = xdg_wm_base_get_xdg_surface(wm_base, surface);
  xdg_surface_add_listener(xs, &xs_listener, NULL);
  struct xdg_toplevel *tl = xdg_surface_get_toplevel(xs);
  xdg_toplevel_add_listener(tl, &tl_listener, NULL);
  xdg_toplevel_set_title(tl, "loafer-drop-target");
  xdg_toplevel_set_app_id(tl, "loafer-drop-target");
  wl_surface_commit(surface);
  char line[64];
  for (;;) {
    wl_display_flush(dpy);
    struct pollfd p[2] = {{wl_display_get_fd(dpy), POLLIN, 0}, {0, POLLIN, 0}};
    if (poll(p, 2, 100) < 0 && errno != EINTR) break;
    if (p[0].revents & POLLIN) {
      if (wl_display_dispatch(dpy) < 0) break;
    } else {
      wl_display_dispatch_pending(dpy);
    }
    if (p[1].revents & (POLLIN | POLLHUP)) {
      if (!fgets(line, sizeof line, stdin)) break;
      line[strcspn(line, "\n")] = 0;
      snprintf(mode, sizeof mode, "%s", line);
      printf("mode %s\n", mode);
      fflush(stdout);
    }
    if (pending_move[0] && now() >= pending_at) {
      move_file(pending_move);
      pending_move[0] = 0;
    }
  }
  return 0;
}
