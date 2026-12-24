# qwasm

Quake in the browser, as a [wasm-gaming](https://github.com/wasm-gaming) engine. In progress: the
engine, its SDK and its app work; the published demo and the release are next (see [ROADMAP/](ROADMAP/)).

It is [GMH-Code/Qwasm](https://github.com/GMH-Code/Qwasm) (WinQuake on SDL2) at a pinned revision,
plus the changes in `patches/` and the C files in `engine/`:

- true widescreen, and a picture that changes size while playing, up to 2040x1536;
- the status bar, the menus and the console scaled with the resolution;
- gamepads, in game and in the menus;
- what a page needs to draw touch controls: walking in analog and turning the view;
- saved games fixed for data with long texts (LibreQuake), and kept by the page;
- keys read by position in game, so that WASD works on any keyboard layout;
- room for larger levels: 33 of LibreQuake 0.09's 39 load. The others are for newer engines.

No game data is included: the player brings `pak0.pak`, and `pak1.pak` for the full game.

## Use

```js
import QwasmSDK from '@wasm-gaming/qwasm';

const play = await new QwasmSDK({ config: { aspect: '16:9' } })
  .assets({ pak0: () => readPak0(), pak1: () => readPak1() })  // bytes, or thunks
  .storage({ namespace: 'quake' })                             // OPFS qwasm/quake/
  .mount(document.querySelector('#stage'))
  .start({ skill: 1 });                                        // nothing: Quake's demos and menu
```

`start({ load: 's0' })` and `start({ map: 'e1m1', skill: 2 })` also work, and calling
`play.restart(…)` later changes level in place.

| | |
| --- | --- |
| Session | `pause(owner)`, `resume(owner)`, `status`, `levels`, `destroy()` |
| Saves | `save(slot)` (also while paused), `load(slot)`, `listSaves()`, `deleteSave(slot)`; before starting, `readSaves(namespace)` and `removeSave(namespace, slot)` |
| Controls | `setControls({ keys, buttons })`, with the ids of `QWASM_CONTROLS` |
| Touch | for controls of your own: `move(right, forward)`, `look(right, down)`, `press(control, down)`, and `useMouse(false)` |
| Mouse | captured by a click, or `capturePointer()`; Escape lets it go |
| Picture | `snapshot()`, a small JPEG; each save has its own, and its date |
| Events | the contract's, and `saves`, `settings`, `pointer`, `quit` |

Settings are in `QWASM_SPEC.config`, and all of them apply while playing: `aspect`,
`resolution`, `renderFilter`, `gamma`, `volume`, `sensitivity`, `invertLook`, `alwaysRun`. The ones
a player changes in Quake's own Options menu arrive with the `settings` event.

### The app

`@wasm-gaming/qwasm/app` is the whole game with its menus, for a launcher: start screen with the
saved games, pause menu, settings with remapping, fullscreen, touch controls, in English and Spanish. It implements
`EngineApp` of `@wasm-gaming/engine-specs`: `mount(target, host)`. Leaving the game, or hiding the
page, keeps the player's place in the slot `auto`. `src/demo/index.html` is the smallest host.

One engine per page: after `destroy()`, or `quit`, start the next one on a new page or iframe.

## Play it

```bash
make build
```

```bash
make preview
```

Then open <http://localhost:8040> and choose your PAK files: they stay in the browser.

## Build and test

```bash
make build
```

Needs Docker; writes `dist/qwasm/`. For the SDK alone, without Docker: `make build-sdk`.

```bash
scripts/fetch-librequake.sh
```

```bash
make test
```

The tests run the engine in Chromium (`playwright` must be resolvable) with LibreQuake, or with
your own data: `QUAKE_DATA=<directory with pak0.pak> make test`.

## Release

`Build` runs all of this on every push, and deploys the demo to GitHub Pages from `main`. `Release`,
started by hand on `main` with the kind of version bump, publishes to npm and makes a GitHub
release with `qwasm.tar.gz`, which is what the launcher downloads.

## Changing a patch

Clone upstream at the revision in `scripts/build.sh`, apply `patches/` with `git am`, amend or add
commits, and write them back with `git format-patch --zero-commit --no-signature -N`.

## License

GPL-2.0-or-later, as Quake: see [LICENSE](LICENSE), and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
for what else is in the binary.

## Working here

[AGENTS.md](AGENTS.md) has the conventions, [RECORD/](RECORD/) the decisions.
