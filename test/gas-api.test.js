// node test/gas-api.test.js
'use strict';
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var vm = require('vm');
var loadGas = require('./_loader').loadGas;
var fakes = require('./_fakes');

var passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('ok   ' + name); } catch (e) { console.log('FAIL ' + name + '\n     ' + (e.stack || e.message).split('\n').slice(0, 4).join('\n     ')); process.exitCode = 1; } }

var F = fakes.make();
var ctx = loadGas(F.sandbox);
var KEY = 'test-key-123';

function call(body) {
  var out = ctx.doPost({ postData: { contents: JSON.stringify(body) } });
  return JSON.parse(out.getContent());
}
function authed(body) { return call(Object.assign({ k: KEY }, body)); }
function sheetRows(name) {
  var sh = F.active.getSheetByName(name);
  var last = sh.getLastRow();
  return last < 2 ? [] : sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues();
}
function copy(o) { return JSON.parse(JSON.stringify(o)); }

var staffA, staffB;
var P = '2026-12-2', STORE = 'ikebukuro';
// 見本の上限と契約（本物の値は設定タブにだけ置く）
var SETTINGS = { partWeekMin: 1500, partHalfMin: 3300, partMonthMin: 6600,
  monthly: { baseYen: 160000, baseHours: 160, fixedPremiumYen: 30000, maxMonthMin: 10200 } };
function setOverride(v) { F.active.getSheetByName('設定').getRange(5, 2).setValue(v); }

t('gas/rules.js は web/rules.js と同じ', function () {
  var a = fs.readFileSync(path.join(__dirname, '..', 'web', 'rules.js'));
  var b = fs.readFileSync(path.join(__dirname, '..', 'gas', 'rules.js'));
  assert.ok(a.equals(b));
  assert.strictEqual(typeof ctx.OakRules.check, 'function');
});

t('doGet は名前だけ返す', function () {
  var r = JSON.parse(ctx.doGet().getContent());
  assert.deepStrictEqual(r, { ok: true, name: 'oak-shift' });
});

t('鍵が未設定ならすべて auth（設定タブは見出しつきで作られる）', function () {
  var r = call({ k: 'anything', action: 'load', store: STORE, period: P });
  assert.strictEqual(r.ok, false); assert.strictEqual(r.code, 'auth');
  var sh = F.active.getSheetByName('設定');
  assert.ok(sh);
  assert.strictEqual(sh.getRange(2, 1).getValue(), '鍵');
  assert.strictEqual(F.props.APP_KEY, undefined);
});

t('間違った鍵は auth、正しい鍵は設定タブから移されてセルは（保存済み）になる', function () {
  var sh = F.active.getSheetByName('設定');
  sh.getRange(2, 2).setValue(KEY);
  var bad = call({ k: 'wrong-key-1234', action: 'load', store: STORE, period: P });
  assert.strictEqual(bad.code, 'auth');
  // 1 回目の呼び出しで移っている
  assert.strictEqual(F.props.APP_KEY, KEY);
  assert.strictEqual(sh.getRange(2, 2).getValue(), '（保存済み）');
  var noKey = call({ action: 'load', store: STORE, period: P });
  assert.strictEqual(noKey.code, 'auth');
  var shortKey = call({ k: 'test-key-12', action: 'load', store: STORE, period: P });
  assert.strictEqual(shortKey.code, 'auth');
});

t('壊れた本文は bad・スタックやIDは出ない', function () {
  var out = ctx.doPost({ postData: { contents: '{oops' } });
  var r = JSON.parse(out.getContent());
  assert.strictEqual(r.ok, false); assert.strictEqual(r.code, 'bad');
  var r2 = authed({ action: 'nothing' });
  assert.strictEqual(r2.code, 'bad');
  assert.ok(!/at |\.js/.test(JSON.stringify(r2)));
});

