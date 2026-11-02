# Memory Board Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans inline for the user's authorized development; keep one final commit.

**Goal:** Show real Mac memory use as a minimal application map with native icons and quick quit.

**Architecture:** A self-contained `plugins/memory-board` owns an on-demand Objective-C collector, WebServer routes, native client slots, localized copy, build script, and tests. Existing plugin-manager metadata adds enable/disable and export.

**Tech Stack:** Objective-C/AppKit/Mach/libproc, Node ESM, React, existing DSH module loader.

**Spec:** [Design](../specs/2026-11-02-memory-board-design.md).

## Global constraints

- Use existing 3080, no second DSH instance or daemon.
- Read local real app icons and derive theme colors.
- Separate app footprint from physical RAM; do not infer pressure from usage.
- Stop polling on close/hidden; normal quit before confirmed force quit.
- Preserve unrelated work and make one final commit; no hash comparisons.

## Review focus

- Electron helpers aggregate under the outer app without duplicating PIDs.
- Normal quit is only requested until the process actually disappears.
- An app waiting for save remains selectable and can be retried.
- Unreadable metrics appear explicitly; stale data never appears live.
- Plugin removal restores the ordinary workbench.

## Task 1: Native measurements and actions

- [x] Write native integration tests for live physical totals, pressure, native icons, grouped processes, and a disposable test app normal/force quit.
- [x] Run failing tests before adding the helper and service.
- [x] Implement `native/memory-board.m`, `src/collector.js`, `src/index.js`, `scripts/build.mjs`, manifest and patch. Native collection is bounded and serialized; no idle collector.
- [x] Build with clang, run the targeted native/service tests, compare readable kernel counters.

## Task 2: Minimal map and plugin integration

- [x] Test proportional layout and action outcome handling before implementation.
- [x] Implement `src/map.js`, `src/client.js`, `assets/board.css` with real app artwork, per-app themes, inline selection, and close/Escape behavior.
- [x] Register main/sidebar slots and locale dictionaries; add plugin-manager catalog metadata.
- [x] Build the plugin and plugin-manager, run relevant tests and lint.

## Task 3: Product acceptance and delivery

- [x] Restart the existing service for discovery, open real 3080 and verify native data, app logos, resize, selection, close/reopen, and quit only the disposable app.
- [x] Verify discovery/removal and old conversation navigation.
- [x] Update plugin README, bilingual root README, and PROJECT_CONTEXT; review only task files and stage selective changes.
- [x] Commit once; verify existing post-commit restart and final 3080 UI. (Final delivery check.)
