# @wasm-gaming/qwasm: build and test
#
#   make build-wasm  Quake -> WebAssembly, in the pinned emsdk image (Docker)
#   make test        Tests on the built engine, in Chromium with LibreQuake
#
# All build logic lives here (package.json has no scripts).

.PHONY: build-wasm build-wasm-ci test clean help

build-wasm: ## Quake -> WebAssembly via the pinned emsdk image (Docker) -> dist/qwasm/
	bash scripts/build-docker.sh

build-wasm-ci: ## Same build, run directly (CI runs inside the emsdk container)
	bash scripts/build.sh

test: ## The engine in Chromium (needs playwright, and LibreQuake or QUAKE_DATA=<dir with pak0.pak>)
	node --test tests/*.test.mjs

clean: ## Remove build outputs
	@if [ -d dist ]; then find dist -mindepth 1 -delete; fi

help: ## List targets
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | awk 'BEGIN {FS = ":.*?## "}; {printf "  %-14s %s\n", $$1, $$2}'

.DEFAULT_GOAL := help
