#!/usr/bin/env python3
"""Widevine behind a choice (LOAF-8): the component updater's one opening.

  gen-widevine.py <chromium work tree>

ungoogled-chromium's block-requests.patch returns at the top of update_client's
UpdateCheckerImpl::CheckForUpdates, so the component updater never sends a
check: nothing talks to Google (LOAF-164, measured). That stays for every
component but one. A check may go out only when it is for the Widevine CDM
alone, and only as the user's choice in Settings > Privacy allows (off,
automatic, on request): components/update_client/loafer_widevine_gate.h, a
new file in overrides/.

  - update_checker.cc: the gate. A blocked check now *completes*, with an
    update-check error, instead of returning without a word: update tasks
    queue one behind another (update_client.cc RunOrEnqueueTask), so
    ungoogled's silent return left the scheduled check unfinished for good
    and every later update -- a Widevine download the user asked for
    included -- waiting behind it.
  - update_client/BUILD.gn: the gate's sources.
  - protocol_serializer{,_json}.cc: a check says no more than it has to
    (LOAF-634): TrimRequest(), and no "hw" -- the memory and the processor.
  - ping_manager.cc: no message about how a download went (LOAF-634).
  - component_updater_service.h: Loafer's checks call
    OnDemandUpdater::OnDemandUpdate, private with a friend list.
  - widevine_cdm_component_installer.{h,cc}: Loafer's side. The CDM is
    registered only once chosen; off unregisters it and removes the
    installed CDM (a restart finishes it: on Linux the CDM loads with the
    zygote, before the sandbox); automatic checks on Loafer's own daily
    schedule (the component updater's own schedule asks about every
    component at once, which the gate refuses); the user's checks go out in
    the foreground, what on request lets through.
  - registration.cc: StartLoaferWidevine in place of the unconditional
    RegisterWidevineCdmComponent.

Every edit is anchored on the post-ungoogled text; a missing anchor is an
error, not a silent skip.
"""
import sys


def edit(path, old, new, what, count=1):
    src = open(path, encoding="utf-8").read()
    if src.count(old) != count:
        sys.exit("error: anchor for %s found %d times in %s (want %d)"
                 % (what, src.count(old), path, count))
    open(path, "w", encoding="utf-8").write(src.replace(old, new))
    print("   %s: done" % what)


INSTALLER_H = '''
// Loafer (LOAF-8): Widevine behind a choice (Settings > Privacy and
// security). The CDM is registered, checked for and kept only as the user
// chooses; nothing is fetched before that. The update check itself is gated
// in components/update_client/loafer_widevine_gate.h.
inline constexpr char kLoaferWidevineModePref[] = "loafer.widevine.mode";
inline constexpr char kLoaferWidevineLastCheckPref[] =
    "loafer.widevine.last_check";

// Local State: the mode (update_client::loafer::WidevineUpdates) and when a
// check last reached Google's update server.
void RegisterLoaferWidevinePrefs(PrefRegistrySimple* registry);

// At startup, in place of RegisterWidevineCdmComponent (registration.cc):
// applies the saved mode.
void StartLoaferWidevine(ComponentUpdateService* cus);

// The user's choice (Settings): saves the mode and applies it. The one way
// the mode changes -- nothing watches the pref, which would outlive Local
// State (the state below lives until exit).
void SetLoaferWidevineMode(int mode);

struct LoaferWidevineState {
  int mode = 0;
  std::string version;  // installed; empty when none
  base::Time last_check;
  bool checking = false;
  bool restart_needed = false;  // installed, updated or removed since start
  // LOAF-168. The module's registration is done and Chromium's hint file,
  // which names the last module installed, is read.
  bool settled = false;
  // The version the hint file names when none registered: a module that no
  // longer fits this Chromium (rejected and deleted at start-up).
  std::string lost_version;
  // On, but no module in use, nothing running to fix it: the module no
  // longer fits (lost_version), or never finished downloading.
  bool unusable = false;
};
LoaferWidevineState GetLoaferWidevineState();

// A check the user asked for (or the download on choosing a mode); |done|
// gets "updated", "current", "unreachable" or "off".
void CheckLoaferWidevineNow(base::OnceCallback<void(const std::string&)> done);

// Any change in GetLoaferWidevineState().
base::CallbackListSubscription AddLoaferWidevineObserver(
    base::RepeatingClosure changed);
'''

