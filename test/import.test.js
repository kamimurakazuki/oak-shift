// node test/import.test.js
'use strict';
var assert = require('assert');
var loadGas = require('./_loader').loadGas;
var ctx = loadGas();
var parse = ctx.parseShiftTab;
var passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('ok   ' + name); } catch (e) { console.log('FAIL ' + name + '\n     ' + e.message); process.exitCode = 1; } }

// 名前は仮名（本物のスタッフ名は入れない）
// firstCol: 最初の日の列（0 始まり。F=5, G=6）／headerKind: 'date' | 'number'
function build(firstCol, headerKind) {
  var W = firstCol + 3 * 3 + 2;
  function blank() { var a = []; for (var i = 0; i < W; i++) a.push(''); return a; }
  var vals = [], disp = [];
  function add(v, d) { vals.push(v); disp.push(d || v.map(function (x) { return x === null || x === undefined ? '' : String(x); })); }
  var r1 = blank(), d1 = blank();
  r1[0] = new Date(2026, 11, 16); d1[0] = '2026/12/16';
  for (var i = 0; i < 3; i++) {
    var c = firstCol + i * 3;
    if (headerKind === 'date') { r1[c] = new Date(2026, 11, 16 + i); d1[c] = '12/' + (16 + i); }
    else { r1[c] = 16 + i; d1[c] = String(16 + i); }
  }
  add(r1, d1);
  // Aさん：通常・14.4・29・×・メモ・#REF!
  var a = blank(), ad = blank();
  a[0] = 'Aさん'; ad[0] = 'Aさん'; a[2] = '勤務'; ad[2] = '勤務';
  a[firstCol] = 14.4; a[firstCol + 1] = '-'; a[firstCol + 2] = 29;
  ad[firstCol] = '14.4'; ad[firstCol + 1] = '-'; ad[firstCol + 2] = '29';
  a[firstCol + 3] = '×'; ad[firstCol + 3] = '×';
  a[firstCol + 6] = '学校'; ad[firstCol + 6] = '学校';
  a[firstCol + 7] = '#REF!'; ad[firstCol + 7] = '#REF!';
  add(a, ad);
  // Aさんの合計勤務時間・金額の行（名前なし）
  var h = blank(), hd = blank(); h[2] = '合計勤務時間'; hd[2] = '合計勤務時間'; h[firstCol] = 7.5; hd[firstCol] = '7.5';
  add(h, hd);
  var m = blank(), md = blank(); m[2] = '金額'; md[2] = '金額'; m[firstCol] = 9750; md[firstCol] = '¥9,750';
  add(m, md);
  // 名前が A 列にあっても C 列が合計勤務時間／金額なら無視
  var z = blank(); z[0] = 'Zさん'; z[2] = '合計勤務時間'; z[firstCol] = 5; z[firstCol + 2] = 9; add(z);
  var y = blank(); y[0] = 'Yさん'; y[2] = '金額'; y[firstCol] = 5000; add(y);
  // Bさん：23:30-29:00、2 日目は 14.5-23、3 日目は金額っぽい表示が混じる
  var b = blank(), bd = blank();
  b[0] = 'Bさん'; bd[0] = 'Bさん';
  b[firstCol] = 23.5; b[firstCol + 2] = 29; bd[firstCol] = '23.5'; bd[firstCol + 2] = '29';
  b[firstCol + 3] = 14.5; b[firstCol + 5] = 23; bd[firstCol + 3] = '14.5'; bd[firstCol + 5] = '23';
  b[firstCol + 6] = 12000; b[firstCol + 8] = 12000; bd[firstCol + 6] = '¥12,000'; bd[firstCol + 8] = '¥12,000';
  add(b, bd);
  var e = blank(); e[0] = ''; add(e);
  var total = blank(); total[0] = '人件費合計'; total[firstCol] = 123456; add(total);
  return { values: vals, display: disp };
}

var cases = [
  ['G 列開始・Date の見出し', 6, 'date'],
  ['F 列開始・数字の見出し', 5, 'number'],
  ['G 列開始・数字の見出し', 6, 'number'],
  ['F 列開始・Date の見出し', 5, 'date']
];
cases.forEach(function (c) {
  t('読み取り：' + c[0], function () {
    var g = build(c[1], c[2]);
    var r = parse(g.values, g.display);
    assert.deepStrictEqual(Array.from(r.days), ['2026-12-16', '2026-12-17', '2026-12-18']);
    assert.deepStrictEqual(Object.keys(r.people).sort(), ['Aさん', 'Bさん']);
    var A = r.people['Aさん'];
    assert.deepStrictEqual(JSON.parse(JSON.stringify(A['2026-12-16'])), { start: 864, end: 1740 }); // 14.4 → 864、29 → 1740
    assert.strictEqual(A['2026-12-17'], 'x');
    assert.deepStrictEqual(JSON.parse(JSON.stringify(A['2026-12-18'])), { note: '学校' });
    var B = r.people['Bさん'];
    assert.deepStrictEqual(JSON.parse(JSON.stringify(B['2026-12-16'])), { start: 1410, end: 1740 });
    assert.deepStrictEqual(JSON.parse(JSON.stringify(B['2026-12-17'])), { start: 870, end: 1380 });
    assert.strictEqual(B['2026-12-18'], undefined);  // 金額は無視
  });
});

t('#REF! と金額は無視、合計勤務時間・金額の行と人件費合計は人として数えない', function () {
  var g = build(6, 'date');
  var r = parse(g.values, g.display);
  assert.strictEqual(r.people['Zさん'], undefined);
  assert.strictEqual(r.people['Yさん'], undefined);
  assert.strictEqual(r.people['人件費合計'], undefined);
  assert.strictEqual(Object.keys(r.people['Aさん']).length, 3);
});

t('B1 に日付、D1 に数字が紛れていても A1 と同じ日の列から数える', function () {
  var g = build(6, 'date');
  g.values[0][1] = new Date(2027, 0, 5); g.display[0][1] = '1/5';
  g.values[0][3] = 7; g.display[0][3] = '7';
  var r = parse(g.values, g.display);
  assert.deepStrictEqual(Array.from(r.days), ['2026-12-16', '2026-12-17', '2026-12-18']);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.people['Aさん']['2026-12-16'])), { start: 864, end: 1740 });
});

t('A1 が読めないタブは空で返す', function () {
  var r = parse([['', '']], [['', '']]);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r)), { days: [], people: {} });
});

console.log('\n' + passed + ' 件 OK');
