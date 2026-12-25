// node test/rules.test.js
'use strict';
var assert = require('assert');
var R = require('../web/rules.js');
var H = R.hoursToMin;
var passed = 0;
// 見本の上限と契約（本物の値はスプレッドシートの設定タブにあり、ここには書かない）
var ST = Object.assign({}, R.DEFAULT_SETTINGS, { partWeekMin: 25 * 60, partHalfMin: 55 * 60, partMonthMin: 110 * 60,
  monthly: { baseYen: 160000, baseHours: 160, fixedPremiumYen: 30000, maxMonthMin: 170 * 60 } });
function t(name, fn) { try { fn(); passed++; console.log('ok   ' + name); } catch (e) { console.log('FAIL ' + name + '\n     ' + e.message); process.exitCode = 1; } }
function sh(staffId, date, a, b, brkStartH) {
  var s = { staffId: staffId, date: date, start: H(a), end: H(b), brk: null, brkManual: false };
  var req = R.requiredBreakMin(s.end - s.start);
  if (brkStartH !== undefined && req) { s.brk = { start: H(brkStartH), len: req }; s.brkManual = true; }
  return s;
}

t('時刻の読み取り', function () {
  assert.strictEqual(R.parseTime('14:30'), 870);
  assert.strictEqual(R.parseTime('14.5'), 870);
  assert.strictEqual(R.parseTime('１４：３０'), 870);
  assert.strictEqual(R.parseTime('2930'), 1770);
  assert.deepStrictEqual(R.parseRange('14:30-23:00'), { start: 870, end: 1380 });
  assert.deepStrictEqual(R.parseRange('23:30〜5:00'), { start: 1410, end: 1740 });
  assert.deepStrictEqual(R.parseRange('20-29'), { start: 1200, end: 1740 });
  assert.strictEqual(R.parseRange('abc'), null);
});

t('必要な休憩', function () {
  assert.strictEqual(R.requiredBreakMin(360), 0);      // 6時間ちょうどは不要
  assert.strictEqual(R.requiredBreakMin(361), 45);
  assert.strictEqual(R.requiredBreakMin(510), 45);     // 8時間30分 → 45分で実働7時間45分
  assert.strictEqual(R.requiredBreakMin(525), 45);     // 8時間45分 → 実働8時間ちょうど
  assert.strictEqual(R.requiredBreakMin(526), 60);
  assert.strictEqual(R.requiredBreakMin(600), 60);
});

t('休憩は19〜23時の、ほかの人がいる時間に自動で入る', function () {
  var a = sh('a', '2027-01-05', 14.5, 23);   // 早番 8.5h → 60分
  var b = sh('b', '2027-01-05', 19, 23.5);   // 中番 4.5h → なし
  var c = sh('c', '2027-01-05', 20, 29);     // 通し 9h → 60分
  R.placeBreaks([a, b, c], null, 'ikebukuro');
  assert.strictEqual(a.brk.len, 60);
  assert.ok(a.brk.start >= H(19) && a.brk.start + 60 <= H(23), '早番の休憩が19〜23時: ' + R.fmtTime(a.brk.start));
  assert.strictEqual(b.brk, null);
  assert.ok(c.brk.start >= H(20.5) && c.brk.start + 60 <= H(23), '通しの休憩が19〜23時: ' + R.fmtTime(c.brk.start));
  assert.ok(a.brk.start + 60 <= c.brk.start || c.brk.start + 60 <= a.brk.start, '2人の休憩が重ならない');
  assert.strictEqual(R.netMin(a), 450);
  assert.strictEqual(R.netMin(c), 480);
});

t('手で動かした休憩はそのまま、足りなければ置き直す', function () {
  var a = sh('a', '2027-01-05', 14.5, 23, 17);
  R.placeBreaks([a], null, 'ikebukuro');
  assert.strictEqual(a.brk.start, H(17));
  var b = sh('b', '2027-01-05', 14.5, 23); b.brk = { start: H(17), len: 30 }; b.brkManual = true;
  R.placeBreaks([b], null, 'ikebukuro');
  assert.strictEqual(b.brk.len, 60);
});

