#!/usr/bin/env python3
# 打刻の見本を、1枚の HTML にまとめる（スマホやタブレットで触って確かめるため。サーバーには送らない）
# 使い方：python3 tools/build-punch-demo.py 出力先のフォルダ
import os, re, sys
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'web')
rd = lambda f: open(os.path.join(root, f), encoding='utf-8').read()
h = rd('punch.html')
body = h[h.index('<body>') + 6:h.index('<script src="config.js')]
page = '''<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>打刻の見本</title>
<meta name="claude:search" content="お店の端末で名前を選んで、出勤・休憩・退勤を押す画面の見本。最初の画面に今日の人の名前のボタンと今日のシフト表が並ぶ。早い出勤、遅刻、早上がり、延長、締めの動きを試せる。押した内容はどこにも送られない。打刻・タイムカードの画面。">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
:root { color-scheme: light; }
%s
</style>
</head>
<body>%s
<script>window.OAK_PUNCH_DEMO = true; window.OakApi = {};</script>
%s
</body>
</html>
''' % (rd('punch.css'), body, '\n'.join('<script>\n%s\n</script>' % rd(f) for f in ['punch-rules.js', 'punch-demo.js', 'punch.js']))
assert '</script' not in re.sub(r'</script>', '', page)
out = os.path.join(sys.argv[1], 'index.html')
open(out, 'w', encoding='utf-8').write(page)
print(out, len(page))
