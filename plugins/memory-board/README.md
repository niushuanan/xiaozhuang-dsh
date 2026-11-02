# Memory board

Open **内存看板 / Memory** in the existing DSH sidebar. The minimal map shows installed application icons and theme colors; larger rectangles represent larger application footprints. Select an application to quit it normally. Force quit requires confirmation and may lose unsaved work. The page reports completion only after the application disappears. Close the board, or press Escape, to return to the conversation; polling stops while the panel is closed or the browser is hidden.

## Measurements

The native macOS helper reads physical RAM from `hw.memsize`, VM counters from `host_statistics64`, swap from `vm.swapusage`, and the actual kernel pressure level from `kern.memorystatus_vm_pressure_level`. Used RAM is non-purgeable internal memory plus wired and compressed pages. File-backed and purgeable pages form reclaimable cache. If pressure cannot be read, the board says so.

Application rectangles use libproc `ri_phys_footprint`, including compressed and swapped allocations, grouped once per PID into the outer application bundle or its process ancestry. Their sum can exceed physical RAM and is never subtracted from, or added to, the physical-memory bar. Unattributed current-user processes and noninteractive system-app helpers are grouped under System & background; system usage outside the current user's readable processes remains represented by the separate whole-machine totals. Icons come from NSWorkspace. Recognized applications use brand colors; others use a dominant icon color. Small blocks keep their icon and expose their name and size on hover or selection. System details reveal constituent processes.

## Plugin operation

Run `node scripts/build.mjs` in this directory on a Mac with Xcode Command Line Tools. The script bundles the browser entry and compiles the Objective-C helper; no extra daemon, database, remote icon service, or administrative permission is needed. `node --test test/*.test.mjs` runs targeted checks; the native action tests launch and quit only a disposable test-owned app. Other platforms can build the browser plugin and show the Mac requirement.

The Host reuses DSH's connection authentication and Host/Origin checks before every route. Quit actions additionally validate same-origin JSON, then bind the target to the current app's PID, canonical bundle path, and user ID. The collector runs only on visible-page requests, shares concurrent reads, caches native artwork, and cancels active work on plugin disposal. Refresh/cache intervals are configurable as `refreshIntervalMs` (default 3000) and `cacheMs` (default 1500, below the refresh interval).

All source, assets, tests, build logic, and native code live in this directory. Disable/export it through the existing plugin manager, or remove this directory to remove the feature.

Apple references: [memory usage](https://support.apple.com/en-au/guide/activity-monitor/actmntr1004/mac), [memory footprint](https://developer.apple.com/videos/play/wwdc2021/10180/), [kernel pressure](https://github.com/apple-oss-distributions/xnu/blob/main/doc/vm/memorystatus_notify.md).
