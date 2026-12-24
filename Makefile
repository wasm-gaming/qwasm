# @wasm-gaming/qwasm: build and test
#
#   make build       The package: SDK + WASM -> dist/qwasm/
#   make build-sdk   TypeScript only (fast, no Docker) -> dist/qwasm/
#   make build-wasm  Quake -> WebAssembly, in the pinned emsdk image (Docker)
#   make test        Type-check, then the tests on the build, in Chromium with LibreQuake
#
# All build logic lives here (package.json has no scripts).

BIN := node_modules/.bin
SPECS := node_modules/@wasm-gaming/engine-specs

.PHONY: build build-sdk build-wasm build-wasm-ci typecheck test clean help

node_modules: package.json
	npm install
	@touch node_modules

build: build-wasm build-sdk ## The package: WASM + SDK -> dist/qwasm/

build-sdk: node_modules ## The SDK: TypeScript -> dist/qwasm/ (no WASM)
	$(BIN)/tsc -p tsconfig.json
	# The contract's runtime travels beside the SDK, imported relatively: the package
	# loads from any static server, with no bundler and no import map.
	cp $(SPECS)/dist/engine-specs.js dist/qwasm/engine-specs.js
	node scripts/localize-specs.mjs dist/qwasm
	cp LICENSE dist/qwasm/

build-wasm: ## Quake -> WebAssembly via the pinned emsdk image (Docker) -> dist/qwasm/
	bash scripts/build-docker.sh

build-wasm-ci: ## Same build, run directly (CI runs inside the emsdk container)
	bash scripts/build.sh

typecheck: node_modules ## Type-check the SDK
	$(BIN)/tsc -p tsconfig.json --noEmit

test: build-sdk ## The SDK and the engine in Chromium (needs playwright, and LibreQuake or QUAKE_DATA=<dir with pak0.pak>)
	node --test tests/*.test.mjs

clean: ## Remove build outputs
	@if [ -d dist ]; then find dist -mindepth 1 -delete; fi

help: ## List targets
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-14s %s\n", $$1, $$2}'

.DEFAULT_GOAL := help
