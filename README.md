# qwasm

Quake in the browser, as a [wasm-gaming](https://github.com/wasm-gaming) engine. In progress: the
engine builds and runs; the SDK, the app and the package are next (see [ROADMAP/](ROADMAP/)).

It is [GMH-Code/Qwasm](https://github.com/GMH-Code/Qwasm) (WinQuake on SDL2) at a pinned revision,
plus the changes in `patches/` and the C files in `engine/`:

- true widescreen, and a picture that changes size while playing, up to 2040x1536;
- the status bar, the menus and the console scaled with the resolution;
- gamepads, in game and in the menus;
- saved games fixed for data with long texts (LibreQuake), and kept by the page.

No game data is included: the player brings `pak0.pak`, and `pak1.pak` for the full game.

## Build and test

```bash
make build-wasm
```

Needs Docker; writes `dist/qwasm/qwasm.{js,wasm}`.

```bash
scripts/fetch-librequake.sh
```

```bash
make test
```

The tests run the engine in Chromium (`playwright` must be resolvable) with LibreQuake, or with
your own data: `QUAKE_DATA=<directory with pak0.pak> make test`.

## Changing a patch

Clone upstream at the revision in `scripts/build.sh`, apply `patches/` with `git am`, amend or add
commits, and write them back with `git format-patch --zero-commit --no-signature -N`.

## License

GPL-2.0-or-later, as Quake: see [LICENSE](LICENSE).

## Working here

[AGENTS.md](AGENTS.md) has the conventions, [RECORD/](RECORD/) the decisions.