t('深夜の時間から休憩を引く', function () {
  var a = sh('a', '2027-01-05', 20, 29, 22);
  assert.strictEqual(R.nightMin(a), 6 * 60);
  var b = sh('b', '2027-01-05', 20, 29, 20.5);
  assert.strictEqual(R.nightMin(b), 7 * 60);
});

t('型の見分け（池袋の土日の早番）', function () {
  assert.strictEqual(R.classify(sh('a', '2027-01-09', 13.5, 22.5), 'ikebukuro', '2027-01-09').key, 'early'); // 土
  assert.strictEqual(R.classify(sh('a', '2027-01-09', 13.5, 22.5), 'sannomiya', '2027-01-09'), null);
  assert.strictEqual(R.classify(sh('a', '2027-01-05', 23.5, 29), 'sannomiya', '2027-01-05').key, 'late');
});

t('通しは 20:30〜29:00（締めが延びても8時間に収まるように）', function () {
  assert.strictEqual(R.classify(sh('a', '2027-01-05', 20.5, 29), 'ikebukuro', '2027-01-05').key, 'through');
  assert.strictEqual(R.classify(sh('a', '2027-01-05', 20, 29), 'ikebukuro', '2027-01-05'), null, '20:00 始まりは型ではない');
  var c = sh('c', '2027-01-05', 20.5, 29);
  R.placeBreaks([c, sh('e', '2027-01-05', 14.5, 23)], null, 'ikebukuro');
  assert.strictEqual(R.netMin(c), 450);
  assert.ok(c.brk.start >= H(21) && c.brk.start + 60 <= H(23), '通しの休憩が始まって30分より後・23時まで: ' + R.fmtTime(c.brk.start));
});

t('遅番は週4回まで（5回目で確定できない）', function () {
  var P = [{ id: 'p', name: 'バイトさん', store: 'sannomiya', kind: 'part' }];
  var four = ['01-04', '01-05', '01-06', '01-07'].map(function (d) { return sh('p', '2027-' + d, 23.5, 29); });
  var r = R.check({ store: 'sannomiya', period: '2027-01-1', staff: P, shifts: four, settings: ST });
  assert.ok(!r.issues.some(function (x) { return x.rule === 'type-late'; }));
  r = R.check({ store: 'sannomiya', period: '2027-01-1', staff: P, shifts: four.concat([sh('p', '2027-01-08', 23.5, 29)]), settings: ST });
  var x = r.issues.filter(function (i) { return i.rule === 'type-late'; });
  assert.strictEqual(x.length, 1);
  assert.strictEqual(x[0].level, 'block');
});

var STAFF = [
  { id: 'm', name: '月給さん', store: 'ikebukuro', kind: 'monthly', allowOvertime: true },
  { id: 'p', name: 'バイトさん', store: 'ikebukuro', kind: 'part' }
];

t('締めまでいる日は予定の実働7時間30分まで（アルバイトは確定できない・月給の人は印だけ）', function () {
  var p8 = sh('p', '2027-01-05', 20, 29, 21);        // 実働8時間・29:00まで
  var r = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: [p8], settings: ST });
  var x = r.issues.filter(function (i) { return i.rule === 'close'; });
  assert.strictEqual(x.length, 1);
  assert.strictEqual(x[0].level, 'block');
  assert.ok(/7時間30分まで/.test(x[0].message), x[0].message);
  var ok = sh('p', '2027-01-05', 20.5, 29); ok.brk = { start: H(21.5), len: 60 }; ok.brkManual = true; // 通しの型（休憩60分で7時間30分）
  r = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: [ok], settings: ST });
  assert.ok(!r.issues.some(function (i) { return i.rule === 'close'; }));
  var early8 = sh('p', '2027-01-09', 13.5, 22.5, 18); // 池袋の土日の早番 8時間は締めではないので対象外
  r = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: [early8], settings: ST });
  assert.ok(!r.issues.some(function (i) { return i.rule === 'close'; }));
  var m8 = sh('m', '2027-01-05', 20, 29, 21);
  r = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: [m8], settings: ST });
  assert.strictEqual(r.issues.filter(function (i) { return i.rule === 'close'; })[0].level, 'warn');
});

