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
      createMenu: function () { var m = { items: [], addItem: function (a, b) { m.items.push([a, b]); return m; }, addSeparator: function () { return m; }, addToUi: function () { F.menu = m; } }; return m; }
    };
  };
  F.sandbox.HtmlService = { createHtmlOutput: function (h) { var o = { html: h, setWidth: function () { return o; }, setHeight: function () { return o; } }; return o; } };
  var ctx = loadGas(F.sandbox);
  return { F: F, ctx: ctx, shown: shown, alerts: alerts, logs: logs };
}

t('メニューに「はじめの設定」「鍵つきのリンクを見る」「打刻用のリンクを見る（池袋／三宮）」', function () {
  var s = setup();
  s.ctx.onOpen();
  assert.deepStrictEqual(s.F.menu.items.map(function (x) { return x[1]; }), ['setupOakShift', 'showOakShiftLink', 'showPunchLinkIkebukuro', 'showPunchLinkSannomiya', 'showFixLink']);
});

t('打刻用のリンク：店ごとに別の鍵を作り、#s=店&p=鍵 の形で出す。シフト作成の鍵とは別。2回押しても変わらない', function () {
  var s = setup();
  s.ctx.setupOakShift();
  s.ctx.showPunchLinkIkebukuro();
  s.ctx.showPunchLinkSannomiya();
  var ik = s.F.props.PUNCH_KEY_ikebukuro, sn = s.F.props.PUNCH_KEY_sannomiya;
  assert.ok(/^[0-9a-f]{64}$/.test(ik) && /^[0-9a-f]{64}$/.test(sn));
  assert.ok(ik !== sn && ik !== s.F.props.APP_KEY);
  assert.ok(s.shown[1].html.indexOf('https://kamimurakazuki.github.io/oak-shift/web/punch.html#s=ikebukuro&amp;p=' + ik) >= 0);
  assert.ok(s.shown[2].html.indexOf('#s=sannomiya&amp;p=' + sn) >= 0);
  s.ctx.showPunchLinkIkebukuro();
  assert.strictEqual(s.F.props.PUNCH_KEY_ikebukuro, ik);
  assert.ok(s.logs.every(function (l) { return l.indexOf(ik) < 0; }), 'ログに鍵が無い');
  ['打刻', '日報の書き込み'].forEach(function (n) { assert.ok(s.F.active.getSheetByName(n), n + ' タブ'); });
  // 打刻の鍵ではシフトの読み込みができない
  var out = JSON.parse(s.ctx.doPost({ postData: { contents: JSON.stringify({ pk: ik, action: 'load', store: 'ikebukuro', period: '2027-01-1' }) } }).getContent());
  assert.strictEqual(out.ok, false);
});

t('打刻を直す人のリンク：設定タブの1人だけ。名前を変えると鍵が変わる。鍵はログに出ない', function () {
  var s = setup();
  s.ctx.setupOakShift();
  s.ctx.showFixLink();
  assert.ok(/打刻を直す人/.test(s.alerts[0])); assert.strictEqual(s.F.props.FIX_KEY, undefined);
  var sh = s.F.active.getSheetByName('設定'), f = s.ctx.findSettingRow_(sh, '打刻を直す人');
  sh.getRange(f.row, 2).setValue('見本一郎');
  s.ctx.showFixLink();
  var k1 = s.F.props.FIX_KEY;
  assert.ok(/^[0-9a-f]{64}$/.test(k1) && k1 !== s.F.props.APP_KEY);
  assert.ok(s.shown[s.shown.length - 1].html.indexOf('#k=' + s.F.props.APP_KEY + '&amp;f=' + k1) >= 0);
  s.ctx.showFixLink(); assert.strictEqual(s.F.props.FIX_KEY, k1);
  sh.getRange(f.row, 2).setValue('見本花子');
  s.ctx.showFixLink(); assert.ok(s.F.props.FIX_KEY !== k1); assert.strictEqual(s.F.props.FIX_KEY_FOR, '見本花子');
  assert.ok(s.logs.every(function (l) { return l.indexOf(k1) < 0 && l.indexOf(s.F.props.FIX_KEY) < 0; }));
});

t('設定タブの行を足すとき、今ある行の場所と値は変えない', function () {
  var s = setup();
  var sh = s.F.active.insertSheet('設定');
  sh.getRange(1, 1, 5, 2).setValues([['項目', '値'], ['鍵', '（保存済み）'], ['池袋のシフト表', 'AAA'], ['三宮のシフト表', 'BBB'], ['設定の上書き', '{"x":1}']]);
  s.ctx.ensureSettingRows_();
  var vals = sh.getRange(1, 1, 7, 2).getValues();
  assert.deepStrictEqual(vals.slice(0, 5), [['項目', '値'], ['鍵', '（保存済み）'], ['池袋のシフト表', 'AAA'], ['三宮のシフト表', 'BBB'], ['設定の上書き', '{"x":1}']]);
  assert.deepStrictEqual(vals.slice(5).map(function (r) { return r[0]; }), ['池袋の日報', '三宮の日報']);
  assert.strictEqual(s.ctx.ensureSettingRows_(), 0);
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
