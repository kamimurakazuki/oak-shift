#!/bin/sh
# web/rules.js を gas/rules.js へ写す（確定の前にサーバーでも同じ判定をするため）。
# gas/rules.js は手で直さない。web/rules.js を直してからこれを実行する。
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cp "$ROOT/web/rules.js" "$ROOT/gas/rules.js"
echo "copied web/rules.js -> gas/rules.js"