t('週の上限の余白：締めが30分ずつ延びると上限を超える週は印を出す', function () {
  // 見本の上限は週25時間。遅番 23:30〜29:00（5.5h）×4 = 22h、延びると +2h = 24h → 印なし
  var four = ['01-04', '01-05', '01-06', '01-07'].map(function (d) { return sh('p', '2027-' + d, 23.5, 29); });
  var r = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: four, settings: ST });
  assert.ok(!r.issues.some(function (i) { return i.rule === 'closeMargin'; }));
  // 中番 4.5h を足すと 26.5h → 上限超えは partWeek（理由が要る）。余白の印は出さない（二重に出さない）
  var plusMid = four.concat([sh('p', '2027-01-08', 19, 23.5)]);
  r = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: plusMid, settings: ST });
  assert.ok(r.issues.some(function (i) { return i.rule === 'partWeek'; }));
  assert.ok(!r.issues.some(function (i) { return i.rule === 'closeMargin'; }));
  // 遅番×4 ＋ 早番の短い勤務 2h ＝ 24h（上限内）。延びると 26h → 印（warn）
  var plusShort = four.concat([sh('p', '2027-01-08', 14.5, 16.5)]);
  r = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: plusShort, settings: ST });
  var m = r.issues.filter(function (i) { return i.rule === 'closeMargin'; });
  assert.strictEqual(m.length, 1);
  assert.strictEqual(m[0].level, 'warn');
  assert.ok(/26時間/.test(m[0].message), m[0].message);
});

t('月給の人の割増（見本の契約：時給1,000円・固定30,000円）', function () {
  // 日〜金の6日、20:00-29:00（休憩21:00-22:00）＝実働48時間・深夜42時間
  var s = ['01-03', '01-04', '01-05', '01-06', '01-07', '01-08'].map(function (d) { return sh('m', '2027-' + d, 20, 29, 21); });
  var pr = R.monthlyPremium(s, ST);
  assert.strictEqual(pr.netMin, 48 * 60);
  assert.strictEqual(pr.nightMin, 42 * 60);
  assert.strictEqual(pr.overWeekMin, 8 * 60);           // 週40時間を超えた8時間
  assert.strictEqual(pr.premiumYen, 8 * 1250 + 42 * 250); // 残業25%込み＋深夜25%
  var r = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: s, settings: ST });
  assert.ok(r.issues.some(function (x) { return x.rule === 'week40' && x.level === 'warn'; }), '月給の人の週40時間超えは印だけ');
  assert.ok(!r.issues.some(function (x) { return x.rule === 'premium'; }), '20,500円は固定30,000円に収まる');
});

t('月給の人：7日続けて働いても休みの決まりでは止めない（4週4休）。割増が固定を超えたら確定できない', function () {
  var s = ['01-03', '01-04', '01-05', '01-06', '01-07', '01-08', '01-09'].map(function (d) { return sh('m', '2027-' + d, 19, 29, 20); });
  var r = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: s, settings: ST });
  var rules = r.issues.filter(function (x) { return x.level === 'block'; }).map(function (x) { return x.rule; });
  assert.ok(rules.indexOf('dayoff') < 0, '休みの無い週があってもよい');
  assert.ok(rules.indexOf('premium') >= 0);
  assert.strictEqual(R.monthlyPremium(s, ST).holidayMin, 0, '4週間で4日休めるので法定休日の労働は無い');
});

