# Changelog

## [1.0.1] - 2026-12-31

### Bellwright

- ExOne now labels its Workshop Companion as optional. An inactive copy in Steam’s normal download folder stays in Available and out of the load order. You can still switch it on or off.
- Preserve the full numeric Steam creator ID when changing a mod’s active flag.
- The separate Companion download targets Bellwright’s November 2026 mod format. Subscribe when a mod lists it as a required item. Launch ExOne on Windows to use native mods.

## [1.0.0] - 2026-12-30

### Bellwright

- Choose **Continue from last save** to return to your campaign with your active mods. ExOne waits for the Steam profile, save list and selected native mods, then uses Bellwright’s own Continue action.
- Keep Bellwright’s startup image on screen while ExOne handles the Early Access notice and main menu. You can switch apps during loading. Moving the mouse, clicking or scrolling on the startup image no longer interrupts Continue.
- Recognize the standard menu by its layout across languages, without installing OCR packs. ExOne checks three frames before sending each command to the game window and confirms the save load in the game log.
- Use **Launch** for the usual menus. WARHAMMER III keeps its existing launch options.

## [0.7.4] - 2026-09-01

### Community Native mods

- Make the Community Native approval dialog explicit: these mods run with the player's Windows user permissions and may load additional files or plugins that ExOne does not independently verify.
- Keep **Verified** reserved for ExcelsiorOne-signed payloads. Community Native mods can be approved for one exact DLL or trusted for future updates from that mod, without a developer-key or submission process.

### Installation detection

- Show a clear **Not installed** state when Bellwright or WARHAMMER III is absent instead of exposing a Windows `EPERM` error.
- Do not create fallback Steam folders for a missing game. Game actions remain disabled until the game is installed; Refresh detects a new Steam installation without restarting ExOne.

### Total War: WARHAMMER III

- Discover inactive local PFH5 mod packs directly in the game's `data` folder while excluding official release packs and always-loaded movie packs.
- Allow local packs to be activated, deactivated, and reordered through the same atomic `used_mods.txt` workflow as Workshop mods without moving or editing any pack file.
- Keep inactive local packs visible so a mod such as **Undead Diversity** can always be switched back on from ExOne Mod Launcher.

## [0.7.3] - 2026-08-04

### Total War: WARHAMMER III

- Treat the root-level `whmm_update.txt` Workshop republishing marker as harmless metadata instead of a gameplay file conflict.
- Continue reporting real overlaps between the same mods; only the exact marker path is excluded, case-insensitively.

## [0.7.2] - 2026-07-26

### ExOne and multi-game support

- Rename the application and Windows package to **ExOne Mod Launcher**, with the ExcelsiorOne lion used for the title bar, window, executable, and legacy-shortcut icon.
- Add a subtle in-content game switcher while keeping the compact application title bar separate from the selected game's identity.
- Preserve the existing `bellwright-mod-launcher` user-data directory so presets, native-code trust decisions, settings, and selected game survive the rebrand.
- Include a small `BellwrightModLauncher.exe` compatibility launcher so existing shortcuts and the public v0.6.1 updater can transition safely to `ExOneModLauncher.exe`.

### Total War: WARHAMMER III

- Add safe in-place activation, deactivation, filtered drag ordering, game-specific presets, preset sharing/import, Workshop-folder access, running-state detection, and direct launch through `used_mods.txt;`.
- Keep every Steam Workshop folder and `.pack` file in place; selection changes are isolated to the atomic `used_mods.txt` writer.
- Make priority intuitive in both games: mod `#1` at the top is highest priority. Bellwright writes it last because its engine priority rises with array position; WH3 writes it first to match the verified WH3 Mod Manager convention.
- Add a real **Continue from last save** button immediately after Launch. It selects the newest `.save` and uses the verified `game_startup_mode campaign_load "<save>" ; used_mods.txt;` sequence from WH3 Mod Manager v2.19.1.
- Hide Continue for Bellwright because no equivalent direct-resume mechanism has been verified; ordinary Bellwright launch behavior remains unchanged.
- Detect matching internal pack files without editing the packs. Exact ordinary file overlaps show the current priority winner; database-table and movie-pack overlaps are reported without inventing a load-order winner.
- Read local Steam Workshop metadata/cache for official titles and thumbnails, preserve a local-image fallback, and fit previews without cropping.
- Keep Bellwright-only Native Runtime status and behavior out of the WH3 view; the remaining four dashboard items expand evenly across the row.