t('staffSave → load', function () {
  setOverride(JSON.stringify(SETTINGS));
  var r = authed({ action: 'staffSave', staff: [
    { store: 'ikebukuro', name: 'Aさん', sheetName: 'A', kind: 'part', allowOvertime: false, order: 1, active: true },
    { id: 'b1', store: 'ikebukuro', name: 'Bさん', kind: 'monthly', allowOvertime: true, order: 2, active: true },
    { id: 'c1', store: 'sannomiya', name: 'Cさん', kind: 'part', order: 3, active: false }
  ] });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.staff.length, 3);
  staffA = r.staff[0]; staffB = r.staff[1];
  assert.ok(staffA.id && staffA.id !== 'b1');
  var l = authed({ action: 'load', store: STORE, period: P });
  assert.strictEqual(l.ok, true);
  assert.deepStrictEqual(l.staff.map(function (p) { return p.name; }), ['Aさん', 'Bさん']); // 在籍のみ
  assert.deepStrictEqual(l.shifts, []);
  assert.deepStrictEqual(l.final, []);
  assert.deepStrictEqual(l.hopes, []);
  assert.deepStrictEqual(l.settings, SETTINGS);
  assert.strictEqual(l.periodInfo.rev, 0);
  assert.strictEqual(l.periodInfo.status, 'draft');
  assert.strictEqual(l.staff[1].kind, 'monthly');
  assert.strictEqual(l.staff[1].allowOvertime, true);
  assert.strictEqual(typeof l.staff[0].order, 'number');
});

function shift(staffId, date, start, end, brk) {
  return { staffId: staffId, date: date, start: start, end: end, brk: brk || null, brkManual: !!brk, note: '' };
}

t('save：同じ baseRev の 2 回目は conflict・日付は文字列のまま', function () {
  var s1 = [shift(staffA.id, '2026-12-17', 870, 1380, { start: 1140, len: 45 })];
  var r1 = authed({ action: 'save', store: STORE, period: P, baseRev: 0, shifts: s1, overrides: {} });
  assert.deepStrictEqual(copy(r1), { ok: true, rev: 1 });
  var r2 = authed({ action: 'save', store: STORE, period: P, baseRev: 0, shifts: s1, overrides: {} });
  assert.strictEqual(r2.ok, false); assert.strictEqual(r2.code, 'conflict');
  var rows = sheetRows('シフト');
  assert.strictEqual(rows.length, 1);
  assert.strictEqual(typeof rows[0][3], 'string');   // 日付が日付型に化けていない
  assert.strictEqual(rows[0][3], '2026-12-17');
  var per = sheetRows('期間');
  assert.strictEqual(typeof per[0][1], 'string');
  assert.strictEqual(per[0][1], '2026-12-2');
});

t('save は入力の確認をする（期間外の日付・重複は bad）', function () {
  var r = authed({ action: 'save', store: STORE, period: P, baseRev: 1, shifts: [shift(staffA.id, '2026-12-05', 870, 1380)], overrides: {} });
  assert.strictEqual(r.code, 'bad');
  var d = authed({ action: 'save', store: STORE, period: P, baseRev: 1, shifts: [shift(staffA.id, '2026-12-17', 870, 1380), shift(staffA.id, '2026-12-17', 900, 1380)], overrides: {} });
  assert.strictEqual(d.code, 'bad');
  assert.strictEqual(authed({ action: 'load', store: STORE, period: P }).periodInfo.rev, 1);
});

t('confirm：休憩なしの 10 時間は blocked（何も書かれない）', function () {
  var bad = [shift(staffA.id, '2026-12-17', 870, 1470)];
  var s = authed({ action: 'save', store: STORE, period: P, baseRev: 1, shifts: bad, overrides: {} });
  assert.strictEqual(s.rev, 2);
  var c = authed({ action: 'confirm', store: STORE, period: P, baseRev: 2 });
  assert.strictEqual(c.ok, false); assert.strictEqual(c.code, 'blocked');
  assert.ok(c.issues.some(function (x) { return x.rule === 'break'; }));
  assert.ok(c.issues.some(function (x) { return x.rule === 'day8'; }));
  assert.ok(c.issues.every(function (x) { return x.level === 'block' || x.level === 'reason'; }));
  assert.strictEqual(sheetRows('シフト').filter(function (r) { return r[0] === 'final'; }).length, 0);
  assert.strictEqual(authed({ action: 'load', store: STORE, period: P }).periodInfo.rev, 2);
});

