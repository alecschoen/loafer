#!/usr/bin/env bash
# The win11 test VM (LOAF-473): Loafer's Windows checks run in it, driven
# from here. Sourced by verify-win.sh, or run by hand:
#
#   scripts/win/vm.sh up              start it at its clean snapshot, signed in
#   scripts/win/vm.sh install <out>   put out/<out>'s build in C:\lt\bin
#   scripts/win/vm.sh reset           end every Loafer in it, empty C:\lt's queues
#   scripts/win/vm.sh down            power it off (the snapshot keeps the state)
#   scripts/win/vm.sh snapshot        take the clean snapshot (see below)
#   scripts/win/vm.sh setup           install the agent and its task (once)
#   scripts/win/vm.sh ssh [cmd]       a command in it, cmd.exe's syntax
#   scripts/win/vm.sh shot <file.png> a screenshot of its screen
#
# The VM itself was set up by hand in LOAF-474: loafer-test signs in by
# itself, an administrator with no password; SSH with the VM-only key
# ~/.ssh/loafer_vm, the firewall letting in SSH from the host alone.
#
# Loafer runs in loafer-test's desktop session, which SSH can't reach: the
# agent (agent.ps1, the LoaferAgent task at sign-in) starts it there from
# requests that scripts/win/loafer-vm, the stand-in binary, queues in
# C:\lt\q. The clean snapshot is the VM signed in with the agent running and
# nothing else: `up` reverts to it, so no run sees what the last one left.
set -euo pipefail

