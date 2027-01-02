# What a Windows-only check asks of Loafer's window from inside loafer-test's
# session (LOAF-473): prepended to each script scripts/win/vm-ssh.mjs's
# sessionRun() queues, so [LoaferProbe] is there for it. Coordinates in and
# out are the window's client area in DIPs -- what UI DevTools reports for
# the views in it -- turned into screen pixels here with the window's DPI.
#
#   [LoaferProbe]::Info()             the window: found, dpi, client size,
#                                     maximised, minimised, foreground, AUMID
#   [LoaferProbe]::Hit(x, y)          WM_NCHITTEST's answer at that point
#   [LoaferProbe]::Move(x, y)         the real pointer there
#   [LoaferProbe]::Click(x, y, 'left'|'right')   a real click there
#   [LoaferProbe]::MenuShown()        a menu window (#32768) is on screen
#   [LoaferProbe]::Key(vk)            a real key press
#   [LoaferProbe]::Columns(xs, y, h)  the screen's colours down each x, one picture
#   [LoaferProbe]::OnTop(x, y)        Loafer's window is what's under it
#   [LoaferProbe]::ScreenMove(x, y), ::Button($down), ::Drag(@(x0,y0,x1,y1,...), steps, ms)
#                                     the same in screen pixels, across windows
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class LoaferProbe {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr l);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsZoomed(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, int x, int y, uint d, IntPtr e);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint f, IntPtr e);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string cls, string name);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr h, uint f);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
  [DllImport("gdi32.dll")] static extern uint GetPixel(IntPtr dc, int x, int y);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);

  [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  interface IPropertyStore {
    int GetCount(out uint n);
    int GetAt(uint i, out PROPERTYKEY k);
    int GetValue(ref PROPERTYKEY k, out PROPVARIANT v);
    int SetValue(ref PROPERTYKEY k, ref PROPVARIANT v);
    int Commit();
  }
  [StructLayout(LayoutKind.Sequential, Pack = 4)] public struct PROPERTYKEY { public Guid fmtid; public uint pid; }
  [StructLayout(LayoutKind.Sequential)] public struct PROPVARIANT { public ushort vt, r1, r2, r3; public IntPtr p; public IntPtr p2; }
  [DllImport("shell32.dll")] static extern int SHGetPropertyStoreForWindow(IntPtr h, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IPropertyStore s);

  static bool aware = false;
  static void Aware() {
    if (aware) return;
    aware = true;
    try { SetProcessDpiAwarenessContext(new IntPtr(-4)); } catch {}
  }

  // Loafer's browser window: a visible Chrome_WidgetWin_1 of loafer.exe,
  // the biggest when there are several (a menu or a bubble is one too).
  public static IntPtr Window() {
    Aware();
    var ids = new HashSet<uint>();
    foreach (var p in Process.GetProcessesByName("loafer")) ids.Add((uint)p.Id);
    IntPtr best = IntPtr.Zero; long area = -1;
    EnumWindows((h, l) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (!ids.Contains(pid) || !IsWindowVisible(h)) return true;
      var c = new StringBuilder(64); GetClassName(h, c, 64);
      if (c.ToString() != "Chrome_WidgetWin_1") return true;
      RECT r; GetWindowRect(h, out r);
      long a = IsIconic(h) ? 0 : (long)(r.R - r.L) * (r.B - r.T);
      if (a > area) { area = a; best = h; }
      return true;
    }, IntPtr.Zero);
    return best;
  }

  static double Scale(IntPtr h) { uint d = GetDpiForWindow(h); return d == 0 ? 1.0 : d / 96.0; }
  static POINT Screen(IntPtr h, double x, double y) {
    var o = new POINT(); ClientToScreen(h, ref o);
    double s = Scale(h);
    return new POINT { X = o.X + (int)Math.Round(x * s), Y = o.Y + (int)Math.Round(y * s) };
  }

  public static string Aumid(IntPtr h) {
    try {
      var iid = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
      IPropertyStore s;
      if (SHGetPropertyStoreForWindow(h, ref iid, out s) != 0 || s == null) return null;
      var k = new PROPERTYKEY { fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = 5 };
      PROPVARIANT v;
      if (s.GetValue(ref k, out v) != 0) return null;
      return v.vt == 31 ? Marshal.PtrToStringUni(v.p) : null;  // VT_LPWSTR
    } catch { return null; }
  }

  public static Dictionary<string, object> Info() {
    var h = Window();
    var d = new Dictionary<string, object>();
    d["found"] = h != IntPtr.Zero;
    if (h == IntPtr.Zero) return d;
    RECT c; GetClientRect(h, out c);
    double s = Scale(h);
    d["dpi"] = (int)GetDpiForWindow(h);
    d["width"] = Math.Round(c.R / s); d["height"] = Math.Round(c.B / s);
    d["maximized"] = IsZoomed(h); d["minimized"] = IsIconic(h);
    d["foreground"] = GetForegroundWindow() == h;
    d["aumid"] = Aumid(h);
    return d;
  }

  public static int Hit(double x, double y) {
    var h = Window();
    if (h == IntPtr.Zero) return -1;
    var p = Screen(h, x, y);
    long l = ((long)(ushort)(short)p.Y << 16) | (ushort)(short)p.X;
    return (int)SendMessage(h, 0x0084, IntPtr.Zero, new IntPtr(l));
  }

  public static bool OnTop(double x, double y) {
    var h = Window();
    if (h == IntPtr.Zero) return false;
    var w = WindowFromPoint(Screen(h, x, y));
    return w != IntPtr.Zero && GetAncestor(w, 2) == h;  // GA_ROOT
  }

  public static void Move(double x, double y) {
    var h = Window();
    var p = Screen(h, x, y);
    SetCursorPos(p.X, p.Y);
    mouse_event(0x0001, 0, 0, 0, IntPtr.Zero);  // a relative move of 0: Windows sends WM_(NC)MOUSEMOVE
  }

  // The screen's colour at a point of the window's client area, in DIPs,
  // as "#rrggbb" -- what DWM composed, the strip over the page included.
  public static string Pixel(double x, double y) {
    var h = Window();
    if (h == IntPtr.Zero) return null;
    var p = Screen(h, x, y);
    var dc = GetDC(IntPtr.Zero);
    uint c = GetPixel(dc, p.X, p.Y);
    ReleaseDC(IntPtr.Zero, dc);
    if (c == 0xFFFFFFFF) return null;  // CLR_INVALID
    return String.Format("#{0:x2}{1:x2}{2:x2}", c & 0xFF, (c >> 8) & 0xFF, (c >> 16) & 0xFF);
  }

  // The screen's colours at points in physical screen pixels, x and y in
  // turn, as "#rrggbb" each -- any window's, menus and bubbles included;
  // one call for many, as each probe is a round trip (LOAF-570).
  public static string[] ScreenPixels(int[] xy) {
    Aware();
    var dc = GetDC(IntPtr.Zero);
    var o = new string[xy.Length / 2];
    for (int i = 0; i < o.Length; i++) {
      uint c = GetPixel(dc, xy[2 * i], xy[2 * i + 1]);
      o[i] = c == 0xFFFFFFFF ? null : String.Format("#{0:x2}{1:x2}{2:x2}", c & 0xFF, (c >> 8) & 0xFF, (c >> 16) & 0xFF);
    }
    ReleaseDC(IntPtr.Zero, dc);
    return o;
  }

  // Columns of the screen in one picture, so all of a moment: from y down h,
  // in DIPs of the window's client area, at each x (LOAF-667).
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleBitmap(IntPtr dc, int w, int h);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern bool BitBlt(IntPtr to, int x, int y, int w, int h, IntPtr from, int sx, int sy, uint op);
  public static string[] Columns(double[] xs, double y, int h) {
    var w = Window();
    if (w == IntPtr.Zero) return null;
    var screen = GetDC(IntPtr.Zero);
    var dc = CreateCompatibleDC(screen);
    double lo = double.MaxValue, hi = double.MinValue;
    foreach (var x in xs) { lo = Math.Min(lo, x); hi = Math.Max(hi, x); }
    POINT a = Screen(w, lo, y), b = Screen(w, hi + 1, y + h);
    var bitmap = CreateCompatibleBitmap(screen, b.X - a.X, b.Y - a.Y);
    var was = SelectObject(dc, bitmap);
    BitBlt(dc, 0, 0, b.X - a.X, b.Y - a.Y, screen, a.X, a.Y, 0x00CC0020);
    var o = new string[xs.Length];
    for (int i = 0; i < xs.Length; i++) {
      var s = new StringBuilder();
      for (int k = 0; k < h; k++) {
        var p = Screen(w, xs[i], y + k);
        uint c = GetPixel(dc, p.X - a.X, p.Y - a.Y);
        s.AppendFormat("{0:x2}{1:x2}{2:x2} ", c & 0xFF, (c >> 8) & 0xFF, (c >> 16) & 0xFF);
      }
      o[i] = s.ToString().Trim();
    }
    SelectObject(dc, was); DeleteObject(bitmap); DeleteDC(dc);
    ReleaseDC(IntPtr.Zero, screen);
    return o;
  }

  // The window's client area in physical screen pixels -- its top left on
  // the screen and its size -- and the screen's size, for a check that
  // places points itself (LOAF-570).
  public static int[] Client() {
    var h = Window();
    if (h == IntPtr.Zero) return null;
    RECT c; GetClientRect(h, out c);
    var o = new POINT(); ClientToScreen(h, ref o);
    return new[] { o.X, o.Y, c.R, c.B, GetSystemMetrics(0), GetSystemMetrics(1) };
  }

  public static void Click(double x, double y, string button) {
    Move(x, y);
    System.Threading.Thread.Sleep(80);
    uint down = button == "right" ? 0x0008u : 0x0002u, up = button == "right" ? 0x0010u : 0x0004u;
    mouse_event(down, 0, 0, 0, IntPtr.Zero);
    System.Threading.Thread.Sleep(120);  // as a person presses
    mouse_event(up, 0, 0, 0, IntPtr.Zero);
  }

  // In screen pixels, for what spans windows (a tab dragged out of one):
  // the pointer there, and the left button pressed or let go where it is.
  public static void ScreenMove(int x, int y) {
    Aware();
    SetCursorPos(x, y);
    mouse_event(0x0001, 0, 0, 0, IntPtr.Zero);
  }
  public static void Button(bool down) {
    mouse_event(down ? 0x0002u : 0x0004u, 0, 0, 0, IntPtr.Zero);
  }
  // A drag as a hand makes it, all in this one call (a probe takes seconds
  // to start): pressed at the first point, through the rest in |steps|
  // moves each, |ms| apart, held a moment and let go at the last.
  public static void Drag(int[] xy, int steps, int ms) {
    ScreenMove(xy[0], xy[1]);
    System.Threading.Thread.Sleep(100);
    Button(true);
    System.Threading.Thread.Sleep(150);
    int x = xy[0], y = xy[1];
    for (int i = 2; i + 1 < xy.Length; i += 2) {
      for (int s = 1; s <= steps; s++) {
        ScreenMove(x + (xy[i] - x) * s / steps, y + (xy[i + 1] - y) * s / steps);
        System.Threading.Thread.Sleep(ms);
      }
      x = xy[i]; y = xy[i + 1];
    }
    System.Threading.Thread.Sleep(400);
    Button(false);
  }

  public static bool MenuShown() {
    var m = FindWindow("#32768", null);
    return m != IntPtr.Zero && IsWindowVisible(m);
  }

  public static void Key(byte vk) {
    keybd_event(vk, 0, 0, IntPtr.Zero);
    System.Threading.Thread.Sleep(50);
    keybd_event(vk, 0, 2, IntPtr.Zero);
  }
}
'@
function Out-Json($o) { $o | ConvertTo-Json -Compress -Depth 5 }