t('confirm：古い baseRev は conflict', function () {
  var c = authed({ action: 'confirm', store: STORE, period: P, baseRev: 1 });
  assert.strictEqual(c.code, 'conflict');
});

t('直して confirm → ok・確定の行と履歴が書かれる', function () {
  var good = [shift(staffA.id, '2026-12-17', 870, 1380, { start: 1140, len: 45 })];
  var s = authed({ action: 'save', store: STORE, period: P, baseRev: 2, shifts: good, overrides: {} });
  assert.strictEqual(s.rev, 3);
  var c = authed({ action: 'confirm', store: STORE, period: P, baseRev: 3 });
  assert.strictEqual(c.ok, true, JSON.stringify(c));
  assert.strictEqual(c.rev, 4);
  assert.ok(/^\d{4}-\d{2}-\d{2}T/.test(c.confirmedAt));
  var rows = sheetRows('シフト');
  var fin = rows.filter(function (r) { return r[0] === 'final'; });
  assert.strictEqual(fin.length, 1);
  assert.strictEqual(fin[0][3], '2026-12-17');
  assert.strictEqual(rows.filter(function (r) { return r[0] === 'draft'; }).length, 1);
  var log = sheetRows('履歴');
  assert.strictEqual(log.length, 2);  // staffSave と確定
  assert.strictEqual(log[1][1], '確定');
  var l = authed({ action: 'load', store: STORE, period: P });
  assert.strictEqual(l.periodInfo.status, 'final');
  assert.strictEqual(l.final.length, 1);
  assert.strictEqual(l.final[0].brk.len, 45);
  assert.strictEqual(l.periodInfo.confirmedAt, c.confirmedAt);
});

t('確定のあとに作成中を直すと draft に戻り、確定は残る', function () {
  var s = authed({ action: 'save', store: STORE, period: P, baseRev: 4, shifts: [], overrides: {} });
  assert.strictEqual(s.rev, 5);
  var l = authed({ action: 'load', store: STORE, period: P });
  assert.strictEqual(l.periodInfo.status, 'draft');
  assert.strictEqual(l.final.length, 1);
  assert.strictEqual(l.shifts.length, 0);
});

t('load：前月の作成中が見え、prevMonthMin は確定がなければ作成中から', function () {
  var nov = [shift(staffA.id, '2026-11-20', 870, 1380, { start: 1140, len: 45 })];
  var s = authed({ action: 'save', store: STORE, period: '2026-11-2', baseRev: 0, shifts: nov, overrides: {} });
  assert.strictEqual(s.rev, 1);
  var l = authed({ action: 'load', store: STORE, period: P });
  assert.strictEqual(l.shifts.length, 1);
  assert.strictEqual(l.prevMonthMin[staffA.id], 465);
  assert.strictEqual(l.prevMonthMin[staffB.id], 0);
});

t('前月に確定があれば prevMonthMin は確定から（作成中を直しても変わらない）', function () {
  var c = authed({ action: 'confirm', store: STORE, period: '2026-11-2', baseRev: 1 });
  assert.strictEqual(c.ok, true, JSON.stringify(c));
  var s = authed({ action: 'save', store: STORE, period: '2026-11-2', baseRev: c.rev, shifts: [], overrides: {} });
  assert.strictEqual(s.ok, true);
  var l = authed({ action: 'load', store: STORE, period: P });
  assert.strictEqual(l.shifts.length, 0);
  assert.strictEqual(l.prevMonthMin[staffA.id], 465);
});

t('設定タブを手で作って 1 行目に「鍵」を書いても読める', function () {
  var F2 = fakes.make();
  var ctx2 = loadGas(F2.sandbox);
  var sh = F2.active.insertSheet('設定');
  sh.getRange(1, 1, 1, 2).setValues([['鍵', 'hand-key-456']]);
  var out = ctx2.doPost({ postData: { contents: JSON.stringify({ k: 'hand-key-456', action: 'load', store: 'ikebukuro', period: '2026-12-1' }) } });
  assert.strictEqual(JSON.parse(out.getContent()).ok, true);
  assert.strictEqual(sh.getRange(1, 2).getValue(), '（保存済み）');
});

