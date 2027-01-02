"""A stand-in for the desktop's notification service, for stand-in-notifier.mjs:
it owns org.freedesktop.Notifications on the session bus it is given, which is
never the desktop's. Every call is a line of JSON on stdout; a line on stdin
presses or closes one, as a person would:
  press <id>            the notification itself
  press <id> <key>      one of its buttons
  close <id>            closed by hand
"""
import json
import sys

import dbus
import dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

NAME = "org.freedesktop.Notifications"
CLOSED_BY_USER, CLOSED_BY_CALL = 2, 3


def say(**what):
    print(json.dumps(what), flush=True)


class Notifier(dbus.service.Object):
    last = 0

    @dbus.service.method(NAME, in_signature="", out_signature="as")
    def GetCapabilities(self):
        return ["actions", "body", "body-hyperlinks", "body-markup",
                "persistence", "icon-static"]

    @dbus.service.method(NAME, in_signature="", out_signature="ssss")
    def GetServerInformation(self):
        return ("stand-in", "Loafer's checks", "1", "1.2")

    @dbus.service.method(NAME, in_signature="susssasa{sv}i", out_signature="u")
    def Notify(self, app, replaces, icon, summary, body, actions, hints, timeout):
        if not replaces:
            Notifier.last += 1
        number = int(replaces) or Notifier.last
        actions = [str(a) for a in actions]
        say(shown=number, replaces=bool(replaces), title=str(summary),
            buttons=dict(zip(actions[1::2], actions[::2])))
        return dbus.UInt32(number)

    @dbus.service.method(NAME, in_signature="u", out_signature="")
    def CloseNotification(self, number):
        say(taken_off=int(number))
        self.NotificationClosed(number, CLOSED_BY_CALL)

    @dbus.service.signal(NAME, signature="uu")
    def NotificationClosed(self, number, reason):
        pass

    @dbus.service.signal(NAME, signature="us")
    def ActionInvoked(self, number, key):
        pass


def told(channel, condition):
    words = sys.stdin.readline().split()
    if not words:
        loop.quit()
        return False
    number = dbus.UInt32(int(words[1]))
    if words[0] == "press":
        notifier.ActionInvoked(number, words[2] if len(words) > 2 else "default")
    elif words[0] == "close":
        notifier.NotificationClosed(number, CLOSED_BY_USER)
    return True


DBusGMainLoop(set_as_default=True)
bus = dbus.SessionBus()
owned = dbus.service.BusName(NAME, bus)
notifier = Notifier(bus, "/org/freedesktop/Notifications")
GLib.io_add_watch(sys.stdin, GLib.IO_IN | GLib.IO_HUP, told)
loop = GLib.MainLoop()
say(ready=True)
loop.run()
