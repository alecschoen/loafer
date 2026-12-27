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

## Changing the scripts while a build runs

`scripts/build-driver.sh` runs a copy of `build.sh`, so that one can be edited
meanwhile. A script started directly is read line by line as it runs, and an
edit can make it do something arbitrary: leave it alone until it's done.

## Making a long build survive a dead terminal

A build started from a terminal ends with it. To keep it going, detach it:

```bash
setsid nohup ./scripts/build.sh > build.log 2>&1 < /dev/null &
```

## What rebuilds nearly everything

Changing a string (a `.grd` file), an icon or another packed resource rebuilds
the headers most of `chrome/browser` includes: 12,000 objects or more, about two
hours, for a two-line change. The same goes for `.gni` and `BUILD.gn` files. A
change to only `.cc` or `.h` files of one part is small.

So **put branding, strings, icons and resources in one build**, not one at a
time.
