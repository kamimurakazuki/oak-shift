// LocalApi の確認：load → save（衝突あり）→ confirm（blocked と成功）
'use strict';
var assert = require('assert');
var R = require('../web/rules.js');
var A = require('../web/api.js');

function fakeStorage() {
  var m = {};
  return { getItem: function (k) { return k in m ? m[k] : null; }, setItem: function (k, v) { m[k] = String(v); }, removeItem: function (k) { delete m[k]; } };
}
var passed = 0;
function t(name, fn) {
  return fn().then(function () { passed++; console.log('ok  ' + name); }, function (e) { console.log('NG  ' + name + '\n' + (e.stack || e)); process.exitCode = 1; });
}
function fails(p, code) {
  return p.then(function () { throw new Error('失敗するはずが成功した'); }, function (e) { assert.strictEqual(e.code, code, 'code=' + e.code + ' ' + e.message); return e; });
}

// 2026-12-15 12:00 JST
var NOW = Date.UTC(2026, 11, 15, 3, 0, 0);
var api = new A.LocalApi({ storage: fakeStorage(), rules: R, now: NOW });
var store = 'ikebukuro', period = '2026-12-2';
var loaded;

(async function () {
  await t('defaultPeriod（15日は当月後半、16日は翌月前半）', async function () {
    assert.strictEqual(A.defaultPeriod(NOW), '2026-12-2');
    assert.strictEqual(A.defaultPeriod(Date.UTC(2026, 11, 16, 3)), '2027-01-1');
    assert.strictEqual(A.defaultPeriod(Date.UTC(2026, 11, 15, 16)), '2027-01-1'); // 日本時間では16日 1時
  });
  await t('mergeSettings は monthly / open を深く重ね、{} でも使える', async function () {
    var s = A.mergeSettings(R.DEFAULT_SETTINGS, {});
    assert.deepStrictEqual(s, R.DEFAULT_SETTINGS);
    var base = A.mergeSettings(R.DEFAULT_SETTINGS, { monthly: { baseYen: 160000, fixedPremiumYen: 30000 } });
    assert.strictEqual(base.monthly.baseYen, 160000);
    var s2 = A.mergeSettings(base, { monthly: { fixedPremiumYen: 1 }, open: { ikebukuro: { weekday: [1, 2] } } });
    assert.strictEqual(s2.monthly.fixedPremiumYen, 1);
    assert.strictEqual(s2.monthly.baseYen, 160000);
    assert.deepStrictEqual(s2.open.ikebukuro.weekend, [810, 1740]);
    assert.ok(s2.open.sannomiya);
    assert.strictEqual(R.DEFAULT_SETTINGS.monthly, null, '既定値を壊さない');
    assert.strictEqual(base.monthly.fixedPremiumYen, 30000, '重ねる元を壊さない');
  });
  await t('load', async function () {
    loaded = await api.load({ store: store, period: period });
    assert.strictEqual(loaded.staff.length, 8);
    assert.ok(loaded.staff.some(function (p) { return p.kind === 'monthly' && p.allowOvertime; }));
    assert.ok(loaded.shifts.length > 0);
    assert.strictEqual(loaded.periodInfo.rev, 0);
    assert.ok(loaded.settings.monthly && loaded.settings.partWeekMin > 0, '見本の上限と契約が返る');
    assert.ok(loaded.hopes.length > 0);
    assert.ok(Array.isArray(loaded.final) && loaded.final.length === 0);
  });
  await t('save（rev が進む）と、古い baseRev は conflict', async function () {
    var ids = {}; loaded.staff.forEach(function (p) { if (p.store === store) ids[p.id] = 1; });
    var dates = R.periodDates(period);
    var mine = loaded.shifts.filter(function (s) { return ids[s.staffId] && dates.indexOf(s.date) >= 0; });
    var r1 = await api.save({ store: store, period: period, baseRev: 0, shifts: mine, overrides: {} });
    assert.strictEqual(r1.rev, 1);
    await fails(api.save({ store: store, period: period, baseRev: 0, shifts: mine, overrides: {} }), 'conflict');
    var again = await api.load({ store: store, period: period });
    assert.strictEqual(again.periodInfo.rev, 1);
    assert.strictEqual(again.shifts.length, loaded.shifts.length);
  });
  await t('confirm：9時間実働のアルバイトは blocked、直すと成功', async function () {
    var p = loaded.staff.filter(function (x) { return x.store === store && x.kind === 'part'; })[0];
    var dates = R.periodDates(period);
    var d = dates[10]; // 週の中ほど
    var ids = {}; loaded.staff.forEach(function (x) { if (x.store === store) ids[x.id] = 1; });
    // その店の期間内を、毎日2人が出る安全な形に作り直す（週の上限以内・休み有り）
    var staff = loaded.staff.filter(function (x) { return x.store === store; });
    var shifts = [];
    dates.forEach(function (day, i) {
      // 2人が交代で、早番と通しを入れる（全時間を覆う）
      var a = staff[i % 4], b = staff[(i + 2) % 4];
      var types = R.DEFAULT_SETTINGS.types;
      var te = R.typeTimes(types[0], store, day), tt = R.typeTimes(types[3], store, day);
      shifts.push({ staffId: a.id, date: day, start: te.start, end: te.end, brk: null, brkManual: false, note: '' });
      shifts.push({ staffId: b.id, date: day, start: tt.start, end: tt.end, brk: null, brkManual: false, note: '' });
    });
    dates.forEach(function (day) { R.placeBreaks(shifts.filter(function (s) { return s.date === day; }), R.DEFAULT_SETTINGS, store); });
    // 確定前に壊す：1人の1日を 9 時間実働にする
    var victim = shifts[1]; // 通しを 12:00-29:30 に
    victim.start = 12 * 60; victim.end = 29 * 60 + 30; victim.brk = { start: 1140, len: 60 }; victim.brkManual = true;
    var info = await api.load({ store: store, period: period });
    var s1 = await api.save({ store: store, period: period, baseRev: info.periodInfo.rev, shifts: shifts, overrides: {} });
    var e = await fails(api.confirm({ store: store, period: period, baseRev: s1.rev }), 'blocked');
    assert.ok(e.issues && e.issues.some(function (x) { return x.rule === 'day8' && x.level === 'block'; }), 'day8 が出るはず');
    // 直す：始まりを遅らせて実働8時間以内に
    victim.start = 1230; victim.end = 1740; victim.brk = null; victim.brkManual = false;
    dates.forEach(function (day) { R.placeBreaks(shifts.filter(function (s) { return s.date === day; }), R.DEFAULT_SETTINGS, store); });
    var s2 = await api.save({ store: store, period: period, baseRev: s1.rev, shifts: shifts, overrides: {} });
    var ST = A.mergeSettings(R.DEFAULT_SETTINGS, loaded.settings); // 画面と同じく、読み込んだ上限と契約で数える
    var chk = R.check({ store: store, period: period, staff: staff, shifts: shifts, overrides: {}, settings: ST });
    if (!chk.canConfirm) {
      // 残りの理由系は理由を書いて通す（reason は理由があれば確定できる）
      var ov = {}; chk.issues.forEach(function (x) { if (x.level === 'reason') ov[x.key] = 'テスト'; });
      var blockers = chk.issues.filter(function (x) { return x.level === 'block'; });
      assert.strictEqual(blockers.length, 0, 'block が残っている: ' + blockers.map(function (x) { return x.message; }).join(' / '));
      s2 = await api.save({ store: store, period: period, baseRev: s2.rev, shifts: shifts, overrides: ov });
    }
    await fails(api.confirm({ store: store, period: period, baseRev: s2.rev - 1 }), 'conflict');
    var ok = await api.confirm({ store: store, period: period, baseRev: s2.rev });
    assert.ok(ok.confirmedAt && ok.rev === s2.rev + 1);
    var after = await api.load({ store: store, period: period });
    assert.strictEqual(after.periodInfo.status, 'final');
    assert.strictEqual(after.final.length, shifts.length);
  });
  await t('hopeTabs / importTab / staffSave', async function () {
    var tabs = (await api.hopeTabs({ store: store })).tabs;
    assert.strictEqual(tabs.length, 2);
    var h = await api.importTab({ store: store, period: '2027-01-1', tab: tabs[0], as: 'hope' });
    assert.ok(h.hopes.length > 0 && Array.isArray(h.unknownNames));
    var d = await api.importTab({ store: store, period: '2027-01-1', tab: tabs[0], as: 'draft' });
    assert.ok(d.added > 0 && d.rev === 1);
    var st = await api.staffSave({ staff: [{ store: store, name: 'Iさん', sheetName: 'Iさん', kind: 'part', allowOvertime: false, order: 9, active: true }] });
    assert.strictEqual(st.staff.length, 9);
    assert.ok(st.staff.every(function (x) { return x.id; }));
  });
  await t('作成中2：コピー・保存・入れ替え（作成中1と確定はそのまま）', async function () {
    var q = { store: store, period: period }, ids = {};
    var a = await api.load(q);
    a.staff.forEach(function (p) { if (p.store === store) ids[p.id] = 1; });
    var dates = R.periodDates(period);
    var own = function (l) { return l.shifts.filter(function (s) { return ids[s.staffId] && dates.indexOf(s.date) >= 0; }); };
    var sig = function (list) { return list.map(function (s) { return s.staffId + s.date + s.start + '-' + s.end; }).sort(); };
    assert.deepStrictEqual(a.shifts2, []);
    await fails(api.draft2Swap(Object.assign({ baseRev: a.periodInfo.rev, baseRev2: 0 }, q)), 'bad');
    var c = await api.draft2Copy(Object.assign({ baseRev2: 0 }, q));
    assert.strictEqual(c.rev2, 1); assert.strictEqual(c.count, own(a).length);
    var b = await api.load(q);
    assert.deepStrictEqual(sig(b.shifts2), sig(own(a)));
    assert.strictEqual(b.periodInfo.status, 'final'); assert.strictEqual(b.periodInfo.rev, a.periodInfo.rev);
    await fails(api.draft2Save(Object.assign({ baseRev2: 0, shifts: [], overrides: {} }, q)), 'conflict');
    await api.draft2Save(Object.assign({ baseRev2: 1, shifts: b.shifts2.slice(0, 3), overrides: { k: 'v' } }, q));
    var d = await api.load(q);
    assert.strictEqual(d.shifts2.length, 3); assert.deepStrictEqual(sig(own(d)), sig(own(a)));
    await api.draft2Swap(Object.assign({ baseRev: d.periodInfo.rev, baseRev2: 2 }, q));
    var e = await api.load(q);
    assert.strictEqual(own(e).length, 3); assert.deepStrictEqual(sig(e.shifts2), sig(own(a)));
    assert.deepStrictEqual(e.periodInfo.overrides, { k: 'v' });
    assert.strictEqual(e.final.length, a.final.length);
  });
  await t('RemoteApi：送り方・conflict・通信失敗', async function () {
    var calls = [], mode = 'ok';
    global.fetch = function (url, init) {
      calls.push({ url: url, init: init });
      if (mode === 'down') return Promise.reject(new TypeError('failed'));
      var body = mode === 'conflict' ? { ok: false, code: 'conflict', error: '先に保存されました' }
        : mode === 'garbage' ? null : { ok: true, rev: 3 };
      return Promise.resolve({ text: function () { return Promise.resolve(body === null ? '<html>' : JSON.stringify(body)); } });
    };
    var r = new A.RemoteApi('https://example.test/exec', 'KEY');
    var res = await r.save({ store: 'ikebukuro', period: '2026-12-2', baseRev: 2, shifts: [], overrides: {} });
    assert.strictEqual(res.rev, 3);
    assert.strictEqual(calls[0].url, 'https://example.test/exec');
    assert.strictEqual(calls[0].init.method, 'POST');
    assert.strictEqual(calls[0].init.headers['Content-Type'], 'text/plain;charset=utf-8');
    var sent = JSON.parse(calls[0].init.body);
    assert.strictEqual(sent.k, 'KEY'); assert.strictEqual(sent.action, 'save'); assert.strictEqual(sent.baseRev, 2);
    mode = 'conflict';
    var e = await fails(r.load({ store: 'ikebukuro', period: '2026-12-2' }), 'conflict');
    assert.strictEqual(e.message, '先に保存されました');
    mode = 'down'; await fails(r.hopeTabs({ store: 'ikebukuro' }), 'network');
    mode = 'garbage'; await fails(r.staffSave({ staff: [] }), 'bad');
    delete global.fetch;
  });
  console.log(passed + ' 件OK' + (process.exitCode ? '（失敗あり）' : ''));
})();
