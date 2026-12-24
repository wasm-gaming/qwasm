#!/usr/bin/env bash
set -euo pipefail

# Builds Quake (GMH-Code/Qwasm, WinQuake on SDL2) to WebAssembly
#   -> dist/qwasm/qwasm.{js,wasm}
#
# Everything is pinned: the upstream revision here, the toolchain in
# scripts/build-docker.sh. Runs inside emscripten/emsdk; `make build-wasm` does that
# through Docker.
#
# patches/  our changes to upstream's files, one per topic, applied in order. One that
#           does not apply stops the build.
# engine/   our own C files, compiled in.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
WORK_DIR="$ROOT_DIR/.tmp/qwasm-build"
DIST_DIR="$ROOT_DIR/dist/qwasm"

QWASM_URL="https://github.com/GMH-Code/Qwasm.git"
QWASM_REV="${QWASM_REV:-f56b5e71e4be8effede29bae1785a5306dcc0249}"   # 2024-12-09

echo "Fetching Qwasm @ ${QWASM_REV}..."
rm -rf "$WORK_DIR"
mkdir -p "$WORK_DIR" "$DIST_DIR"
git init -q "$WORK_DIR"
git -C "$WORK_DIR" remote add origin "$QWASM_URL"
git -C "$WORK_DIR" fetch -q --depth=1 origin "$QWASM_REV"
git -C "$WORK_DIR" checkout -q FETCH_HEAD

echo "Patching..."
git -C "$WORK_DIR" apply --whitespace=nowarn "$ROOT_DIR"/patches/*.patch
cp "$ROOT_DIR"/engine/*.c "$WORK_DIR/WinQuake/"

echo "Building..."
cd "$WORK_DIR/WinQuake"
emmake make -j"$(nproc)" -f Makefile.emscripten

cp qwasm.js qwasm.wasm "$DIST_DIR/"
ls -la "$DIST_DIR"/qwasm.js "$DIST_DIR"/qwasm.wasm
