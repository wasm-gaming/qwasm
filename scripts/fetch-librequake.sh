#!/usr/bin/env bash
set -euo pipefail

# Downloads LibreQuake, the free game data the tests run on -> .tmp/librequake/
# Nothing of it is published.

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEST="$ROOT_DIR/.tmp/librequake"
URL="https://github.com/lavenderdotpet/LibreQuake/releases/download/v0.09-beta/full.zip"
SHA256="623e463b35811216244f9ba15e0c45abc1765288650b5e3d36a899b35e4bcf3d"

[ -f "$DEST/pak0.pak" ] && [ -f "$DEST/pak1.pak" ] && exit 0

mkdir -p "$DEST"
curl -fsSL "$URL" -o "$DEST/full.zip"
echo "$SHA256  $DEST/full.zip" | sha256sum -c --quiet -
unzip -qjo "$DEST/full.zip" 'full/id1/pak0.pak' 'full/id1/pak1.pak' -d "$DEST"
rm "$DEST/full.zip"
