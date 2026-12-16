# Resuming an interrupted build

## The build is resumable

siso/ninja persist their state to `out/<dir>/`:

- `.ninja_log` — every completed step (168k+ entries on a full build)
- `.siso_deps`, `.siso_fs_state.journal` — dependency and filesystem state
- the object files themselves

If a build dies for any reason, re-running `scripts/build.sh` continues from
where it stopped. You lose only the compiles that were in flight — seconds
to minutes, never the hours already banked.

## Stale lock after an unclean kill

`out/<dir>/.siso_lock` exists while a build runs. If the build is killed
hard (SIGKILL, power loss) the lock can survive and block the next run.

Before deleting it, **confirm no build is actually running** — two
concurrent builds writing the same output directory will corrupt it:

```bash
pgrep -af 'siso|autoninja|ninja'
```

If that returns nothing, the lock is stale and safe to remove:

```bash
rm -f "$CHROMIUM_ROOT"/out/Default/.siso_lock
```

## Never edit a running script

bash reads a script lazily, line by line, as it executes. Editing
`scripts/build.sh` while a build is running can make the still-executing
shell read a garbled offset and do something arbitrary.

Wait for the build to finish before touching the scripts it is running.
Editing `config.sh` or the patch scripts mid-build is fine — those aren't
being executed.

## Making a long build survive a dead terminal

`scripts/build.sh` run directly from a shell is a child of that shell. To
guarantee it outlives the terminal, detach it:

```bash
setsid nohup ./scripts/build.sh > build.log 2>&1 < /dev/null &
```

`setsid` gives it its own session, so it has no controlling terminal to be
hung up on, and it reparents to init.

## Editing a `.grd` is close to a full rebuild

Branding touches `chrome/app/chromium_strings.grd`. That regenerates the grit
headers under `chrome/grit/`, which are included across most of
`chrome/browser` — so a two-string change cascades into thousands of
translation units.

Measured on the milestone-1 build: **12,947 objects rebuilt in the first two
hours**, against ~46,000 for a full build. Not the "few minutes and a relink"
a two-line diff suggests.

Practical consequence: **batch string and branding changes.** Landing them one
at a time costs a near-full rebuild each. Patches that touch only `.cc`/`.h`
in one component are genuinely incremental; patches that touch `.grd`,
`.gni`, or `BUILD.gn` are not.

## Resource changes cascade too, not just `.grd`

Measured on the icon-fix build: replacing 22 PNGs and two `.cc` files rebuilt
**12,000+ objects over 2h06m** — nearly the same as the string change. Swapping
`chrome_100_percent.pak` regenerates grit headers that a large slice of
`chrome/browser` includes, so a handful of images behaves like a broad source
change.

Rule: **batch branding, string, icon and resource work into a single build.**
Landing them one at a time costs a near-full rebuild each time.

## The mid-run edit bug, realized (2026-08-31)

The hazard documented above ("never edit a running script") was violated by
adding `--dev` to `scripts/build.sh` while iteration 4 executed it. The build
itself finished GREEN after 2h07m; then bash, reading the script lazily from
a now-shifted offset, executed the literal text of an unrelated line and the
run reported exit 127. Cost: a false failure ping and nearly a discarded
good build.

Fix: the driver (`scripts/build-driver.sh`) copies `scripts/build.sh` to a
temp file and executes the copy, making in-flight runs immune to edits.