t('設定の上書きは load にそのまま、confirm では規定値に重ねて使う', function () {
  var over = Object.assign({ dailyMaxMin: 300 }, SETTINGS);
  setOverride(JSON.stringify(over));
  var l = authed({ action: 'load', store: STORE, period: P });
  assert.deepStrictEqual(l.settings, over);
  var bp = authed({ action: 'load', store: STORE, period: P }).periodInfo.rev;
  var s = authed({ action: 'save', store: STORE, period: P, baseRev: bp, shifts: [shift(staffA.id, '2026-12-17', 870, 1380, { start: 1140, len: 45 })], overrides: {} });
  var c = authed({ action: 'confirm', store: STORE, period: P, baseRev: s.rev });
  assert.strictEqual(c.code, 'blocked');  // 1 日 5 時間までにした → 7h45 は超える
  assert.ok(c.issues.some(function (x) { return x.rule === 'day8'; }));
  setOverride(JSON.stringify(SETTINGS));
});

t('staffSave：送られなかった人（在籍を外した人）は消えない', function () {
  var l = authed({ action: 'load', store: STORE, period: P });
  var r = authed({ action: 'staffSave', staff: l.staff });   // 画面は在籍の人だけを持っている
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.staff.length, 3);
  assert.ok(r.staff.some(function (p) { return p.id === 'c1' && p.active === false; }));
});

t('週の上限：confirm は理由が要り、理由を書けば確定できる（上限は設定タブの値）', function () {
  var J = '2027-01-1', b = { start: 1260, len: 60 };
  var four = ['2027-01-04', '2027-01-05', '2027-01-06'].map(function (d) { return shift(staffA.id, d, 1230, 1740, b); }) // 通し 7.5h×3
    .concat([shift(staffA.id, '2027-01-07', 870, 1380, { start: 1140, len: 60 })]);                                   // 早番 7.5h → 30h
  var s = authed({ action: 'save', store: STORE, period: J, baseRev: 0, shifts: four, overrides: {} });
  var c = authed({ action: 'confirm', store: STORE, period: J, baseRev: s.rev });
  assert.strictEqual(c.code, 'blocked');
  var wk = c.issues.filter(function (x) { return x.rule === 'partWeek'; });
  assert.strictEqual(wk.length, 1);
  assert.ok(/週25時間まで/.test(wk[0].message), wk[0].message);
  var ov = {}; ov[wk[0].key] = '年末年始で人が足りないため';
  var s2 = authed({ action: 'save', store: STORE, period: J, baseRev: s.rev, shifts: four, overrides: ov });
  var ok = authed({ action: 'confirm', store: STORE, period: J, baseRev: s2.rev });
  assert.strictEqual(ok.ok, true, JSON.stringify(ok));
});

/* ---------- 作成中2（別の案） ---------- */
var D = '2027-02-1', DB = { start: 1140, len: 45 };
function layerRows(layer, period) { return sheetRows('シフト').filter(function (r) { return r[0] === layer && r[2] === period; }); }
function loadD() {   // shifts には前の月の作成中も入るので、この期間の分だけにして比べる
  var l = authed({ action: 'load', store: STORE, period: D });
  l.shifts = l.shifts.filter(function (x) { return x.date.slice(0, 7) === '2027-02'; });
  return l;
}

t('作成中2：コピーで作成中1と同じ内容・同じ理由になり、作成中1と確定は変わらない', function () {
  var s = authed({ action: 'save', store: STORE, period: D, baseRev: 0, overrides: { k1: '理由1' },
    shifts: [shift(staffA.id, '2027-02-02', 870, 1380, DB), shift(staffB.id, '2027-02-03', 870, 1380, DB)] });
  var c = authed({ action: 'confirm', store: STORE, period: D, baseRev: s.rev });
  assert.strictEqual(c.ok, true, JSON.stringify(c));
  var before = loadD();
  assert.deepStrictEqual(before.shifts2, []);
  assert.strictEqual(before.periodInfo.rev2, 0);
  var r = authed({ action: 'draft2Copy', store: STORE, period: D, baseRev2: 0 });
  assert.deepStrictEqual(copy(r), { ok: true, rev2: 1, count: 2 });
  var l = loadD();
  assert.deepStrictEqual(l.shifts, before.shifts);       // shifts には作成中2が混ざらない
  assert.deepStrictEqual(l.shifts2, before.shifts);
  assert.deepStrictEqual(l.final, before.final);
  assert.deepStrictEqual(l.periodInfo.overrides2, { k1: '理由1' });
  assert.strictEqual(l.periodInfo.status, 'final');      // 確定済みのまま
  assert.strictEqual(l.periodInfo.rev, before.periodInfo.rev);
  assert.strictEqual(l.periodInfo.confirmedAt, before.periodInfo.confirmedAt);
});