t('4週4休：2027/1/1 から28日ごとに数える', function () {
  assert.strictEqual(R.restBlockStart('2027-01-01', ST), '2027-01-01');
  assert.strictEqual(R.restBlockStart('2027-01-28', ST), '2027-01-01');
  assert.strictEqual(R.restBlockStart('2027-01-29', ST), '2027-01-29');
  assert.strictEqual(R.restBlockStart('2026-12-31', ST), '2026-12-04', '前の日付もさかのぼって数える');
});

t('4週4休：4週間に24日までは確定できる、25日働くと確定できない（最後の勤務日を示す）', function () {
  function days(n) { var out = []; for (var i = 0; i < n; i++) out.push(sh('p', R.addDays('2027-01-01', i), 14.5, 17.5)); return out; }
  var ok = R.check({ store: 'ikebukuro', period: '2027-01-2', staff: STAFF, shifts: days(24), settings: ST });
  assert.ok(!ok.issues.some(function (x) { return x.rule === 'dayoff'; }), '24日なら休みが4日ある');
  var ng = R.check({ store: 'ikebukuro', period: '2027-01-2', staff: STAFF, shifts: days(25), settings: ST });
  var d = ng.issues.filter(function (x) { return x.rule === 'dayoff'; });
  assert.strictEqual(d.length, 1);
  assert.strictEqual(d[0].level, 'block');
  assert.ok(d[0].message.indexOf('4週間の休みが 3日') >= 0, d[0].message);
  assert.deepStrictEqual(d[0].dates, ['2027-01-25']);
  var first = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: days(25), settings: ST });
  assert.ok(first.issues.some(function (x) { return x.rule === 'dayoff'; }), '前半の期間を見ても、後半とつながる4週間で止める');
});

t('4週4休：月をまたぐ4週間は、足りない日の労働を法定休日（35%）にして、その日のある月で数える', function () {
  // 1/29〜2/22 の25日、14:30-23:00。1/29 から始まる4週間で休みが3日
  var all = []; for (var i = 0; i < 25; i++) all.push(sh('m', R.addDays('2027-01-29', i), 14.5, 23, 19));
  var hol = R.holidayWorkDates(all, ST);
  assert.deepStrictEqual(Object.keys(hol), ['2027-02-22']);
  var jan = all.filter(function (s) { return s.date < '2027-02-01'; }), feb = all.filter(function (s) { return s.date >= '2027-02-01'; });
  assert.strictEqual(R.monthlyPremium(feb, ST, null, all).holidayMin, R.netMin(all[24]), '2/22 の実働だけ');
  assert.strictEqual(R.monthlyPremium(jan, ST, null, all).holidayMin, 0);
  assert.strictEqual(R.monthlyPremium(feb, ST).holidayMin, 0, '2月だけでは22日なので休みが足りている');
});

t('アルバイト：8時間ちょうどは可、超えたら確定できない', function () {
  // 締めまでいない日（23:30 まで）で見る。締めまでいる日は 7時間30分まで（別のテスト）
  var ok = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: [sh('p', '2027-01-05', 14.5, 23.5, 19.5)], settings: ST });
  assert.strictEqual(ok.issues.filter(function (x) { return x.level !== 'warn'; }).length, 0);
  var ng = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: [sh('p', '2027-01-05', 14.5, 24, 19.5)], settings: ST });
  assert.ok(ng.issues.some(function (x) { return x.rule === 'day8' && x.level === 'block'; }));
});

t('アルバイト：週の上限を超えたら理由が要る。理由を書けば確定できる', function () {
  var s = ['01-04', '01-05', '01-06', '01-07'].map(function (d) { return sh('p', '2027-' + d, 20, 29, 21); }); // 8h×4=32h
  var r = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: s, settings: ST });
  var w = r.issues.filter(function (x) { return x.rule === 'partWeek'; });
  assert.strictEqual(w.length, 1);
  assert.strictEqual(r.canConfirm, false);
  var ov = {}; ov[w[0].key] = '年末の欠員の穴埋め';
  var r2 = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: s, overrides: ov, settings: ST });
  assert.strictEqual(r2.issues.filter(function (x) { return x.rule === 'partWeek'; })[0].overridden, true);
});