### Shared launcher fixes

- Keep search active across both columns while allowing filtered drag-and-drop to place a mod relative to the visible anchor without disturbing hidden entries.
- Replace the in-content selected-game mark with the installed game's executable icon while preserving the ExOne lion as the application icon.
- Include the WH3 Mod Manager MIT attribution in `THIRD_PARTY_NOTICES.md`.
- Preserve all existing Bellwright activation, ordering, presets, settings, native-runtime loading, updater, and Workshop behavior.

## [0.6.1] - 2026-07-22

- Make file-conflict details accept mouse input and scroll independently instead of scrolling the mod list behind them.
- Keep the conflict popup open while the pointer moves from the warning badge into the popup, then close it after the pointer leaves.
- Stop the conflict popup from following the pointer so its scrollbar remains reachable.
- Add regression coverage for interactive conflict-detail scrolling.

## [0.6.0] - 2026-07-20

- Load approved native DLLs directly from their local or Steam Workshop mod folders without copying or renaming them into a launcher runtime cache.
- Automatically detect a single x64 native DLL, parse PE imports to distinguish the main mod DLL from local dependencies, and offer a one-time selection when a package is genuinely ambiguous.
- Allow several native mods in one Bellwright process and track them by their real module paths.
- Open native loading to community authors without a central allowlist. Unsigned DLLs require explicit user approval for one exact version or the specific mod; signed payloads receive a `Verified` status.
- Verify official native payloads with a pinned ExcelsiorOne Ed25519 public key and bind the payload hash, manifest, and supported Bellwright builds into the signature.
- Keep the launcher-bundled injector integrity-pinned while passing it the selected DLL path and Bellwright PID explicitly.
- Support the signed Settlement Immigration 1.2.0 runtime, which makes newcomers ask permission to settle and gives accepted immigrants zero Used Renown cost.
- Preserve native mod options in their Workshop folder; Settlement Immigration keeps all ten newcomer-frequency profiles without a staged config copy.
- Add regression coverage for direct injection, signed and unsigned trust, automatic DLL discovery, dependency roots, and ambiguous packages.
- Prevent a stale full-state refresh from replacing a newer `Loaded` native-runtime event with an outdated `Waiting` label.
- Keep local native mods separate from Workshop identities even when `modinfo.json` contains a copied or spoofed Steam item ID, so approvals and loaded status cannot leak between them.
- Replace the PowerShell relaunch handoff with a small x64 Windows GUI helper that starts the updater with no console window and no inherited standard handles.
- Spell out that one-time DLL approval is hash-specific while trusting a mod also permits its future Workshop DLL updates.
- Keep automatic updating from v0.5.8 through v0.5.10: their existing in-place updater installs v0.6.0, and the new GUI-safe handoff takes over for every later update. Versions through v0.5.7 may still require one final manual download.
- Exclude Electron's unused `resources/default_app.asar` fallback from the portable package so legacy updaters cannot keep the extracted copy locked and leave their download session behind after the first v0.6.0 launch.

## [0.5.10] - 2026-07-17

- Show a small notification badge on the Update button after a background check confirms that a newer Windows release is available.
- Retry removal when Windows temporarily locks an updater file with `EBUSY`, `EPERM`, `EACCES`, or `ENOTEMPTY`.
- Schedule another background cleanup pass after a failed attempt instead of leaving a partially removed update session forever.
- Never partially delete the update session containing the currently running launcher; a hidden detached cleanup helper removes that session after the process exits.
- Keep both the updater and deferred cleanup PowerShell processes hidden.

