#!/bin/bash
# 웹(JS) 렌더 결과와 펌웨어(C++) 렌더 결과를 한 픽셀씩 비교한다
set -e
cd "$(dirname "$0")"
ROOT=$(cd ../.. && pwd)
WORK=$(mktemp -d)
cp Arduino.h main.cpp "$ROOT"/firmware/nu40_face/render.h "$ROOT"/firmware/nu40_face/characters.h "$WORK"/
clang++ -std=c++17 -O2 -I"$WORK" -o "$WORK/parity" "$WORK/main.cpp"
"$WORK/parity" > "$WORK/cpp.txt"
node "$ROOT/tools/parity/js_dump.mjs" > "$WORK/js.txt"
if diff -q "$WORK/js.txt" "$WORK/cpp.txt" >/dev/null; then
  echo "✅ 웹 미리보기와 펌웨어가 픽셀 단위로 완전히 동일합니다 ($(wc -l < "$WORK/cpp.txt" | tr -d ' ')장 비교)"
else
  echo "❌ 두 결과가 다릅니다. render.js 와 render.h 중 한쪽만 고친 게 아닌지 확인하세요."
  diff "$WORK/js.txt" "$WORK/cpp.txt" | head -5
  exit 1
fi
rm -rf "$WORK"
