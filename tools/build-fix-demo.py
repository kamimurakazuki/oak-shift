#!/usr/bin/env python3
# 「打刻・実績」の見本を、1枚の HTML にまとめる（サーバーには送らない・名前も時刻も作り物）
# 使い方：python3 tools/build-fix-demo.py 出力先のフォルダ [直す人の呼び名]
import json, os, re, sys
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'web')
rd = lambda f: open(os.path.join(root, f), encoding='utf-8').read()
h = rd('index.html')
body = h[h.index('<body>') + 6:h.index('<script src="config.js')]
page = '''<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>打刻・実績の見本</title>
<meta name="claude:search" content="お店の端末で押した出勤・休憩・退勤の一覧を見て、直す人が理由つきで直す画面の見本。1日ごとに、予定・打刻・日報に入る時刻・印・メモ・直しの記録が並ぶ。過去の日の直し方と、直す人以外は見るだけになることを試せる。直した内容はどこにも送られない。打刻・勤怠の修正画面。">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
:root { color-scheme: light; }
%s
#fixDemoFoot { position: fixed; left: 0; right: 0; bottom: 0; z-index: 45; display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 6px 8px; padding: 8px 12px; background: #f1f4f8; border-top: 1px solid #c9d1da; font-size: 12.5px; color: #3e4c59; }
#fixDemoFoot button { font: inherit; padding: 6px 12px; border: 1px solid #9aa5b1; border-radius: 8px; background: #fff; color: #1f2933; }
#fixDemoFoot button.on { background: #1f2933; border-color: #1f2933; color: #fff; }
.modal { padding-bottom: 96px; }
.layout .panel, #btnConfirm, #btnHope, #btnStaff, #btnCopy, #btnImage, #btnRules { display: none; }
</style>
</head>
<body>%s
<script>window.OAK_FIX_DEMO_FIXER = %s;</script>
%s
</body>
</html>
''' % (rd('style.css'), body, json.dumps(sys.argv[2] if len(sys.argv) > 2 else '見本 直す人', ensure_ascii=False),
       '\n'.join('<script>\n%s\n</script>' % rd(f) for f in ['rules.js', 'punch-rules.js', 'api.js', 'fix-demo.js', 'app.js']))
assert '</script' not in re.sub(r'</script>', '', page)
out = os.path.join(sys.argv[1], 'index.html')
open(out, 'w', encoding='utf-8').write(page)
print(out, len(page))