INSTALLER_CC = r'''
// --- Loafer (LOAF-8): Widevine behind a choice --------------------------------

// A friend of OnDemandUpdater (component_updater_service.h): Loafer's checks.
class LoaferWidevineOnDemand {
 public:
  static void Update(ComponentUpdateService* cus,
                     bool foreground,
                     Callback callback) {
    cus->GetOnDemandUpdater().OnDemandUpdate(
        update_client::loafer::kWidevineCdmId,
        foreground ? OnDemandUpdater::Priority::FOREGROUND
                   : OnDemandUpdater::Priority::BACKGROUND,
        std::move(callback));
  }
};

namespace {

using update_client::loafer::WidevineUpdates;

// Automatic: a first check soon after start, then daily. With the
// component updater's own debug switch --component-updater=fast-update, the
// first within seconds, as its own first check is (verify-widevine.mjs).
constexpr base::TimeDelta kLoaferFirstCheck = base::Minutes(2);
constexpr base::TimeDelta kLoaferFirstCheckFast = base::Seconds(10);
constexpr base::TimeDelta kLoaferCheckEvery = base::Days(1);
// A check that can't connect retries for a long while; answer well before.
constexpr base::TimeDelta kLoaferCheckTimeout = base::Seconds(90);
// Just registered, the component isn't known to the updater yet for a
// moment: retry a check that finds it unknown.
constexpr int kLoaferUnknownRetries = 5;

// Lives until exit, so it holds no pointer to what the browser process owns:
// the component updater and Local State are freed before it, and a raw_ptr
// left pointing at them fails the Dev build's dangling-pointer check at
// every quit (LOAF-8, found 2026-09-26). Both are looked up when used.
struct LoaferWidevine {
  bool started = false;
  bool registered = false;
  // LOAF-168: registration done, and the hint file's version.
  bool registered_settled = false;
  bool hint_read = false;
  std::string hint_version;
  bool checking = false;
  bool restart_needed = false;
  int check_number = 0;
  int unknown_retries = 0;
  bool check_foreground = false;
  base::OneShotTimer first_check;
  base::RepeatingTimer every;
  base::OneShotTimer timeout;
  std::vector<base::OnceCallback<void(const std::string&)>> waiting;
  base::RepeatingClosureList observers;
};

LoaferWidevine& Loafer() {
  static base::NoDestructor<LoaferWidevine> state;
  return *state;
}

PrefService* LoaferLocalState() {
  return g_browser_process && !browser_shutdown::HasShutdownStarted()
             ? g_browser_process->local_state()
             : nullptr;
}

// The component updater, once started and until shutdown.
ComponentUpdateService* LoaferCus() {
  return Loafer().started && g_browser_process &&
                 !browser_shutdown::HasShutdownStarted()
             ? g_browser_process->component_updater()
             : nullptr;
}

WidevineUpdates LoaferMode() {
  PrefService* local_state = LoaferLocalState();
  const int value =
      local_state ? local_state->GetInteger(kLoaferWidevineModePref) : 0;
  return value == 1   ? WidevineUpdates::kAutomatic
         : value == 2 ? WidevineUpdates::kOnRequest
                      : WidevineUpdates::kOff;
}

void LoaferNotify() {
  Loafer().observers.Notify();
}

bool LoaferDetails(CrxUpdateItem* item) {
  LoaferWidevine& s = Loafer();
  ComponentUpdateService* cus = LoaferCus();
  return cus && s.registered &&
         cus->GetComponentDetails(update_client::loafer::kWidevineCdmId, item);
}

std::string LoaferInstalledVersion() {
  CrxUpdateItem item;
  if (!LoaferDetails(&item) || !item.component) {
    return std::string();
  }
  const base::Version& version = item.component->version;
  if (!version.IsValid() || version == base::Version("0.0.0.0")) {
    return std::string();
  }
  return version.GetString();
}

// Off: the installed CDM goes too, or it would still load at the next start
// (its hint file names it). A restart finishes it.
void LoaferRemoveInstalled() {
  base::FilePath dir;
  if (!base::PathService::Get(chrome::DIR_COMPONENT_UPDATED_WIDEVINE_CDM,
                              &dir)) {
    return;
  }
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::BEST_EFFORT},
      base::BindOnce(
          [](const base::FilePath& dir) {
            if (!base::PathExists(dir)) {
              return false;
            }
            const bool had_cdm =
                !base::FileEnumerator(dir, false,
                                      base::FileEnumerator::DIRECTORIES)
                     .Next()
                     .empty();
            base::DeletePathRecursively(dir);
            return had_cdm;
          },
          dir),
      base::BindOnce([](bool had_cdm) {
        // The hint file went with the folder: nothing was lost, so a module
        // chosen again and not yet in is "not downloaded" (LOAF-168).
        Loafer().hint_version.clear();
        if (had_cdm) {
          Loafer().restart_needed = true;
        }
        LoaferNotify();
      }));
}

void LoaferCheck(bool foreground);

void LoaferCheckDone(int number, update_client::Error error) {
  LoaferWidevine& s = Loafer();
  if (!s.checking || number != s.check_number) {
    return;
  }
  if (error == update_client::Error::INVALID_ARGUMENT &&
      s.unknown_retries++ < kLoaferUnknownRetries) {
    // Not registered with the updater yet: try again in a moment.
    s.checking = false;
    s.timeout.Stop();
    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE, base::BindOnce(&LoaferCheck, s.check_foreground),
        base::Seconds(2));
    return;
  }
  s.checking = false;
  s.unknown_retries = 0;
  s.timeout.Stop();
  std::string result = "unreachable";
  if (error == update_client::Error::NONE) {
    if (PrefService* local_state = LoaferLocalState()) {
      local_state->SetTime(kLoaferWidevineLastCheckPref, base::Time::Now());
    }
    CrxUpdateItem item;
    const bool updated = LoaferDetails(&item) &&
                         item.state == update_client::ComponentState::kUpdated;
    if (updated) {
      s.restart_needed = true;
    }
    result = updated ? "updated" : "current";
  }
  for (auto& done : std::exchange(s.waiting, {})) {
    std::move(done).Run(result);
  }
  LoaferNotify();
}

void LoaferCheck(bool foreground) {
  LoaferWidevine& s = Loafer();
  ComponentUpdateService* cus = LoaferCus();
  if (!cus || !s.registered || s.checking ||
      LoaferMode() == WidevineUpdates::kOff) {
    return;
  }
  s.checking = true;
  s.check_foreground = foreground;
  const int number = ++s.check_number;
  s.timeout.Start(FROM_HERE, kLoaferCheckTimeout,
                  base::BindOnce(&LoaferCheckDone, number,
                                 update_client::Error::SERVICE_ERROR));
  LoaferNotify();
  LoaferWidevineOnDemand::Update(cus, foreground,
                                 base::BindOnce(&LoaferCheckDone, number));
}

void LoaferApply() {
  LoaferWidevine& s = Loafer();
  ComponentUpdateService* cus = LoaferCus();
  if (!cus) {
    return;
  }
  const WidevineUpdates mode = LoaferMode();
  update_client::loafer::SetWidevineUpdates(mode);
  if (mode == WidevineUpdates::kOff) {
    s.first_check.Stop();
    s.every.Stop();
    if (s.registered) {
      cus->UnregisterComponent(update_client::loafer::kWidevineCdmId);
      s.registered = false;
      s.registered_settled = false;
    }
    LoaferRemoveInstalled();
  } else {
    if (!s.registered) {
      // RegisterWidevineCdmComponent, with word back once it's registered:
      // until then no version is known, which isn't the same as none
      // (LOAF-168).
      base::MakeRefCounted<ComponentInstaller>(
          std::make_unique<WidevineCdmComponentInstallerPolicy>())
          ->Register(cus, base::BindOnce([] {
            Loafer().registered_settled = true;
            LoaferNotify();
          }));
      s.registered = true;
    }
    if (mode == WidevineUpdates::kAutomatic) {
      if (!s.every.IsRunning()) {
        const bool fast =
            ComponentUpdaterCommandLineConfigPolicy(
                base::CommandLine::ForCurrentProcess())
                .FastUpdate();
        s.first_check.Start(FROM_HERE,
                            fast ? kLoaferFirstCheckFast : kLoaferFirstCheck,
                            base::BindOnce(&LoaferCheck, false));
        s.every.Start(FROM_HERE, kLoaferCheckEvery,
                      base::BindRepeating(&LoaferCheck, false));
      }
    } else {
      s.first_check.Stop();
      s.every.Stop();
    }
  }
  LoaferNotify();
}

}  // namespace

void RegisterLoaferWidevinePrefs(PrefRegistrySimple* registry) {
  registry->RegisterIntegerPref(kLoaferWidevineModePref, 0);
  registry->RegisterTimePref(kLoaferWidevineLastCheckPref, base::Time());
}

void StartLoaferWidevine(ComponentUpdateService* cus) {
  // |cus| is g_browser_process's, looked up again when used.
  DCHECK_EQ(cus, g_browser_process->component_updater());
  Loafer().started = true;
  // The last module installed, as Chromium's hint file names it. One that
  // no longer fits is rejected and its folder deleted at registration, but
  // the hint file stays: that is how a module that stopped fitting is told
  // from one never downloaded (LOAF-168).
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::BEST_EFFORT},
      base::BindOnce([] {
#if BUILDFLAG(IS_LINUX) || BUILDFLAG(IS_CHROMEOS)
        const std::string name =
            GetHintedWidevineCdmDirectory().BaseName().MaybeAsASCII();
        return base::Version(name).IsValid() ? name : std::string();
#else
        // Only Linux keeps a hint file (LOAF-474): elsewhere a module that
        // stopped fitting reads as one never downloaded.
        return std::string();
#endif
      }),
      base::BindOnce([](const std::string& version) {
        LoaferWidevine& s = Loafer();
        s.hint_version = version;
        s.hint_read = true;
        LoaferNotify();
      }));
  LoaferApply();
}

void SetLoaferWidevineMode(int mode) {
  PrefService* local_state = LoaferLocalState();
  if (!local_state) {
    return;
  }
  local_state->SetInteger(kLoaferWidevineModePref,
                          (mode == 1 || mode == 2) ? mode : 0);
  LoaferApply();
}

LoaferWidevineState GetLoaferWidevineState() {
  LoaferWidevine& s = Loafer();
  LoaferWidevineState state;
  state.mode = static_cast<int>(LoaferMode());
  state.version = LoaferInstalledVersion();
  // verify-widevine.mjs: an installed version to test the old-version prompt
  // with, since the suite never downloads the real CDM. Test-only.
  if (state.version.empty()) {
    state.version = base::CommandLine::ForCurrentProcess()->GetSwitchValueASCII(
        "loafer-widevine-test-version");
  }
  if (PrefService* local_state = LoaferLocalState()) {
    state.last_check = local_state->GetTime(kLoaferWidevineLastCheckPref);
  }
  state.checking = s.checking;
  state.restart_needed = s.restart_needed;
  state.settled = s.registered_settled && s.hint_read;
  if (state.version.empty() && state.settled) {
    state.lost_version = s.hint_version;
  }
  state.unusable = state.mode != 0 && state.version.empty() && state.settled &&
                   !state.checking && !state.restart_needed;
  return state;
}

void CheckLoaferWidevineNow(
    base::OnceCallback<void(const std::string&)> done) {
  LoaferWidevine& s = Loafer();
  if (LoaferMode() == WidevineUpdates::kOff || !LoaferCus()) {
    std::move(done).Run("off");
    return;
  }
  s.waiting.push_back(std::move(done));
  if (!s.checking) {
    s.unknown_retries = 0;
    LoaferCheck(/*foreground=*/true);
  }
}

base::CallbackListSubscription AddLoaferWidevineObserver(
    base::RepeatingClosure changed) {
  return Loafer().observers.Add(std::move(changed));
}
'''


