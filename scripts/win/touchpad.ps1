# Windows 11's imitated touchpad (CreateSyntheticPointerDevice2), for
# verify-win-touchpad.mjs (LOAF-500): two real fingers as Windows sees them,
# with its own glide after they lift, which DevTools' gestures don't have.
# Read into a session script (vm-ssh.mjs's sessionRun):
#
#   [LoaferPad]::Open()                       $false where Windows has none
#   [LoaferPad]::Point(x, y)                  the pointer, in screen pixels
#   [LoaferPad]::Swipe(dx, dy, ms)            two fingers, in 1/100 mm
#   [LoaferPad]::Close(); [LoaferPad]::Log()
Add-Type -TypeDefinition @'
using System; using System.Diagnostics; using System.Runtime.InteropServices; using System.Text; using System.Threading;
public static class LoaferPad {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINTER_INFO { public int type; public uint id, frame, flags; public IntPtr device, hwnd; public POINT px, himetric, pxRaw, himetricRaw; public uint time, history; public int data; public uint keys; public ulong perf; public int button; }
  [StructLayout(LayoutKind.Sequential)] public struct TOUCH_INFO { public POINTER_INFO p; public uint flags, mask; public RECT contact, contactRaw; public uint orientation, pressure; }
  [StructLayout(LayoutKind.Sequential)] public struct TYPE_INFO { public int type; public TOUCH_INFO t; }
  [StructLayout(LayoutKind.Sequential)] public struct CREATE_PARAMS { public int type; public uint max; public int feedback; public IntPtr monitor; public uint w, h; public int options; }
  [DllImport("user32.dll", SetLastError = true)] static extern IntPtr CreateSyntheticPointerDevice2(ref CREATE_PARAMS p);
  [DllImport("user32.dll", SetLastError = true)] static extern bool InjectSyntheticPointerInput(IntPtr d, [In] TYPE_INFO[] a, uint n);
  [DllImport("user32.dll")] static extern void DestroySyntheticPointerDevice(IntPtr d);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, int x, int y, uint d, IntPtr e);
  const int Touchpad = 5;
  const uint InContact = 0x2 | 0x4, Confident = 0x4000, Down = 0x10000, Update = 0x20000, Up = 0x40000;
  static IntPtr device; static int refused; static readonly StringBuilder log = new StringBuilder();
  public static string Log() { return log + "refused=" + refused; }
  public static bool Open() {
    Process.GetCurrentProcess().PriorityClass = ProcessPriorityClass.High;
    var c = new CREATE_PARAMS { type = Touchpad, max = 5, feedback = 3, w = 10000, h = 6000, options = 1 };
    try { device = CreateSyntheticPointerDevice2(ref c); } catch (EntryPointNotFoundException) { log.Append("no-touchpad "); return false; }
    if (device == IntPtr.Zero) log.Append("open-error=" + Marshal.GetLastWin32Error() + " ");
    return device != IntPtr.Zero; }
  public static void Close() { DestroySyntheticPointerDevice(device); }
  // A real step of the mouse at the end: a pointer only put there is not
  // always told to the window under it.
  public static void Point(int x, int y) { SetCursorPos(x, y - 2); Thread.Sleep(60); mouse_event(1, 0, 2, 0, IntPtr.Zero); Thread.Sleep(150); }
  static void Frame(uint flags, double x, double y) {
    var a = new TYPE_INFO[2];
    for (int i = 0; i < 2; i++) { var p = new POINT { X = (int)x + i * 1800, Y = (int)y };
      a[i].type = Touchpad; a[i].t.p.type = Touchpad; a[i].t.p.id = (uint)i; a[i].t.p.flags = Confident | flags;
      a[i].t.p.px = p; a[i].t.p.himetric = p; a[i].t.p.pxRaw = p; a[i].t.p.himetricRaw = p; }
    if (!InjectSyntheticPointerInput(device, a, 2)) refused++; }
  public static void Swipe(int dx, int dy, int ms) {
    double x0 = 4100 - dx / 2.0, y0 = 3000 - dy / 2.0; int n = Math.Max(4, ms / 8); var sw = Stopwatch.StartNew();
    Frame(Down | InContact, x0, y0);
    for (int i = 1; i <= n; i++) { while (sw.ElapsedMilliseconds < i * 8) Thread.SpinWait(200);
      Frame(Update | InContact, x0 + dx * (double)i / n, y0 + dy * (double)i / n); }
    Frame(Up, x0 + dx, y0 + dy); }
}
'@