t('アルバイト：前の月をまたぐ週も数える', function () {
  // 2026/12/27(日)〜2027/1/2(土)：12月に3日・1月に1日で32時間
  var s = [sh('p', '2026-12-29', 20, 29, 21), sh('p', '2026-12-30', 20, 29, 21), sh('p', '2026-12-31', 20, 29, 21), sh('p', '2027-01-02', 20, 29, 21)];
  var r = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: s, settings: ST });
  assert.ok(r.issues.some(function (x) { return x.rule === 'partWeek'; }));
});

t('アルバイト：先月月の上限を超えた人は、今月も超えると確定できない', function () {
  var s = [];
  for (var d = 1; d <= 31; d += 2) if (d <= 29) s.push(sh('p', '2027-01-' + (d < 10 ? '0' + d : d), 20, 29, 21)); // 15日×8h=120h
  s.push(sh('p', '2027-01-31', 20, 24)); // +4h → 124時間（見本の上限110時間を超える）
  var r1 = R.check({ store: 'ikebukuro', period: '2027-01-2', staff: STAFF, shifts: s, prevMonthMin: { p: 100 * 60 }, settings: ST });
  assert.strictEqual(r1.issues.filter(function (x) { return x.rule === 'partMonth'; })[0].level, 'reason');
  var r2 = R.check({ store: 'ikebukuro', period: '2027-01-2', staff: STAFF, shifts: s, prevMonthMin: { p: 125 * 60 }, settings: ST });
  assert.strictEqual(r2.issues.filter(function (x) { return x.rule === 'partMonth'; })[0].level, 'block');
});

t('休憩が足りない・勤務の最初に置いた休憩は確定できない', function () {
  var a = sh('p', '2027-01-05', 14.5, 23); a.brk = { start: H(14.5), len: 60 }; a.brkManual = true;
  var r = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: [a] });
  assert.ok(r.issues.some(function (x) { return x.rule === 'break' && x.level === 'block'; }));
  var b = sh('p', '2027-01-05', 14.5, 23);
  var r2 = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: [b] });
  assert.ok(r2.issues.some(function (x) { return x.rule === 'break'; }), '休憩なし');
});

t('早番が週4回は確定できない', function () {
  var s = ['01-04', '01-05', '01-06', '01-07'].map(function (d) { return sh('p', '2027-' + d, 14.5, 23, 19); });
  var r = R.check({ store: 'sannomiya', period: '2027-01-1', staff: [{ id: 'p', name: 'x', store: 'sannomiya', kind: 'part' }], shifts: s });
  assert.ok(r.issues.some(function (x) { return x.rule === 'type-early' && x.level === 'block'; }));
});

t('月給の人は型の回数を見ない（早番が週6回でも確定できる）', function () {
  var s = ['01-04', '01-05', '01-06', '01-07', '01-08', '01-09'].map(function (d) { return sh('m', '2027-' + d, 14.5, 23, 19); });
  var r = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: s, settings: ST });
  assert.ok(!r.issues.some(function (x) { return /^type-/.test(x.rule); }), JSON.stringify(r.issues.map(function (x) { return x.rule; })));
  var p = s.map(function (x) { return Object.assign({}, x, { staffId: 'p' }); });
  var rp = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: p, settings: ST });
  assert.ok(rp.issues.some(function (x) { return x.rule === 'type-early' && x.level === 'block'; }), 'アルバイトは今までどおり');
});

t('人がいない時間は印だけ', function () {
  var r = R.check({ store: 'sannomiya', period: '2027-01-1', staff: [{ id: 'p', name: 'x', store: 'sannomiya', kind: 'part' }], shifts: [sh('p', '2027-01-05', 19, 23)] });
  var cov = r.issues.filter(function (x) { return x.rule === 'cover' && x.scope.indexOf('2027-01-05') === 0; });
  assert.strictEqual(cov.length, 2); // 14:30〜19:00 と 23:00〜29:00
  assert.ok(cov.every(function (x) { return x.level === 'warn'; }));
});