## [0.5.9] - 2026-07-16

- Remove downloaded ZIPs, extracted packages, updater scripts, logs, `.new-*` folders, and `.old-*` backups after a verified update.
- Clean update caches and failed updater folders left by older launcher versions, including older adjacent versioned portable installations when running from the stable `BellwrightModLauncher` folder.
- Verify the GitHub release asset SHA-256 digest before extracting or applying it.
- Hide the PowerShell updater window.
- Verify the installed version and restarted launcher process before deleting the rollback copy.
- Restore and restart the previous version after a recoverable update failure, show a visible error, and remove failed staging files.
- Preserve recovery files only if rollback itself cannot be completed, avoiding destruction of the last usable launcher copy.

## [0.5.8] - 2026-07-16

- Reworked portable updates to replace files inside the stable installation folder instead of renaming the folder itself.
- Added rollback from an external backup if in-place activation fails.
- Versions through v0.5.7 may require one final manual installation because their older updater still uses whole-folder replacement.

## [0.5.7] - 2026-07-16

- Changed the public author identity and launcher interface branding to ExcelsiorOne.
- Added the new Settlement Immigration runtime namespace while retaining a non-public legacy compatibility alias for cached older manifests.

## [0.5.6] - 2026-07-16

- Fixed Windows self-updates failing after download because the updater inherited the launcher's installation folder as its working directory.
- The updater now moves to its staging folder before replacing the portable installation.
- New portable archives keep the version in the ZIP filename while using the stable internal folder name `BellwrightModLauncher`.
- Versions through v0.5.5 may require this one manual download because their old updater cannot install its own repair.

## [0.5.5] - 2026-07-16

- Added launcher-controlled configuration files for trusted native mods without changing their verified payload.
- Added ten exact Settlement Immigration presets: 1 through 10 newcomers per in-game day.
- Give every scheduled newcomer a separate random arrival time between 07:00 and 22:59.
- Added trust and compatibility support for Bellwright Steam build 24204729.
- Check the installed Bellwright executable before launch and show native-mod incompatibility on the affected card instead of claiming the payload is ready.
- Verify and stage native configuration beside the trusted payload before injection.
- Added regression coverage for native runtime config variants and pre-launch compatibility reporting.

## [0.5.4] - 2026-07-15

- Fixed native mods silently failing when the launcher window was closed before Bellwright reached the main menu.
- Keep the native-runtime watcher alive in the background while Bellwright is starting or running, then exit automatically after the game closes.
- Reopen the launcher window when its executable is started again while the background watcher is active.
- Show the Bellwright process ID in the loaded native-runtime status for unambiguous session verification.
- Added regression coverage for pending injection, background shutdown, and reopening the hidden launcher.

## [0.5.3] - 2026-07-14

- Fixed the downloaded update installer being terminated together with Electron before it could replace the launcher folder.
- Replaced the detached child-process handoff with Electron's post-exit relaunch mechanism.
- Added regression coverage for the updater handoff and verified a complete v0.5.1-to-v0.5.2 replacement on a disposable installation.
- Versions through v0.5.2 may require one manual download of v0.5.3; automatic updates use the repaired handoff from v0.5.3 onward.

## [0.5.2] - 2026-07-14

- Added trust for the repaired Settlement Immigration v1.0.1 native payload.
- Removed trust for the faulty v1.0.0 payload so the launcher cannot load the known crashing build.

## [0.5.1] - 2026-07-12

- Fixed the updater crashing with `TypeError: crypto.randomBytes is not a function` before downloading a release.
- Added regression coverage requiring the main process to use Node's explicit `node:crypto` implementation.
- Versions through v0.5.0 require one manual download of v0.5.1 because the broken updater fails before it can install its own repair. Automatic updates work again from v0.5.1 onward.

