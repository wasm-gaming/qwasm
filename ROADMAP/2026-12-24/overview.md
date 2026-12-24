# qwasm — Quake as a wasm-gaming engine

Status: **proposal, awaiting the owner's approval.** No engine code is written yet.

## Goal

Quake (1996) in the browser as one more engine of the family: a self-contained ESM package on the
wasm-gaming contract 1.0, with its own app (start screen, pause menu, settings), playable from
play.germade. The player brings `pak0.pak` (shareware) and, for the full game, `pak1.pak`.

Upstream: [GMH-Code/Qwasm](https://github.com/GMH-Code/Qwasm), pinned at
`f56b5e71e4be8effede29bae1785a5306dcc0249` (2024-12-09), WinQuake on SDL2.

## Scope

| In | Out, for now |
| --- | --- |
| Quake: shareware, registered, LibreQuake | Quake II (Qwasm2, another engine: its own repo) |
| Software renderer, true widescreen (Hor+), picture fitted to the window | WebGL renderer (needs GL4ES, a second build) |
| Keyboard + mouse, gamepad | Touch: engine-specs has no first-person layout |
| Quake's own 12 save slots, kept in OPFS | Multiplayer (upstream has no WebSocket support) |
| Sound effects | Music: upstream builds `cd_null.c`; tracks are a follow-up |
| | Mission packs and mods: a follow-up (`-hipnotic`, `-rogue`, `-game`) |

## Milestones

1. **Engine build**. `scripts/build.sh` with pinned upstream and `emscripten/emsdk:6.0.2`, no
   embedded data, ES module factory. Every source patch asserts that it applied:
   - `-sGROWABLE_ARRAYBUFFERS=0` (without it the engine does not start in Chromium);
   - saving fixed (see Risks);
   - IndexedDB persistence removed: the SDK owns it;
   - widescreen: square pixels, horizontal field of view widened from 90° by the aspect ratio;
     upstream stretches the 4:3 picture instead;
   - resolution change without restarting, for window resize and fullscreen (upstream fixes it
     at start), and the 1280x1024 limit raised for ultrawide;
   - the HUD scaled up at high resolutions (it is a fixed 320 pixels wide);
   - a C bridge: run a console command, set a cvar, gamepad axes and buttons, pause;
   - a larger default heap than upstream's 16 MB (128 MB ran LibreQuake).
2. **SDK**. `QwasmSDK` / `QwasmPlay` on `EngineSDKBase` / `EnginePlayBase`:
   - assets `pak0` (required) and `pak1` (optional);
   - saves and `config.cfg` mirrored to OPFS `qwasm/<namespace>/`;
   - config: aspect (window / 16:9 / 4:3), resolution, smoothing, gamma, mouse sensitivity, invert look, always run, volume;
   - contract tests.
3. **App**. `qwasm/app/app.js`: start screen with the existing saves, pause menu, settings with
   remapping, fullscreen, en / es. Escape needs care: the browser uses it to release the mouse,
   so losing the pointer lock in game opens the pause menu.
4. **Demo, CI and release**. Demo page where the player drops a PAK, GitHub Pages, npm. Licence
   GPL-2.0-or-later with third-party notices, as blastem-wasm does with its own.
5. **Launcher**. A Quake card in play.germade, with its own record there.

```mermaid
gantt
    title qwasm - order of work
    dateFormat YYYY-MM-DD
    section Engine
    Build and patches     :a1, 2026-12-28, 1d
    section Package
    SDK and tests         :b1, after a1, 1d
    App                   :b2, after b1, 1d
    section Delivery
    Demo, CI, release     :c1, after b2, 1d
    Card in play.germade  :c2, after c1, 1d
```

The chart shows order and dependencies. One day per bar is the chart's unit, one review by the
owner per milestone; it is not an effort estimate. Dates move with the approval.

## Risks

- **Saving crashes the tab with LibreQuake 0.09-beta.** Reproduced on every attempt. A build with
  memory checks stops in `PR_UglyValueString`, called from `ED_WriteGlobals`: an unchecked
  `sprintf` into a 256-byte buffer. Whether the string is too long or its pointer is bad is not
  known yet. With the original PAKs, saving and loading work, so it is not a blocker; it is
  still fixed in milestone 1.
- **Test data.** The owner's original PAKs are used locally and never committed, so automated
  tests can only rely on LibreQuake, which targets modern engines and its start-up scripts use commands WinQuake lacks.
- **Performance** has not been measured on a real device.
- **Data licence.** The shareware PAK may not be redistributed on its own, according to upstream's
  README: neither the package nor the demo carries it.

## Needed from the owner

- Approval of this plan and its scope.
- The repository made public before milestone 4: the launcher and the Pages demo download from
  its releases, and the GPL asks for the source to be offered.
- npm trusted publishing for `@wasm-gaming/qwasm`, at milestone 4.
