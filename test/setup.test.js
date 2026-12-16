// node test/setup.test.js
// スプレッドシートのメニュー「はじめの設定」：タブを作り、鍵を作ってプロパティに入れ、鍵つきのリンクを持ち主の画面にだけ出す
'use strict';
var assert = require('assert');
var loadGas = require('./_loader').loadGas;
var fakes = require('./_fakes');

var passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('ok   ' + name); } catch (e) { console.log('FAIL ' + name + '\n     ' + (e.stack || e.message).split('\n').slice(0, 4).join('\n     ')); process.exitCode = 1; } }

function setup() {
  var F = fakes.make(), shown = [], alerts = [], logs = [];
  F.sandbox.console = { log: function (s) { logs.push(String(s)); }, error: function (s) { logs.push(String(s)); } };
  F.sandbox.SpreadsheetApp.getUi = function () {
    return {
      alert: function (m) { alerts.push(m); },
      showModalDialog: function (h, title) { shown.push({ html: h.html, title: title }); },
      createMenu: function () { var m = { items: [], addItem: function (a, b) { m.items.push([a, b]); return m; }, addToUi: function () { F.menu = m; } }; return m; }
    };
  };
  F.sandbox.HtmlService = { createHtmlOutput: function (h) { var o = { html: h, setWidth: function () { return o; }, setHeight: function () { return o; } }; return o; } };
  var ctx = loadGas(F.sandbox);
  return { F: F, ctx: ctx, shown: shown, alerts: alerts, logs: logs };
}

t('メニューに「はじめの設定」と「鍵つきのリンクを見る」', function () {
  var s = setup();
  s.ctx.onOpen();
  assert.deepStrictEqual(s.F.menu.items.map(function (x) { return x[1]; }), ['setupOakShift', 'showOakShiftLink']);
});

t('はじめの設定：タブを全部作り、鍵をプロパティに入れ、#k= のリンクを画面に出す（返り値・ログに鍵は出さない）', function () {
  var s = setup();
  var r = s.ctx.setupOakShift();
  assert.strictEqual(r, undefined);
  ['設定', 'スタッフ', 'シフト', '期間', '希望', '履歴'].forEach(function (n) { assert.ok(s.F.active.getSheetByName(n), n + ' タブ'); });
  var key = s.F.props.APP_KEY;
  assert.ok(/^[0-9a-f]{64}$/.test(key), '鍵は64桁の乱数');
  assert.strictEqual(s.shown.length, 1);
  assert.ok(s.shown[0].html.indexOf('https://kamimurakazuki.github.io/oak-shift/#k=' + key) >= 0);
  assert.ok(s.shown[0].html.indexOf('?k=') < 0, '鍵は ? で渡さない');
  assert.ok(s.logs.every(function (l) { return l.indexOf(key) < 0; }), 'ログに鍵が無い');
  // 設定タブの「鍵」の欄には鍵そのものを置かない
  var vals = s.F.active.getSheetByName('設定').getRange(1, 1, 6, 2).getValues();
  assert.ok(vals.every(function (row) { return String(row[1]).indexOf(key) < 0; }));
  // 作った鍵で Web アプリに入れる
  var out = JSON.parse(s.ctx.doPost({ postData: { contents: JSON.stringify({ k: key, action: 'load', store: 'ikebukuro', period: '2027-01-1' }) } }).getContent());
  assert.strictEqual(out.ok, true, JSON.stringify(out));
});

t('2回押しても鍵は変わらない', function () {
  var s = setup();
  s.ctx.setupOakShift();
  var k1 = s.F.props.APP_KEY;
  s.ctx.setupOakShift();
  assert.strictEqual(s.F.props.APP_KEY, k1);
  assert.strictEqual(s.shown.length, 2);
});

t('設定タブに手で書いた鍵があれば、それを使う', function () {
  var s = setup();
  s.ctx.ensureSheet_('設定');
  var sh = s.F.active.getSheetByName('設定');
  var f = s.ctx.findSettingRow_(sh, '鍵');
  sh.getRange(f.row, 2).setValue('my-own-key-abc');
  s.ctx.setupOakShift();
  assert.strictEqual(s.F.props.APP_KEY, 'my-own-key-abc');
  assert.strictEqual(sh.getRange(f.row, 2).getValue(), '（保存済み）');
});

t('鍵が無いときにリンクを見ようとしたら案内だけ', function () {
  var s = setup();
  s.ctx.showOakShiftLink();
  assert.strictEqual(s.shown.length, 0);
  assert.ok(/はじめの設定/.test(s.alerts[0]));
});

console.log(passed + ' passed');
