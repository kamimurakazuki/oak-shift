#!/bin/sh
# web/rules.js を gas/rules.js へ、web/punch-rules.js を gas/punch-rules.js へ写す（確定の前にサーバーでも同じ判定をするため）。
# gas/rules.js と gas/punch-rules.js は手で直さない。web/ の方を直してからこれを実行する。
set -e
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cp "$ROOT/web/rules.js" "$ROOT/gas/rules.js"
cp "$ROOT/web/punch-rules.js" "$ROOT/gas/punch-rules.js"
echo "copied web/rules.js -> gas/rules.js, web/punch-rules.js -> gas/punch-rules.js"