t('希望で×の日に入れたら印', function () {
  var r = R.check({ store: 'sannomiya', period: '2027-01-1', staff: [{ id: 'p', name: 'x', store: 'sannomiya', kind: 'part' }],
    shifts: [sh('p', '2027-01-05', 19, 23)], hopes: [{ staffId: 'p', date: '2027-01-05', value: 'x' }] });
  assert.ok(r.issues.some(function (x) { return x.rule === 'hope' && x.level === 'warn'; }));
});

t('上限や契約が未入力なら確定できない', function () {
  var r = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: [] });
  assert.strictEqual(r.canConfirm, false);
  assert.strictEqual(r.issues.filter(function (x) { return x.rule === 'settings' && x.level === 'block'; }).length, 2);
  var r2 = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: STAFF, shifts: [], settings: ST });
  assert.ok(!r2.issues.some(function (x) { return x.rule === 'settings'; }));
});

/* ---------- 日ごとの図・休憩を置ける範囲・ルール一覧 ---------- */

t('休憩を置ける始まり：出勤直後・退勤直前の30分を除き、15分刻み', function () {
  var e = sh('p', '2027-01-05', 14.5, 23);                       // 早番 60分
  var b = R.breakSlots(e, 'ikebukuro', ST);
  assert.strictEqual(b.len, 60);
  assert.strictEqual(b.slots[0], H(15));
  assert.strictEqual(b.slots[b.slots.length - 1], H(21.5));      // 21:30〜22:30 で終わり、退勤の30分前
  var odd = { staffId: 'p', date: '2027-01-05', start: 864, end: 1410, brk: null, brkManual: false }; // 14:24〜23:30
  var bo = R.breakSlots(odd, 'ikebukuro', ST);
  assert.strictEqual(bo.slots[0], 900);                          // 14:24 + 30分 → 15:00 から（15分刻み）
  assert.strictEqual(R.breakSlots(sh('p', '2027-01-05', 19, 23), 'ikebukuro', ST).len, 0); // 4時間は休憩なし
  assert.deepStrictEqual(R.breakSlots(sh('p', '2027-01-05', 19, 23), 'ikebukuro', ST).slots, []);
});

t('自動で置いた休憩は、置ける範囲の中にある', function () {
  var day = [sh('a', '2027-01-05', 14.5, 23), sh('b', '2027-01-05', 20.5, 29), sh('c', '2027-01-05', 19, 23.5)];
  R.placeBreaks(day, ST, 'ikebukuro');
  day.forEach(function (s) {
    var b = R.breakSlots(s, 'ikebukuro', ST);
    if (b.len) assert.ok(b.slots.indexOf(s.brk.start) >= 0, s.staffId + ' ' + s.brk.start);
  });
});

t('人数の帯：0人の区間は「誰もいません」の印と同じ', function () {
  [['sannomiya', '2027-01-05', [sh('p', '2027-01-05', 19, 23)]],
   ['ikebukuro', '2027-01-09', [sh('p', '2027-01-09', 14.5, 23, 19), sh('q', '2027-01-09', 23.5, 29)]],
   ['ikebukuro', '2027-01-06', [sh('p', '2027-01-06', 14.5, 23), sh('q', '2027-01-06', 20.5, 29)]]].forEach(function (c) {
    var store = c[0], d = c[1], day = c[2];
    R.placeBreaks(day, ST, store);
    var staff = day.map(function (s) { return { id: s.staffId, name: s.staffId, store: store, kind: 'part' }; });
    var r = R.check({ store: store, period: '2027-01-1', staff: staff, shifts: day, settings: ST });
    var fromCheck = r.issues.filter(function (x) { return x.rule === 'cover' && x.scope.indexOf(d) === 0; })
      .map(function (x) { return +x.scope.split('@')[1]; });
    var oh = R.openHours(store, d, ST), slots = R.dayCount(day, oh[0], oh[1], 15), fromBand = [];
    slots.forEach(function (x, i) { if (x.n === 0 && (i === 0 || slots[i - 1].n !== 0)) fromBand.push(x.t); });
    assert.deepStrictEqual(fromBand, fromCheck, store + ' ' + d);
  });
});

