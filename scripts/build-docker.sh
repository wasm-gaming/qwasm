#!/usr/bin/env bash
set -euo pipefail

# Runs scripts/build.sh inside the pinned emscripten/emsdk image. CI does not use this:
# it runs build.sh directly in a container job with the same image.
#
# EMSDK_IMAGE        another image
# DOCKER_EXTRA_ARGS  extra `docker run` arguments (a proxy, a local SDL2 port...)

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${EMSDK_IMAGE:-emscripten/emsdk:6.0.2}"

# shellcheck disable=SC2086
exec docker run --rm ${DOCKER_EXTRA_ARGS:-} \
  -v "$ROOT_DIR:/src" \
  -w /src \
  "$IMAGE" \
  bash scripts/build.sh "$@"
