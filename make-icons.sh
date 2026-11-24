#!/bin/bash
# make-icons.sh <icon-1024.png> <outdir>: hicolor icon set from the macOS icon.
# The mac artwork sits on Apple's grid (~10% transparent margin); trim it so the
# icon has the same visual weight as other Linux app icons.
set -euo pipefail
src=$1; out=$2
tmp=$(mktemp --suffix=.png); trap 'rm -f "$tmp"' EXIT
magick "$src" -trim +repage -resize 940x940 -background none -gravity center -extent 1024x1024 "$tmp"
for s in 16 22 24 32 48 64 128 256 512 1024; do
    mkdir -p "$out/${s}x${s}/apps"
    magick "$tmp" -filter Lanczos -resize ${s}x${s} -strip "$out/${s}x${s}/apps/qwen-desktop.png"
done