## [0.5.0] - 2026-07-12

- Fixed large mod collections making the entire launcher and its text microscopically small.
- Replaced global auto-scaling with independently scrollable Available and Active columns.
- Compacted the static header, status, search, and preset controls to leave substantially more room for mod lists.
- Stabilized card columns so badges and optional settings no longer shift action buttons or wrap mod titles.
- Added Chromium layout regression checks for 10, 50, 100, and 200 active mods.
- Added a settings button for compatible asset-only mods.
- Added schema-versioned signed package variants with SHA-256 verification, atomic staging, and rollback.
- Blocked settings changes while Bellwright is running.
- Saved mod settings in local presets and shared `BWL1` preset codes.
- Reapplied saved settings before game launch when a Workshop update restored default files.
- Added four automated safety and switching tests for the variant system.

## [0.4.1] - 2026-07-10

- Fixed launcher updates that could close without installing or restarting.
- Isolated each download in a unique staging folder to avoid locked-file failures on retry.
- Waits for the complete old launcher process tree before atomically replacing the installation.
- Preserves an external update log and restores the previous installation if activation fails.
- Upgrading from v0.3.0 or v0.4.0 requires one manual download because their updater exits before its installer process starts; updates from v0.4.1 onward are automatic again.

## [0.4.0] - 2026-07-10

- Added trusted native runtime mod manifests and payload integrity checks.
- Added Bellwright build compatibility checks before native code is loaded.
- Added automatic main-menu injection through a launcher-bundled injector.
- Added native runtime status to the dashboard and individual mod cards.
- Workshop mods cannot supply executable injectors; unknown native payloads are blocked.

## [0.3.0] - 2026-07-07

### Highlights

- Share complete mod presets as compact `BWL1` codes.
- Preview an imported preset before saving it, including exact load order and installed or missing mod status.
- Open missing Steam Workshop mods directly from the import preview.
- Reorder active mods with arrow controls or drag and drop. Presets now preserve that order.
- Detect likely asset conflicts and show concise details from the warning icon on each affected mod.

### Reliability

- Disabled Workshop mods now stay disabled when Steam downloads an updated copy.
- A fresh Workshop update safely replaces the stale disabled copy instead of producing a `Target already exists` error.
- Loading an incomplete preset is blocked before any active mods are changed.
- Disabled local mods are kept outside `Content/Mods` so Bellwright cannot mount them accidentally.
- The launcher automatically follows Bellwright's running and closed state, even while its window is in the background.
- Mod state, `modinfo.json`, and `modloadorder.json` are kept in sync when mods are enabled, disabled, reordered, or loaded from a preset.

### Interface

- Replaced the blue Windows frame with a compact custom title bar and native-style minimize and close controls.
- Added automatic content fitting so the main window no longer needs a page scrollbar.
- Added cursor-following conflict tooltips without adding another section to the main screen.
- Kept sharing and importing inside the existing preset toolbar to avoid clutter.

### Notes

- Shared presets contain mod identifiers and load order, not mod files.
- Local mods that are missing on the receiving computer are clearly marked and must be installed separately.
- Conflict detection uses asset metadata from each mod's `modinfo.json`; it cannot detect every possible gameplay or Blueprint logic conflict.

### Links

- [Download from GitHub Releases](https://github.com/sergistarkusa/bellwright-mod-launcher/releases)
- [Join the Discord](https://discord.gg/Nnqt8S2r7n)
- [Support development on Ko-fi](https://ko-fi.com/excelsiorone)

## [0.2.0] - 2026-07-03

- Added named preset saving and loading.
- Added self-update checks, download progress, and clean restart-to-apply updates from GitHub Releases.

## [0.1.2] - 2026-07-01

- Initial public release of Bellwright Mod Launcher.