def main():
    if len(sys.argv) != 2:
        sys.exit("usage: gen-widevine.py <chromium_src_root>")
    root = sys.argv[1]

    # 1. The gate, and blocked checks that complete.
    cc = root + "/components/update_client/update_checker.cc"
    edit(cc,
         '#include "components/update_client/configurator.h"\n',
         '#include "components/update_client/configurator.h"\n'
         '#include "components/update_client/loafer_widevine_gate.h"\n',
         "update_checker: include the gate")
    edit(cc,
         '    UpdateCheckCallback update_check_callback) {\n'
         '  return;\n',
         '    UpdateCheckCallback update_check_callback) {\n'
         '  // ungoogled\'s block-requests stops every update check; it stays,\n'
         '  // except a check of the Widevine CDM alone, as the user chose\n'
         '  // (LOAF-8). A blocked check completes, as a failed one: update tasks\n'
         '  // queue, and one that never finished held every later one back.\n'
         '  if (!loafer::UpdateCheckAllowed(context->components_to_check_for_updates,\n'
         '                                  context->is_foreground)) {\n'
         '    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(\n'
         '        FROM_HERE, base::BindOnce(std::move(update_check_callback),\n'
         '                                  std::nullopt, ErrorCategory::kUpdateCheck,\n'
         '                                  -1, 0));\n'
         '    return;\n'
         '  }\n',
         "update_checker: the block, gated")

    # 2. The gate's sources.
    gn = root + "/components/update_client/BUILD.gn"
    edit(gn,
         '    "update_checker.cc",\n',
         '    "loafer_widevine_gate.cc",\n'
         '    "loafer_widevine_gate.h",\n'
         '    "update_checker.cc",\n',
         "update_client BUILD.gn: the gate")

    # 2b. What a check says (LOAF-634): the version asked about and what is
    #     needed to pick the right file, nothing else about the computer.
    ser = root + "/components/update_client/protocol_serializer.cc"
    edit(ser,
         '#include "components/update_client/activity_data_service.h"\n',
         '#include "components/update_client/activity_data_service.h"\n'
         '#include "components/update_client/loafer_widevine_gate.h"\n',
         "protocol_serializer: include the gate")
    edit(ser,
         '  request.apps = std::move(apps);\n'
         '  return request;\n',
         '  request.apps = std::move(apps);\n'
         '  loafer::TrimRequest(request);  // LOAF-634\n'
         '  return request;\n',
         "protocol_serializer: the request, trimmed")
    edit(ser,
         '       base::StrCat({prod_id, "-", browser_version.GetString()})},\n',
         '       base::StrCat({prod_id, "-",\n'
         '                     loafer::MajorOnly(browser_version.GetString())})},\n',
         "protocol_serializer: the header's version")
    edit(root + "/components/update_client/protocol_serializer_json.cc",
         '  // HW platform information.\n'
         '  base::DictValue hw_node;\n'
         '  hw_node.Set("physmemory", static_cast<int>(request.hw.physmemory));\n'
         '  hw_node.Set("sse", request.hw.sse);\n'
         '  hw_node.Set("sse2", request.hw.sse2);\n'
         '  hw_node.Set("sse3", request.hw.sse3);\n'
         '  hw_node.Set("sse41", request.hw.sse41);\n'
         '  hw_node.Set("sse42", request.hw.sse42);\n'
         '  hw_node.Set("ssse3", request.hw.ssse3);\n'
         '  hw_node.Set("avx", request.hw.avx);\n'
         '  request_node.Set("hw", std::move(hw_node));\n',
         '  // Loafer (LOAF-634): no "hw", the memory and the processor.\n',
         "protocol_serializer_json: no hw")
    png = root + "/components/update_client/ping_manager.cc"
    edit(png,
         '#include "components/update_client/configurator.h"\n',
         '#include "components/update_client/configurator.h"\n'
         '#include "components/update_client/loafer_widevine_gate.h"\n',
         "ping_manager: include the gate")
    edit(png,
         '  if (events.empty()) {\n',
         '  // Loafer (LOAF-634): Google isn\'t told how a download went.\n'
         '  if (events.empty() || !loafer::PingsAllowed()) {\n',
         "ping_manager: no pings")

    # 3. Loafer's checks may call OnDemandUpdate.
    svc = root + "/components/component_updater/component_updater_service.h"
    edit(svc,
         '  friend class OnDemandTester;\n',
         '  friend class OnDemandTester;\n'
         '  friend class LoaferWidevineOnDemand;  // LOAF-8\n',
         "component_updater_service.h: friend LoaferWidevineOnDemand")

    # 4. The installer: Loafer's side.
    h = root + "/chrome/browser/component_updater/widevine_cdm_component_installer.h"
    edit(h,
         'void RegisterWidevineCdmComponent(ComponentUpdateService* cus);\n',
         'void RegisterWidevineCdmComponent(ComponentUpdateService* cus);\n'
         + INSTALLER_H,
         "installer.h: Loafer's API")
    edit(h,
         'namespace component_updater {\n',
         '#include <string>\n\n'
         '#include "base/callback_list.h"\n'
         '#include "base/functional/callback.h"\n'
         '#include "base/time/time.h"\n\n'
         'class PrefRegistrySimple;\n\n'
         'namespace component_updater {\n',
         "installer.h: includes")
    ic = root + "/chrome/browser/component_updater/widevine_cdm_component_installer.cc"
    edit(ic,
         '#include "base/check.h"\n',
         '#include "base/check.h"\n'
         '#include "base/command_line.h"\n'
         '#include "base/files/file_enumerator.h"\n'
         '#include "base/no_destructor.h"\n'
         '#include "base/path_service.h"\n'
         '#include "base/task/sequenced_task_runner.h"\n'
         '#include "base/timer/timer.h"\n'
         '#include "chrome/browser/browser_process.h"\n'
         '#include "chrome/browser/lifetime/browser_shutdown.h"\n'
         '#include "chrome/common/chrome_paths.h"\n'
         '#include "components/component_updater/component_updater_command_line_config_policy.h"\n'
         '#include "components/prefs/pref_registry_simple.h"\n'
         '#include "components/prefs/pref_service.h"\n'
         '#include "components/update_client/crx_update_item.h"\n'
         '#include "components/update_client/loafer_widevine_gate.h"\n',
         "installer.cc: includes")
    edit(ic,
         '  installer->Register(cus, base::OnceClosure());\n}\n\n'
         '}  // namespace component_updater\n',
         '  installer->Register(cus, base::OnceClosure());\n}\n'
         + INSTALLER_CC +
         '\n}  // namespace component_updater\n',
         "installer.cc: Loafer's side")

    # 5. Registration: only as chosen.
    reg = root + "/chrome/browser/component_updater/registration.cc"
    edit(reg,
         '  RegisterWidevineCdmComponent(cus);\n',
         '  // Loafer (LOAF-8): only once the user chooses Widevine.\n'
         '  StartLoaferWidevine(cus);\n',
         "registration: StartLoaferWidevine")


if __name__ == "__main__":
    main()
