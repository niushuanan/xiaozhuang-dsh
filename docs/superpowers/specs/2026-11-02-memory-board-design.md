# Mac memory board

Reference: native DSH plugin design.

The user approved development after reviewing the concept image and requested a much simpler screen, each application's own logo and theme color, quick quitting, and one final commit.

## Product

One sidebar entry opens a full-width memory map. The header shows macOS memory pressure and physical memory used. A thin bar separates used memory, reclaimable cache, and free memory. Application rectangles encode relative memory footprint, with the installed application's actual icon and a color extracted from that icon. Clicking a rectangle reveals an inline action strip; normal quit is primary, force quit requires explicit confirmation. Closing the panel returns to the conversation and stops polling. No permanent detail sidebar, graphs, cleanup scores, or background scanner.

## Measurement

An Objective-C helper reads Mach VM counters, swap usage, the kernel pressure level, and libproc physical footprints. Electron helpers and descendants are grouped into their owning outer application bundle. Processes without an application owner appear as background processes, with their identities available on selection. Footprints include compressed/swapped memory and cannot be added to the physical-memory bar. Icons come from NSWorkspace, never remote guessed assets. Unknown pressure is shown as unavailable, never inferred from a percentage.

## Approaches

The selected approach is a native helper inside one self-contained plugin, loaded into the existing 3080 workbench. Shell RSS aggregation omits compressed memory and cannot identify apps reliably; a separate monitoring service adds deployment and idle overhead. The helper runs only for visible-page requests; no new database or daemon is introduced.

## Integration and acceptance

Reuse existing main/sidebar slots, locale dictionaries, WebServer routes, plugin discovery, and plugin-manager controls. Native actions validate the target PID, bundle, and owner, with no shell interpolation. Only the test-owned disposable app is closed during acceptance. Check live counters, actual icons, proportional rectangles, normal and forced quit, close/reopen, and existing conversation navigation. Preserve all unrelated working changes; stage this feature alone and commit once. No hash comparisons.
