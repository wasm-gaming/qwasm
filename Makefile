# @wasm-gaming/qwasm: build and test
#
#   make build       The package and the demo -> dist/
#   make preview     Play it at http://localhost:8040, with your own PAK files
#   make build-sdk   TypeScript only (fast, no Docker) -> dist/qwasm/
#   make build-wasm  Quake -> WebAssembly, in the pinned emsdk image (Docker)
#   make test        Type-check, then the tests on the build, in Chromium with LibreQuake
#
# All build logic lives here (package.json has no scripts).

BIN := node_modules/.bin
PORT ?= 8040
SPECS := node_modules/@wasm-gaming/engine-specs

.PHONY: build demo preview build-sdk build-wasm build-wasm-ci typecheck test clean help

node_modules: package.json
	npm install
	@touch node_modules

build: build-wasm build-sdk demo ## The package and the demo: WASM + SDK + app -> dist/

build-sdk: node_modules ## The SDK: TypeScript -> dist/qwasm/ (no WASM)
	$(BIN)/tsc -p tsconfig.json
	# The contract's runtime travels beside the SDK, imported relatively: the package
	# loads from any static server, with no bundler and no import map.
	cp $(SPECS)/dist/engine-specs.js dist/qwasm/engine-specs.js
	node scripts/localize-specs.mjs dist/qwasm
	cp LICENSE THIRD_PARTY_NOTICES.md dist/qwasm/
	# The app: plain JS and CSS, which imports the SDK next to it
	mkdir -p dist/qwasm/app
	cp src/app/app.js src/app/touch.js src/app/app.css dist/qwasm/app/

demo: ## A page to play it with your own PAK files -> dist/index.html
	cp src/demo/index.html dist/index.html

preview: build-sdk demo ## Serve dist/ at http://localhost:$(PORT)
	python3 -m http.server $(PORT) --bind 127.0.0.1 --directory dist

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