t('作成中2：保存しても作成中1・確定・状態は変わらない。古い番号は conflict', function () {
  var before = loadD();
  var two = [shift(staffA.id, '2027-02-05', 1140, 1410)];
  var r = authed({ action: 'draft2Save', store: STORE, period: D, baseRev2: 1, shifts: two, overrides: { k2: '理由2' } });
  assert.deepStrictEqual(copy(r), { ok: true, rev2: 2 });
  assert.strictEqual(authed({ action: 'draft2Save', store: STORE, period: D, baseRev2: 1, shifts: [], overrides: {} }).code, 'conflict');
  var l = loadD();
  assert.strictEqual(l.shifts2.length, 1); assert.strictEqual(l.shifts2[0].date, '2027-02-05');
  assert.deepStrictEqual(l.shifts, before.shifts); assert.deepStrictEqual(l.final, before.final);
  assert.strictEqual(l.periodInfo.status, 'final');
  assert.deepStrictEqual(l.periodInfo.overrides, { k1: '理由1' });
  assert.deepStrictEqual(l.periodInfo.overrides2, { k2: '理由2' });
  assert.strictEqual(authed({ action: 'draft2Save', store: STORE, period: D, shifts: [], overrides: {} }).code, 'bad'); // baseRev2 なし
});

t('作成中1の保存・確定・希望の読み込みをしても、作成中2は残る', function () {
  var l0 = loadD();
  var s = authed({ action: 'save', store: STORE, period: D, baseRev: l0.periodInfo.rev, shifts: l0.shifts, overrides: {} });
  var c = authed({ action: 'confirm', store: STORE, period: D, baseRev: s.rev });
  assert.strictEqual(c.ok, true, JSON.stringify(c));
  assert.strictEqual(layerRows('final', D).length, 2);    // 確定に作成中2は入らない
  var l = loadD();
  assert.deepStrictEqual(l.shifts2, l0.shifts2);
  assert.strictEqual(l.periodInfo.rev2, 2);
  assert.deepStrictEqual(l.periodInfo.overrides2, { k2: '理由2' });
});

t('作成中2は、ほかの期間の時間の計算と前月の時間に入らない', function () {
  var next = authed({ action: 'load', store: STORE, period: '2027-02-2' });
  assert.ok(!next.shifts.some(function (x) { return x.date === '2027-02-05'; }));
  assert.deepStrictEqual(next.shifts2, []);
  var mar = authed({ action: 'load', store: STORE, period: '2027-03-1' });
  assert.strictEqual(mar.prevMonthMin[staffA.id], 465);
});

t('入れ替え：作成中1と2の中身と理由が入れ替わり、確定は前のまま。もう一度で元に戻る', function () {
  var a = loadD();
  assert.strictEqual(authed({ action: 'draft2Swap', store: STORE, period: D, baseRev: a.periodInfo.rev - 1, baseRev2: a.periodInfo.rev2 }).code, 'conflict');
  assert.strictEqual(authed({ action: 'draft2Swap', store: STORE, period: D, baseRev: a.periodInfo.rev, baseRev2: a.periodInfo.rev2 - 1 }).code, 'conflict');
  var r = authed({ action: 'draft2Swap', store: STORE, period: D, baseRev: a.periodInfo.rev, baseRev2: a.periodInfo.rev2 });
  assert.strictEqual(r.ok, true, JSON.stringify(r));
  var b = loadD();
  assert.deepStrictEqual(b.shifts, a.shifts2); assert.deepStrictEqual(b.shifts2, a.shifts);
  assert.deepStrictEqual(b.periodInfo.overrides, a.periodInfo.overrides2);
  assert.deepStrictEqual(b.periodInfo.overrides2, a.periodInfo.overrides);
  assert.deepStrictEqual(b.final, a.final);
  assert.strictEqual(b.periodInfo.status, 'draft');
  authed({ action: 'draft2Swap', store: STORE, period: D, baseRev: r.rev, baseRev2: r.rev2 });
  var c = loadD();
  assert.deepStrictEqual(c.shifts, a.shifts); assert.deepStrictEqual(c.shifts2, a.shifts2);
});

