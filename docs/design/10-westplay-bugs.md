# Design: item 10 (WestPlay's top public bugs that are in our code)

Researched and designed by Opus, 2026-11-26, from WestPlay issues #1-#108 (`gh`). WestPlay 3.0.0-beta.1 (2026-11-21) is closed source ("All rights reserved"), so no fix after 2.4.1 can be copied; the promised "2.4.2" never shipped. Only bugs on ≤2.4.1 still open in our code.

| # | Issue | In our code? | Fix |
|---|---|---|---|
| A | #86 "Failed to kill WestPlay" on update (AMD `atieclxx.exe` holds the exe; Tauri NSIS Restart Manager aborts) | Yes (also manual reinstall) | 1 |
| B | #108 #107 #97 STATUS_BREAKPOINT, window dies (WebView2/Edge 158-159) | Partly (only onboarding demo guarded by `canAnimate()` in `ui/src/cabin/state/launch.ts`; truck page reload at `crates/host/src/lib.rs` ~526 can loop) | 2 |
| C | #46 page error at setup step 4 | Yes (same cause; no `ProcessFailed` handler, nothing logged) | 2 |
| D | #93 whole UI at 200% | Unconfirmed (needs reporter machine) | 3 (defensive + logging) |
| E | #31 #19 #61 #58 #90 #20 map build OOM / 0xC0000409 | Partly (OOM recorded as lasting failure, most likely with Prepare Maps Faster on) | 4 |
| F | #71 "close the game" while it's closed | Yes (`InstallError::from`, `crates/setup/src/plugin.rs:73`, maps any sharing/lock violation to `InUse`) | 5 |
| G | Our `HAS_FEED=false` → About says "Up to date" though it never checked | Yes | 6 |
| — | #62 checkbox below fold | Not on the slim page (scrolls); check old onboarding map step scrolls | check only |
| — | #77 #8 SmartScreen (unsigned) | not code; later Azure Trusted Signing | — |
| — | #32 #66 #73 overlay crashes | already fixed in our 2.4.1 plugin | — |

