#!/bin/bash
# Compares the web (JS) renderer output with the firmware (C++) renderer, pixel by pixel
set -e
cd "$(dirname "$0")"
ROOT=$(cd ../.. && pwd)
WORK=$(mktemp -d)
cp Arduino.h main.cpp "$ROOT"/firmware/nu40_face/render.h "$ROOT"/firmware/nu40_face/characters.h "$WORK"/
clang++ -std=c++17 -O2 -I"$WORK" -o "$WORK/parity" "$WORK/main.cpp"
"$WORK/parity" > "$WORK/cpp.txt"
node "$ROOT/tools/parity/js_dump.mjs" > "$WORK/js.txt"
if diff -q "$WORK/js.txt" "$WORK/cpp.txt" >/dev/null; then
  echo "✅ Web preview and firmware are pixel-identical ($(wc -l < "$WORK/cpp.txt" | tr -d ' ') frames compared)"
else
  echo "❌ Outputs differ. Did you change only one of render.js / render.h?"
  diff "$WORK/js.txt" "$WORK/cpp.txt" | head -5
  exit 1
fi
rm -rf "$WORK"