t('空の作成中1はコピーできず、空の作成中2とは入れ替えられない', function () {
  var E = '2027-04-1';
  assert.strictEqual(authed({ action: 'draft2Copy', store: STORE, period: E, baseRev2: 0 }).code, 'bad');
  authed({ action: 'save', store: STORE, period: E, baseRev: 0, shifts: [shift(staffA.id, '2027-04-02', 870, 1380, DB)], overrides: {} });
  assert.strictEqual(authed({ action: 'draft2Swap', store: STORE, period: E, baseRev: 1, baseRev2: 0 }).code, 'bad');
  assert.strictEqual(authed({ action: 'load', store: STORE, period: E }).shifts.length, 1);
});

t('前からある「期間」タブ（7列）でも、中身を変えずに見出しを足して動く', function () {
  var F3 = fakes.make(), ctx3 = loadGas(F3.sandbox);
  F3.props.APP_KEY = KEY;
  var sh = F3.active.insertSheet('期間');
  sh.getRange(1, 1, 1, 7).setValues([['店舗', '期間', '状態', 'rev', '確定日時', '理由JSON', '希望タブ']]);
  sh.getRange(2, 1, 1, 7).setNumberFormat('@');
  sh.getRange(2, 1, 1, 7).setValues([[STORE, D, 'final', 5, '2027-01-25T00:00:00.000Z', '{"k":"v"}', 'タブ']]);
  function call3(b) { return JSON.parse(ctx3.doPost({ postData: { contents: JSON.stringify(Object.assign({ k: KEY, store: STORE, period: D }, b)) } }).getContent()); }
  var l = call3({ action: 'load' });
  assert.strictEqual(l.periodInfo.rev2, 0); assert.deepStrictEqual(l.periodInfo.overrides2, {});
  assert.strictEqual(call3({ action: 'draft2Save', baseRev2: 0, shifts: [shift('x1', '2027-02-02', 870, 1380, DB)], overrides: {} }).ok, true);
  assert.deepStrictEqual(copy(sh.getRange(1, 8, 1, 2).getValues()[0]), ['作成中2のrev', '作成中2の理由JSON']);
  var p = call3({ action: 'load' }).periodInfo;
  assert.strictEqual(p.rev, 5); assert.strictEqual(p.rev2, 1); assert.strictEqual(p.status, 'final');
  assert.strictEqual(p.hopeTab, 'タブ'); assert.deepStrictEqual(p.overrides, { k: 'v' });
});

t('設定が未入力なら確定できない（上限の確認がすり抜けない）', function () {
  setOverride('');
  var J = '2027-01-2';
  var s = authed({ action: 'save', store: STORE, period: J, baseRev: 0, shifts: [shift(staffA.id, '2027-01-20', 1140, 1410)], overrides: {} });
  var c = authed({ action: 'confirm', store: STORE, period: J, baseRev: s.rev });
  assert.strictEqual(c.code, 'blocked');
  assert.strictEqual(c.issues.filter(function (x) { return x.rule === 'settings'; }).length, 2); // アルバイトの上限・月給の契約
  setOverride(JSON.stringify(SETTINGS));
});