## Fix 1: setup survives a process holding `haulnav.exe` (#86)
`app/installer/hooks.nsh` `NSIS_HOOK_PREINSTALL` (runs before Tauri's `CheckIfAppIsRunning`), after the WebView2 check:
1. Close real Cab Deck processes by name only: `nsExec::ExecToStack 'tasklist /FI "IMAGENAME eq haulnav.exe" /NH'`; if output contains `haulnav.exe`, ask (or close straight away when silent/passive) `taskkill /IM haulnav.exe /T /F`, `Sleep 1000`. Same for `haulnav-maps.exe`.
2. For each of `haulnav.exe`, `haulnav-maps.exe`, `haulnav-probe.exe` in `$INSTDIR`: `Delete "$INSTDIR\<f>.old"`; if it still exists use `GetTickCount` for a unique `.old-N`; `Rename "$INSTDIR\<f>" "$INSTDIR\<f>.old…"` (renaming a mapped image is allowed); `Delete /REBOOTOK` the old file.
3. Same steps as `NSIS_HOOK_PREUNINSTALL` (with `un.` function copies).
`app/src/main.rs`: `remove_install_leftovers()` right after `log::init()`: delete `*.old` / `*.old-*` beside `current_exe()`, best effort, logged.
Tests: pure Rust name filter (`haulnav.exe.old-123`, `haulnav.exe.old` match; `haulnav.exe` doesn't). Manual on a release build (hold exe with `LoadLibraryExW(path,0,0x20)`, run v2 setup).

## Fix 2: WebView2 158+ crash (#108 #107 #97 #46)
1. `ui/src/cabin/state/launch.ts`: `canAnimate()` false when `chromiumMajor() >= 158 && chromiumMajor() < VT_SAFE_FROM` (major from `Edg/` or `Chrome/` in UA; `VT_SAFE_FROM = 999` until a fixed WebView2 is tested); also false when sessionStorage/URL has `noTransitions`. Tests in `launch.test.ts`: UAs 157/158/159, flag.
2. `crates/host/src/lib.rs` ~526: on `Failure::Page`, count crashes; second within 10 min → reload with `?noTransitions` (or post `{"type":"noTransitions"}` the page latches). Log "cabin page crashed N times; animations off". Unit test the counter as a pure struct with injected time.
3. `app/src/main.rs` `.setup`: `window.with_webview(|w| …)` → `CoreWebView2()` → `add_ProcessFailed`; log kind, exit code, reason (`ICoreWebView2ProcessFailedEventArgs2`); render-process kinds → `Reload()` at most 3 per 5 min, then a native message box pointing to the log. Add `webview2-com` (same version as crates/host) and `windows` to `app/Cargo.toml`.

## Fix 3: zoomed UI (#93), defensive
`ui/src/companion/Companion.tsx` ~548: `call('companion_ready', { innerWidth: window.innerWidth, dpr: window.devicePixelRatio })`; update mock in `preview.ts`. `app/src/main.rs` `companion_ready` takes `Option<f64>` args; `logical = inner_size / scale_factor` (900 expected); if `|innerWidth / logical − 1| > 0.05` → `window.set_zoom(logical / innerWidth)` … (cancel the extra zoom; derive the right direction in a pure tested fn), log all values, once per start. Tests: ratio fn (900/900 none; 450/900 → correction; 880/900 none).

## Fix 4: map builds recover from out of memory (#31 #19 #61 #58 #90)
- `crates/host/src/map_process.rs`: classify OutOfMemory (new variant `OutOfMemory { error }` in `crates/setup/src/map_builder.rs::Failure`, or a flag) when `said_last` found "memory allocation of", or exit `0xC0000409`/`0xC0000005` with no "panicked at".
- `crates/host/src/maps.rs` build fn (~1010-1120): on OOM with `request.fast` → log "out of memory in faster mode; trying once more the gentle way", rebuild with `fast: false`; only if that fails record in `failed`. If not fast, record with a clearer error (needed vs free, hint to close programs / enlarge page file).
- `MapStatus::Failed` gains `outOfMemory: bool`; PC window shows the hint in plain words (words files).
- Log `ullAvailPageFile` / `ullTotalPageFile` in the "building … free" line.
- Tests: extend `says_it_couldnt_get_memory` to assert OOM classification; pure retry-decision test per fast × failure kind; existing map_process test still passes.

## Fix 5: "close the game" when it's closed (#71)
- New `crates/setup/src/holders.rs`: `fn holders(path) -> Vec<(u32, String)>` via Restart Manager (`RmStartSession`, `RmRegisterResources`, `RmGetList`). Feature `Win32_System_RestartManager` in `crates/setup/Cargo.toml`; module in `lib.rs`.
- `plugin.rs` `copy_into` / `remove_from` on sharing/lock violation: `game::running()` → `InUse` as today; else retry 5× 400 ms (antivirus); then rename trick `haulnav.dll` → `haulnav.dll.old-N`, write new, delete leftover at next install/start; still failing → new `InstallError::HeldBy(Vec<String>)`. `app/src/setup.rs::install_plugin` → `PluginOutcome::HeldBy { names }`; PC window says "<names> is using the plugin file". Always log holders.
- Tests: extend the `LoadLibraryW` test at `plugin.rs:332` (loaded copy, no game: install succeeds leaving `.old-`, next call removes it); `holders()` returns the test's own process name; extend report JSON test in `app/src/setup.rs` with `HeldBy`.

## Fix 6: updater, honest while the repo is private
Keep `HAS_FEED=false`. `look_for_update` returns `{ feed: false }` (field in `ui/src/companion/update.ts`). `About.tsx`: version + a "Check for a new version" row opening `https://github.com/doolecg/cab-deck/releases` (opener already used for the source URL); no "Up to date" when there's no feed. Test in `update.test.ts`.
When public later: `tauri signer generate`, `pubkey` + `endpoints: ["https://github.com/doolecg/cab-deck/releases/latest/download/latest.json"]`, `createUpdaterArtifacts: true`, `HAS_FEED = true`, a GitHub Action uploading `.exe`, `.sig`, `latest.json`. Fix 1 is a prerequisite.

## Files
`app/installer/hooks.nsh`; `app/src/{main.rs,update.rs,setup.rs}`, `app/Cargo.toml`; `crates/setup/src/{plugin.rs,holders.rs,lib.rs,map_builder.rs}`, `crates/setup/Cargo.toml`; `crates/host/src/{map_process.rs,maps.rs,lib.rs}`; `ui/src/cabin/state/{launch.ts,launch.test.ts}`; `ui/src/companion/{Companion.tsx,preview.ts,update.ts,update.test.ts,pages/About.tsx}` + words files (OOM hint, HeldBy, releases link).
Order: 1, 2, 5, 4, 6, 3. Fixes 3 and 4 need a player's log before claiming fixed.