VM_NAME="${LOAFER_VM_NAME:-win11}"
VM_USER="${LOAFER_VM_USER:-loafer-test}"
VM_KEY="${LOAFER_VM_KEY:-$HOME/.ssh/loafer_vm}"
VM_SNAPSHOT="${LOAFER_VM_SNAPSHOT:-clean}"
VM_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VIRSH=(virsh -q -c qemu:///system)
# One SSH connection shared by every command and the stand-in's forwards.
VM_CTL_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/loafer-vm"
mkdir -p "$VM_CTL_DIR"

vm_ip() {
  if [[ -n "${LOAFER_VM_IP:-}" ]]; then echo "$LOAFER_VM_IP"; return; fi
  "${VIRSH[@]}" domifaddr "$VM_NAME" --source lease 2>/dev/null \
    | awk '/ipv4/ {sub("/.*", "", $4); print $4; f=1; exit} END {if (!f) print "192.168.122.19"}'
}
vm_ssh_opts() {
  echo -i "$VM_KEY" -o IdentitiesOnly=yes -o BatchMode=yes -o LogLevel=ERROR \
    -o ConnectTimeout=8 -o ServerAliveInterval=5 -o ServerAliveCountMax=3 \
    -o StrictHostKeyChecking=accept-new -o ControlMaster=no -o "ControlPath=$VM_CTL_DIR/master"
}
vm_target() { echo "$VM_USER@${VM_IP:=$(vm_ip)}"; }
# shellcheck disable=SC2046
vm_ssh() { ssh $(vm_ssh_opts) "$(vm_target)" "$@"; }
# The shared connection, started with nothing of ours open in it: a master
# that inherited a verifier's stdout would hold `tee` open for its lifetime.
vm_master() {
  local t; t="$(vm_target)"
  # shellcheck disable=SC2046
  ssh $(vm_ssh_opts) -O check "$t" >/dev/null 2>&1 && return 0
  # shellcheck disable=SC2046
  setsid ssh $(vm_ssh_opts) -o ControlMaster=yes -o ControlPersist=yes -N -f "$t" </dev/null >/dev/null 2>&1
}
vm_master_stop() {
  # shellcheck disable=SC2046
  ssh $(vm_ssh_opts) -O exit "$(vm_target)" >/dev/null 2>&1 || true
}
# PowerShell from stdin, run over SSH (as loafer-test, not in its session).
vm_ps() {
  local enc
  enc="$({ echo "\$ProgressPreference = 'SilentlyContinue'"; cat; } | iconv -f utf-8 -t utf-16le | base64 -w0)"
  (( ${#enc} < 8000 )) || { echo "vm_ps: script too long for one command line" >&2; return 1; }
  vm_ssh "powershell -NoProfile -NonInteractive -EncodedCommand $enc"
}
vm_state() { "${VIRSH[@]}" domstate "$VM_NAME" 2>/dev/null | head -1; }
vm_wait_ssh() {
  local i
  for i in $(seq 1 120); do
    vm_ssh 'exit 0' 2>/dev/null && return 0
    sleep 1
  done
  echo "vm: no SSH after 2 minutes" >&2; return 1
}

vm_up() {
  if "${VIRSH[@]}" snapshot-info "$VM_NAME" "$VM_SNAPSHOT" >/dev/null 2>&1; then
    # A saved state would be resumed instead; the snapshot is what's wanted.
    "${VIRSH[@]}" managedsave-remove "$VM_NAME" >/dev/null 2>&1 || true
    "${VIRSH[@]}" snapshot-revert "$VM_NAME" "$VM_SNAPSHOT" --running >/dev/null
  elif [[ "$(vm_state)" != running ]]; then
    echo "vm: no snapshot '$VM_SNAPSHOT' yet, starting it as it is (or was saved)" >&2
    "${VIRSH[@]}" start "$VM_NAME" >/dev/null
  fi
  VM_IP=""
  vm_wait_ssh
  vm_master
  # A snapshot's clock is the snapshot's: certificates made now would be
  # from its future. The host's time, as UTC.
  echo "Set-Date -Date ([DateTime]::Parse('$(date -u +%Y-%m-%dT%H:%M:%SZ)').ToUniversalTime().ToLocalTime()) | Out-Null" | vm_ps >/dev/null
  # The agent: running in the snapshot, started again if not -- or, when the
  # snapshot's agent.ps1 or setup-agent.ps1 isn't this checkout's, set up
  # again first (a snapshot needn't be retaken for an agent change).
  local sum; sum="$(cat "$VM_DIR/agent.ps1" "$VM_DIR/setup-agent.ps1" | sha1sum | cut -c1-40)"
  if [[ "$(vm_ssh 'type C:\lt\agent.sha 2>nul' | tr -d '\r\n ')" != "$sum" ]]; then
    vm_setup >/dev/null && vm_ssh "echo $sum> C:\\lt\\agent.sha" \
      || { echo "vm: couldn't set the agent up again" >&2; return 1; }
  fi
  vm_ssh 'schtasks /run /tn LoaferAgent >nul' || { echo "vm: no LoaferAgent task (vm.sh setup)" >&2; return 1; }
}

vm_down() {
  vm_master_stop
  [[ "$(vm_state)" == running ]] && "${VIRSH[@]}" destroy "$VM_NAME" >/dev/null
  return 0
}

# The files a build needs, as gn lists them (LOAF-474's disc had the same),
# streamed in with tar: Windows has bsdtar.
vm_install() {
  local out="$1" src rt list
  src="$(cd "$VM_DIR/../.." && source ./config.sh && echo "$CHROMIUM_SRC")"
  rt="$src/out/$out"
  [[ -f "$rt/loafer.exe" ]] || { echo "vm: no loafer.exe in $rt" >&2; return 1; }
  list="$(mktemp)"
  (cd "$src" && PATH="$HOME/depot_tools:$PATH" gn desc "out/$out" //chrome:chrome runtime_deps) \
    | sed 's#^\./##' | grep -v -E '\.pdb$|^gen/|^pyproto/' \
    | (cd "$rt" && while read -r f; do [[ -e "$f" ]] && echo "$f"; done) >"$list"
  # The blocker's lists are runtime data since LOAF-486; a build from
  # before it didn't list them, and nothing was blocked without them.
  grep -q '^loafer_adblock/easylist.txt$' "$list" || (cd "$rt" && find loafer_adblock -type f) >>"$list"
  grep -qx loafer.exe "$list" || { echo "vm: loafer.exe not in $out's runtime deps" >&2; rm -f "$list"; return 1; }
  # The version's assembly manifest, which loafer.exe won't start without:
  # the out dir's own, as GN names the tree's version now (LOAF-552).
  local asm
  asm="$(python3 "$VM_DIR/exe-manifest.py" "$rt")" || { rm -f "$list"; return 1; }
  grep -v -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+\.manifest$' "$list" >"$list.x"; mv "$list.x" "$list"
  echo "$asm" >>"$list"
  # And the DLLs its programs load, read from their import tables: a
  # component build's DLL names move with the tree (LOAF-552).
  python3 "$VM_DIR/pe-deps.py" "$rt" >>"$list" || { rm -f "$list"; return 1; }
  sort -u -o "$list" "$list"
  # A Loafer killed a moment ago (vm_reset) still holds its files while it
  # goes: "Access is denied" on them. Tried again for a few seconds.
  local i
  for i in 1 2 3 4 5 6 7 8 9 10; do
    vm_ssh '(if exist C:\lt\bin rmdir /s /q C:\lt\bin >nul 2>&1) & if exist C:\lt\bin (exit 1) else (mkdir C:\lt\bin)' && break
    (( i == 10 )) && { echo "vm: couldn't clear C:\lt\bin" >&2; rm -f "$list"; return 1; }
    sleep 1
  done
  tar -C "$rt" --hard-dereference -cf - -T "$list" | vm_ssh 'tar -xf - -C C:/lt/bin'
  echo "vm: installed $(wc -l <"$list") files from out/$out ($(cat "$rt/loafer_version.txt" 2>/dev/null || echo '?'))"
  rm -f "$list"
}

# Between verifiers: no Loafer left from the last, no forwards, no queue.
vm_reset() {
  vm_master_stop
  # Waiters of a stand-in or a probe that died with its connection (sshd
  # keeps their PowerShell) would wait for their exit file for ever.
  vm_ps <<'PS' >/dev/null 2>&1 || true
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" |
  Where-Object { $_.CommandLine -like '*C:\lt\q\*' } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
PS
  vm_ssh 'taskkill /f /t /im loafer.exe >nul 2>&1 & (for %d in (q p f s o) do @if exist C:\lt\%d rmdir /s /q C:\lt\%d) & mkdir C:\lt\q C:\lt\p C:\lt\f C:\lt\s C:\lt\o' || true
  vm_master
}

vm_setup() {
  local t; t="$(vm_target)"
  vm_ssh 'if not exist C:\lt mkdir C:\lt'
  # shellcheck disable=SC2046
  scp -q $(vm_ssh_opts) "$VM_DIR/agent.ps1" "$VM_DIR/setup-agent.ps1" "$t:C:/lt/"
  vm_ssh 'powershell -NoProfile -ExecutionPolicy Bypass -File C:\lt\setup-agent.ps1'
}

# The clean snapshot: memory and disk, the disk going on in an overlay.
# Taken right after `setup` and a fresh sign-in, with nothing installed.
vm_snapshot() {
  [[ "$(vm_state)" == running ]] || { echo "vm: start it first" >&2; return 1; }
  vm_reset
  vm_ssh 'if exist C:\lt\bin rmdir /s /q C:\lt\bin' || true
  vm_master_stop
  local dir=/var/lib/libvirt/images
  "${VIRSH[@]}" snapshot-create-as "$VM_NAME" "$VM_SNAPSHOT" "Signed in, LoaferAgent running, nothing installed (LOAF-473)" \
    --memspec "file=$dir/$VM_NAME-$VM_SNAPSHOT.mem,snapshot=external" \
    --diskspec "sda,snapshot=external,file=$dir/$VM_NAME-$VM_SNAPSHOT.qcow2" \
    --diskspec sdb,snapshot=no --diskspec sdd,snapshot=no --atomic
  "${VIRSH[@]}" snapshot-list "$VM_NAME"
}

vm_shot() {
  local ppm; ppm="$(mktemp --suffix=.ppm)"
  "${VIRSH[@]}" screenshot "$VM_NAME" "$ppm" >/dev/null
  ffmpeg -loglevel error -y -i "$ppm" "$1"
  rm -f "$ppm"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  cmd="${1:-}"; shift || true
  case "$cmd" in
    up) vm_up ;;
    down) vm_down ;;
    install) vm_install "${1:?usage: vm.sh install <out dir name>}" ;;
    reset) vm_reset ;;
    setup) vm_setup ;;
    snapshot) vm_snapshot ;;
    ssh) vm_ssh "$@" ;;
    ps) vm_ps ;;
    shot) vm_shot "${1:?usage: vm.sh shot <file.png>}" ;;
    ip) vm_ip ;;
    *) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
  esac
fi