t('人数の帯：休憩中の人は数えない', function () {
  var a = sh('a', '2027-01-05', 14.5, 23, 19), b = sh('b', '2027-01-05', 19, 23);
  var c = R.dayCount([a, b], H(18.75), H(20.25), 15);
  assert.deepStrictEqual(c.map(function (x) { return x.n; }), [1, 1, 1, 1, 2, 2]); // 18:45 は a だけ、19:00〜19:45 は a が休憩（45分）で b だけ、19:45 から2人
});

t('池袋の土日は13:30から', function () {
  assert.deepStrictEqual(R.openHours('ikebukuro', '2027-01-09', ST), [H(13.5), H(29)]);
  assert.deepStrictEqual(R.openHours('ikebukuro', '2027-01-05', ST), [H(14.5), H(29)]);
  assert.deepStrictEqual(R.openHours('sannomiya', '2027-01-09', ST), [H(14.5), H(29)]);
});

t('ルール一覧に、判定に出てくる種類が全部ある', function () {
  var src = require('fs').readFileSync(require('path').join(__dirname, '..', 'web', 'rules.js'), 'utf8');
  var keys = {}, m, re = /add\((?:'(?:block|reason|warn)'|p\.allowOvertime \? 'warn' : 'block'), '([a-zA-Z0-9]+)'/g;
  while ((m = re.exec(src))) keys[m[1]] = true;
  delete keys.type; // 型の回数は type-早番 などで別に見る
  var list = R.ruleList(ST), have = {};
  list.forEach(function (x) { have[x.key] = true; });
  Object.keys(keys).forEach(function (k) { assert.ok(have[k], k + ' が一覧にない'); });
  ST.types.forEach(function (ty) { if (ty.maxPerWeek) assert.ok(have['type-' + ty.key], ty.key); });
  assert.ok(Object.keys(keys).length >= 14, '種類の数 ' + Object.keys(keys).length);
});

t('ルール一覧の数字は設定から。未入力なら「未設定」', function () {
  var txt = R.ruleList(ST).map(function (x) { return x.text; }).join('\n');
  assert.ok(txt.indexOf('1週間 25時間 を超える') >= 0);
  assert.ok(txt.indexOf('半月 55時間') >= 0);
  assert.ok(txt.indexOf('30,000円') >= 0);
  assert.ok(txt.indexOf('29:30 より遅い') >= 0);
  assert.ok(txt.indexOf('早番・通しは60分') >= 0);
  var none = R.ruleList(R.DEFAULT_SETTINGS).map(function (x) { return x.text; }).join('\n');
  assert.ok(none.indexOf('1週間 （未設定） を超える') >= 0);
  assert.ok(none.indexOf('固定の割増 （未設定）') >= 0);
  assert.ok(R.ruleList(ST).every(function (x) { return ['block', 'reason', 'warn'].indexOf(x.level) >= 0; }));
});

/* ---------- 人ごとの月給の契約（時間だけ） ---------- */

t('人ごとの契約：時間だけの人は割増の金額を見ず、1か月の上限だけで止める', function () {
  var staff = STAFF.concat([{ id: 'k', name: '時間だけさん', store: 'ikebukuro', kind: 'monthly', allowOvertime: true }]);
  var st = Object.assign({}, ST, { monthlyStaff: { k: { maxMonthMin: 40 * 60 } } });
  assert.strictEqual(R.monthlyContract(staff[2], st).maxMonthMin, 40 * 60, '人ごとの契約を使う');
  assert.strictEqual(R.monthlyContract(staff[0], st), st.monthly, '契約の無い人は共通の契約');
  assert.strictEqual(R.hasYenTerms(R.monthlyContract(staff[2], st)), false);
  // 日〜土の7日、19:00-29:00（休憩60分）＝実働63時間・深夜は多い（共通の契約なら割増が固定を超える量）
  var days = ['01-03', '01-04', '01-05', '01-06', '01-07', '01-08', '01-09'];
  var ks = days.map(function (d) { return sh('k', '2027-' + d, 19, 29, 20); });
  var ms = days.map(function (d) { return sh('m', '2027-' + d, 19, 29, 20); });
  var r = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: staff, shifts: ks.concat(ms), settings: st });
  var kIssues = r.issues.filter(function (x) { return x.staffId === 'k'; }).map(function (x) { return x.rule; });
  var mIssues = r.issues.filter(function (x) { return x.staffId === 'm'; }).map(function (x) { return x.rule; });
  assert.ok(kIssues.indexOf('premium') < 0, '時間だけの人は割増を見ない');
  assert.ok(kIssues.indexOf('monthHours') >= 0, '63時間は上限40時間を超える');
  assert.ok(mIssues.indexOf('premium') >= 0, '共通の契約の人は今までどおり割増を見る');
  assert.ok(mIssues.indexOf('monthHours') < 0, '共通の契約の上限（170時間）には届かない');
  assert.ok(!r.issues.some(function (x) { return x.rule === 'settings'; }), '契約はそろっている');
  var sm = R.summarize(staff[2], ks, '2027-01-1', st);
  assert.strictEqual(sm.premium, undefined, '時間だけの人は割増の金額を出さない');
  assert.ok(R.summarize(staff[0], ms, '2027-01-1', st).premium, '共通の契約の人は割増の金額を出す');
  var msg = r.issues.filter(function (x) { return x.staffId === 'k' && x.rule === 'monthHours'; })[0].message;
  assert.ok(msg.indexOf('月40時間まで') >= 0, msg);
});

