# One-time setup of the agent in the win11 VM (LOAF-473), run over SSH by
# `scripts/win/vm.sh setup` after it copies this and agent.ps1 to C:\lt.
# The rest of the VM's setup (loafer-test signing in, SSH, the firewall) is
# LOAF-474's, done by hand once.
$ErrorActionPreference = 'Stop'
$user = 'loafer-test'
foreach ($d in 'C:\lt\q', 'C:\lt\p', 'C:\lt\f', 'C:\lt\s') { New-Item $d -ItemType Directory -Force | Out-Null }

# Defender scanned each of a fresh build's files as Loafer first loaded it:
# the first launch after an install took over ten minutes, MsMpEng at 545 s
# of CPU (2026-12-01). This VM only runs Loafer's checks (the maintainer's OK for
# anything there), so the folder they use is left out of scanning.
Add-MpPreference -ExclusionPath 'C:\lt'

# In loafer-test's session at sign-in, and on demand (schtasks /run, which
# does nothing while it runs). No time limit: the default stops it after 72 h.
# Through a headless console host: Windows 11 gives a console program a
# Windows Terminal window, which ignores -WindowStyle Hidden -- the agent's
# window sat in the session, where it could cover Loafer or take its focus.
$action = New-ScheduledTaskAction -Execute 'conhost.exe' `
  -Argument '--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File C:\lt\agent.ps1'
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $user
$principal = New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
  -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
Register-ScheduledTask -TaskName 'LoaferAgent' -Action $action -Trigger $trigger -Principal $principal `
  -Settings $settings -Force | Out-Null
# loafer-test may start it over SSH too.
$svc = New-Object -ComObject Schedule.Service; $svc.Connect()
$svc.GetFolder('\').GetTask('LoaferAgent').SetSecurityDescriptor('D:(A;;FA;;;BA)(A;;FA;;;SY)(A;;GRGX;;;AU)', 0)

# LOAF-474's LoaferRun started the disc's build at every sign-in: the
# checks start their own now.
if (Get-ScheduledTask -TaskName 'LoaferRun' -ErrorAction SilentlyContinue) {
  Disable-ScheduledTask -TaskName 'LoaferRun' | Out-Null
}
# Run again, the agent may be running an older agent.ps1: that one goes.
Stop-ScheduledTask -TaskName 'LoaferAgent' -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" |
  Where-Object { $_.CommandLine -like '*C:\lt\agent.ps1*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-ScheduledTask -TaskName 'LoaferAgent'
'agent set up'