t('hopeTabs / importTab（外部のシフト表は偽物）', function () {
  var ext = new F.Book();
  F.external['EXT_IKE'] = ext;
  var tab = ext.insertSheet('12/16-12/31');
  ext.insertSheet('12/1-12/15');
  function blank() { var a = []; for (var i = 0; i < 14; i++) a.push(''); return a; }
  var r1 = blank(); r1[0] = new Date(2026, 11, 16); r1[6] = new Date(2026, 11, 16); r1[9] = new Date(2026, 11, 17);
  var ra = blank(); ra[0] = 'A'; ra[6] = 15; ra[8] = 23; ra[9] = '×';
  var rx = blank(); rx[0] = '知らない人'; rx[6] = 15; rx[8] = 22;
  tab.getRange(1, 1, 3, 14).setValues([r1, ra, rx]);
  // 設定タブに ID
  var st = F.active.getSheetByName('設定');
  st.getRange(3, 2).setValue('EXT_IKE');
  var h = authed({ action: 'hopeTabs', store: STORE });
  assert.deepStrictEqual(h.tabs, ['12/16-12/31', '12/1-12/15']);
  var bad = authed({ action: 'hopeTabs', store: 'sannomiya' });
  assert.strictEqual(bad.code, 'bad');
  var unk = authed({ action: 'importTab', store: STORE, period: P, tab: 'ない', as: 'hope' });
  assert.strictEqual(unk.code, 'bad');
  assert.ok(unk.error.indexOf('EXT_IKE') < 0);

  var ih = authed({ action: 'importTab', store: STORE, period: P, tab: '12/16-12/31', as: 'hope' });
  assert.strictEqual(ih.ok, true, JSON.stringify(ih));
  assert.deepStrictEqual(ih.unknownNames, ['知らない人']);
  assert.strictEqual(ih.hopes.length, 2);
  var h1 = ih.hopes.filter(function (x) { return x.date === '2026-12-16'; })[0];
  assert.deepStrictEqual(h1, { staffId: staffA.id, date: '2026-12-16', value: { start: 900, end: 1380 } });
  assert.strictEqual(ih.hopes.filter(function (x) { return x.date === '2026-12-17'; })[0].value, 'x');
  assert.strictEqual(authed({ action: 'load', store: STORE, period: P }).periodInfo.hopeTab, '12/16-12/31');

  var rev0 = authed({ action: 'load', store: STORE, period: P }).periodInfo.rev;
  var id = authed({ action: 'importTab', store: STORE, period: P, tab: '12/16-12/31', as: 'draft' });
  assert.strictEqual(id.added, 1);
  assert.strictEqual(id.rev, rev0 + 1);
  var l = authed({ action: 'load', store: STORE, period: P });
  var added = l.shifts.filter(function (s) { return s.date === '2026-12-16'; });
  assert.strictEqual(added.length, 1);
  assert.strictEqual(added[0].brk, null);
  assert.strictEqual(added[0].brkManual, false);
  var again = authed({ action: 'importTab', store: STORE, period: P, tab: '12/16-12/31', as: 'draft' });
  assert.strictEqual(again.added, 0);  // すでにある日は触らない

  // 作成中2へ：作成中1とは別に空いている日を見る。作成中1の rev は動かない
  var i2 = authed({ action: 'importTab', store: STORE, period: P, tab: '12/16-12/31', as: 'draft2' });
  assert.ok(i2.added >= 1); assert.strictEqual(i2.rev2, 1); assert.strictEqual(i2.rev, again.rev);
  var l2 = authed({ action: 'load', store: STORE, period: P });
  assert.strictEqual(l2.shifts2.length, i2.added);
  assert.strictEqual(authed({ action: 'importTab', store: STORE, period: P, tab: '12/16-12/31', as: 'draft2' }).added, 0);
  assert.strictEqual(authed({ action: 'importTab', store: STORE, period: P, tab: '12/16-12/31', as: 'draft3' }).code, 'bad');
});

t('希望の読み込みは、入っているシフト（作成中1・2・確定）を1件も変えない', function () {
  var a = sheetRows('シフト');
  assert.strictEqual(authed({ action: 'importTab', store: STORE, period: P, tab: '12/16-12/31', as: 'hope' }).ok, true);
  assert.deepStrictEqual(copy(sheetRows('シフト')), copy(a));
});

console.log('\n' + passed + ' 件 OK');