t('人ごとの契約：上限も金額も無い人がいると確定できず、名前を出す', function () {
  var staff = [{ id: 'k', name: '時間だけさん', store: 'ikebukuro', kind: 'monthly' }];
  var base = Object.assign({}, ST, { monthly: null });
  var r1 = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: staff, shifts: [], settings: Object.assign({}, base, { monthlyStaff: { k: { maxMonthMin: 180 * 60 } } }) });
  assert.ok(!r1.issues.some(function (x) { return x.rule === 'settings'; }), '時間の上限だけで確定できる');
  var r2 = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: staff, shifts: [], settings: Object.assign({}, base, { monthlyStaff: { k: {} } }) });
  var s2 = r2.issues.filter(function (x) { return x.rule === 'settings'; });
  assert.strictEqual(s2.length, 1);
  assert.ok(s2[0].message.indexOf('時間だけさん') >= 0, s2[0].message);
  var r3 = R.check({ store: 'ikebukuro', period: '2027-01-1', staff: staff, shifts: [], settings: base });
  assert.ok(r3.issues.some(function (x) { return x.rule === 'settings'; }), '人ごとの契約も共通の契約も無い');
});

t('ルール一覧：人ごとの契約があると、そのことを書く', function () {
  var txt = R.ruleList(Object.assign({}, ST, { monthlyStaff: { k: { maxMonthMin: 180 * 60 } } }))
    .filter(function (x) { return x.key === 'monthHours' || x.key === 'premium'; }).map(function (x) { return x.text; }).join('\n');
  assert.ok(txt.indexOf('人ごと') >= 0, txt);
  var plain = R.ruleList(ST).filter(function (x) { return x.key === 'monthHours'; })[0].text;
  assert.ok(plain.indexOf('人ごと') < 0, '人ごとの契約が無いときは今までどおり');
});

console.log('\n' + passed + ' 件 OK');
