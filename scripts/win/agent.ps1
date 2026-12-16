# Loafer's test agent in the win11 VM (LOAF-473). Runs in loafer-test's
# desktop session (the LoaferAgent task, at sign-in), where SSH can't start a
# window: it starts what scripts/win/loafer-vm, the stand-in binary on the
# host, asks for, and says how it ended.
#
# C:\lt\q\<id>.req   a request: line 1 the program, line 2 its command line
#   -> <id>.taken    claimed (a rename, so two agents never both take one)
#   -> <id>.pid      its process id, once started
#   -> <id>.exit     its exit code once it's gone ("start-failed: ..." if
#                    it never started)
# C:\lt\q\<id>.kill  asks for it and its children to be ended
$ErrorActionPreference = 'Continue'
$q = 'C:\lt\q'
New-Item $q -ItemType Directory -Force | Out-Null
$one = New-Object Threading.Mutex($false, 'Local\LoaferTestAgent')
if (-not $one.WaitOne(0)) { exit 0 }

# Started from here, Loafer's window isn't the foreground one, as it is when
# a person starts it: Windows gives the foreground only to the process the
# user last used. Focus then behaves as in a background window, and checks
# of where the focus goes fail on that alone. Once its window is up it's
# brought forward, past that lock with the Alt key press Windows counts as
# the user's (a known way round it; this is a test machine).
Add-Type -Namespace LoaferAgent -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint f, IntPtr e);
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
'@
function Bring-Forward($p) {
  $p.Refresh()
  $h = $p.MainWindowHandle
  if ($h -eq [IntPtr]::Zero) { return $false }
  [LoaferAgent.Win]::keybd_event(0x12, 0, 0, [IntPtr]::Zero)   # Alt down
  [LoaferAgent.Win]::keybd_event(0x12, 0, 2, [IntPtr]::Zero)   # Alt up
  [LoaferAgent.Win]::SetForegroundWindow($h) | Out-Null
  return $true
}

$procs = @{}
$forward = @{}   # id -> when to stop trying
while ($true) {
  foreach ($f in [IO.Directory]::GetFiles($q, '*.req')) {
    $id = [IO.Path]::GetFileNameWithoutExtension($f)
    $taken = Join-Path $q "$id.taken"
    try { [IO.File]::Move($f, $taken) } catch { continue }
    try {
      $lines = [IO.File]::ReadAllLines($taken)
      $psi = New-Object Diagnostics.ProcessStartInfo
      $psi.FileName = $lines[0]
      $psi.Arguments = $lines[1]
      $psi.UseShellExecute = $false
      # A console program (a check's PowerShell probe) gets no window of its
      # own, which would take the focus from Loafer's; Loafer ignores it.
      $psi.CreateNoWindow = $true
      $psi.WorkingDirectory = [IO.Path]::GetDirectoryName($lines[0])
      $p = [Diagnostics.Process]::Start($psi)
      $null = $p.Handle   # held, so its exit code can still be read
      $procs[$id] = $p
      if ([IO.Path]::GetFileName($lines[0]) -ieq 'loafer.exe') { $forward[$id] = [DateTime]::Now.AddSeconds(60) }
      [IO.File]::WriteAllText((Join-Path $q "$id.pid"), "$($p.Id)")
    } catch {
      [IO.File]::WriteAllText((Join-Path $q "$id.exit"), "start-failed: $($_.Exception.Message)")
    }
  }
  foreach ($id in @($forward.Keys)) {
    $p = $procs[$id]
    if (-not $p -or $p.HasExited -or [DateTime]::Now -gt $forward[$id]) { $forward.Remove($id); continue }
    try { if (Bring-Forward $p) { $forward.Remove($id) } } catch { $forward.Remove($id) }
  }
  foreach ($id in @($procs.Keys)) {
    $p = $procs[$id]
    $kill = Join-Path $q "$id.kill"
    if ([IO.File]::Exists($kill)) {
      & taskkill.exe /T /F /PID $p.Id 2>&1 | Out-Null
      Remove-Item $kill -ErrorAction SilentlyContinue
    }
    if ($p.HasExited) {
      $p.WaitForExit()
      [IO.File]::WriteAllText((Join-Path $q "$id.exit"), "$($p.ExitCode)")
      $procs.Remove($id)
    }
  }
  Start-Sleep -Milliseconds 100
}
