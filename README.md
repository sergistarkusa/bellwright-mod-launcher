# ExOne Mod Launcher

Windows multi-game mod launcher by ExcelsiorOne. Bellwright and Total War:
WARHAMMER III are supported through one stable, game-aware interface.

**New in 1.0** · Choose **Continue from last save** in Bellwright to go
straight to your campaign with your selected mods. You can switch apps
while the game loads. [Download for Windows](https://github.com/sergistarkusa/bellwright-mod-launcher/releases/latest)
or click **Update** in an existing installation.

It shows installed mods in two compact columns:

- **Available**: discovered but unselected mods
- **Active**: mods selected for the current game

Drag a mod between columns or use the row action button to enable/disable it.
Use the game name in the main header to switch games.

## Features

- Manage local Bellwright mods and subscribed Steam Workshop mods.
- Manage the WH3 selection and load order through `used_mods.txt` without moving
  or editing Steam Workshop files; priority `#1` at the top is highest for
  order-sensitive exact ordinary-file overlaps.
- Keep disabled local and Workshop mods in reversible launcher-managed folders.
- Keep Workshop mods disabled after Steam downloads an updated copy, replacing the stale disabled files with the update.
- Prevent mod changes while the selected game is running.
- Clearly show when the selected game is not installed, without creating placeholder Steam folders or exposing a raw Windows permission error.
- Refresh the running/closed game state automatically.
- Open the relevant Bellwright or WH3 mod folder.
- Launch Bellwright through Steam or launch WH3 directly with its verified
  `used_mods.txt;` argument.
- Choose **Continue from last save** in Bellwright to resume the active profile.
  ExOne checks the standard menu layout and the current Steam profile's saves.
  There is no language list or Windows OCR pack to configure. A changed
  layout or an unconfirmed profile can leave you at the menu.
  ExOne holds a frame of Bellwright's own startup screen over Early Access
  and the main menu, then fades back to the game when the world loads.
  You can use other apps while the save loads. ExOne targets the verified
  game window in the background and hides its cover when you switch apps.
  Moving, clicking or scrolling on the cover doesn't cancel Continue.
  Regular **Launch** still shows the menus. See [Bellwright Continue](BELLWRIGHT-CONTINUE.md).
- Continue the newest WARHAMMER III save directly with the selected mods by
  using the verified `game_startup_mode campaign_load "<save>" ; used_mods.txt;`
  argument sequence. The mechanism is based on the open-source WH3 Mod Manager
  v2.19.1 and its MIT attribution is included in
  [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
- Load verified and community native runtime mods directly from their local or Steam Workshop folders after Bellwright reaches the main menu, even if the launcher window is closed while the game starts.
- Mark signed payloads as verified and require an explicit user warning before running unsigned community DLLs. Community Native mods are available to all authors, but are not reviewed or verified by ExcelsiorOne.
- Save and load game-specific named mod presets, including load order.
- Configure compatible asset and native mods from a launcher-provided settings menu, with no script extender required.
- Preserve selected mod options in named and shared presets and restore them after Workshop updates.
- Share Bellwright presets as `BWL1` codes and WH3 presets as `EX1W3` codes,
  with game validation and missing-mod previews before import.
- Change active mod load priority through Bellwright's `modloadorder.json`.
- Show one consistent user-facing priority direction: mod `#1` at the top is
  highest priority for order-sensitive file overlaps. Bellwright stores that
  priority in reverse array order, while WH3 stores the highest-priority mod
  first in `used_mods.txt`. WH3 database and movie-pack conflicts are reported
  without claiming a load-order winner.
- Show active Bellwright conflicts from shared assets listed in `modinfo.json`
  and active WH3 conflicts from read-only pack indexes.
- Check quietly for a newer launcher release, show an Update notification badge, and install it with visible download progress.
- Join the Bellwright Discord section from the app.
- Support ExcelsiorOne through Ko-fi.

## Download

Get the Windows portable ZIP from [GitHub Releases](https://github.com/sergistarkusa/bellwright-mod-launcher/releases/latest).
The [Steam Workshop companion](https://steamcommunity.com/sharedfiles/filedetails/?id=3760727965)
provides information and release notes. Subscribe if a mod lists it as a required item.
You can leave the Companion in **Available**. You do not need to activate it in
Bellwright or ExOne. Download the Windows launcher separately and run it when
starting Bellwright with native mods.

Unzip it anywhere and run `ExOneModLauncher.exe` from the stable
`ExOneModLauncher` folder. The downloaded ZIP filename contains the release
version; the application folder does not.

ExOne v1.0.1 reuses the existing `bellwright-mod-launcher` user-data directory,
so presets, trusted native mods, settings, and the selected game are preserved.
ExOne checks for new releases at startup.
Users on Bellwright Mod Launcher v0.5.8 or newer can use the normal Update
button. On v0.5.7 or older, install the ZIP manually once.
The package includes a small `BellwrightModLauncher.exe` compatibility
launcher so existing shortcuts and the v0.6.1 updater transition safely to
`ExOneModLauncher.exe`.

**Native mod users should install v0.6.0 or newer.** The launcher remains active in the background until native runtime loading is complete, loads each approved DLL directly from its mod folder, and exits automatically when Bellwright closes. Starting the launcher executable again restores its window.

The updater does not depend on Microsoft Edge. It downloads the GitHub Release directly over HTTPS and uses a GUI-safe native handoff to start hidden Windows PowerShell for ZIP extraction and in-place replacement. The handoff does not create or inherit a console window. Cleanup retries temporary Windows file locks and schedules another background pass if a lock outlives the first attempt.

See [CHANGELOG.md](CHANGELOG.md) for release details.

## Notes

This is an unofficial community tool and is not affiliated with Donkey Crew, Snail Games, or Steam.

For Bellwright, the launcher moves mod folders between active and disabled
locations, updates `modinfo.json` active flags when possible, and keeps disabled
local mods outside `Content/Mods` so Bellwright does not mount them accidentally.
For WH3, it changes only `used_mods.txt`; Workshop folders stay in place. The
launcher starts the detected `Warhammer3.exe` with `used_mods.txt;`, matching
the command format observed from the installed game. Continue selects the
newest `.save` by modification time from the game's normal roaming save folder
and adds the verified campaign-load arguments without modifying the save.
ExOne presents WH3 priority from highest to lowest, so the mod numbered `01`
at the top is written first in `used_mods.txt` and has the highest priority for
order-sensitive exact ordinary-file overlaps. Database-table conflicts and
movie packs are reported without claiming a load-order winner.
Close the selected game before changing mod state, load order, or presets.

Native mods can declare their entry DLL in `native-runtime.json`, or place x64 DLLs in a `native` folder for automatic discovery. When several DLLs are present, the launcher parses their PE import graph and loads the root mod DLL instead of its dependencies. An ambiguous package receives a one-time DLL picker. The bundled injector receives the selected DLL's absolute path and loads it directly from the mod folder; Workshop packages cannot provide their own executable injector.

An ExcelsiorOne Ed25519 signature gives a payload the `Verified` status and cryptographically binds its hash, manifest, and supported Bellwright builds. Signatures are optional for Community Native mods. Community Native mods may load additional files or plugins that the launcher does not independently verify. They are not reviewed or verified by ExcelsiorOne, and are not silently executed: the user can approve the exact version or trust future updates from that specific mod after a native-code warning.

Bellwright must be started while the launcher is running whenever a native mod is enabled. Launching the game directly from Steam while the launcher is not running cannot load native Workshop payloads. Launching through the launcher is the supported path.

Several approved native mods can be active at once. The launcher tracks each one by its real absolute module path instead of renaming every payload to the same staged filename.

Presets are separated by game and store the active Workshop/local identities,
load order, pack order, and compatible launcher settings where applicable.
Existing presets without a game marker remain Bellwright presets. Loading a
preset changes the selected mod set and order, so the selected game must be
closed. WH3 preset loading preserves additional selected local data packs so a
preset does not silently switch them off.

Compatible mods can ship a schema-versioned `launcher-settings.json` plus signed package or bounded `.cfg` variants inside their own folder. Variant payloads use a non-mountable `.variant` suffix until selected. The launcher validates every declared path and SHA-256 hash, stages the complete replacement set, and rolls back if a swap fails. Native DLLs read the selected config from their own mod folder; no runtime copy is created. Settings are never changed while Bellwright is running. Before launch, saved choices are reapplied when a Workshop update has restored the default package.

Bellwright conflict details are based on the asset metadata supplied by each
mod's `modinfo.json`. WH3 conflict details are based on read-only indexes of the
active pack files; the harmless root-level `whmm_update.txt` Workshop
republishing marker is ignored. These checks identify likely asset-level
conflicts, but they cannot prove every possible gameplay or Blueprint logic
conflict.

The update button checks the latest GitHub Release, verifies its SHA-256 digest,
and applies it inside the stable launcher folder. After the new process is
verified, downloaded archives, extracted files, updater scripts, logs, rollback
copies, and stale folders from older updater attempts are removed. A recoverable
failure restores and restarts the previous version instead of leaving partial
update files behind.

## Build From Source

Requirements:

- Node.js
- npm
- Windows

```powershell
npm install
npm start
npm run package:win
```

The packaged ZIP is written to `release/`.
