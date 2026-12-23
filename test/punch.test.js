// node test/punch.test.js
'use strict';
var assert = require('assert');
var P = require('../web/punch-rules.js');

var passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('ok   ' + name); } catch (e) { console.log('FAIL ' + name + '\n     ' + (e.stack || e.message).split('\n').slice(0, 4).join('\n     ')); process.exitCode = 1; } }

function jst(y, mo, d, h, mi) { return Date.UTC(y, mo - 1, d, h - 9, mi); }
var PLAN = { start: 1230, end: 1740, brk: { start: 1380, len: 60 } };   // 20:30〜29:00
function ev(kind, min, extra) {
  var e = { id: kind + min + Math.random(), at: '2027-01-05T' + String(10 + (min % 13)).padStart(2, '0') + ':00:00.000Z', kind: kind, min: min };
  Object.keys(extra || {}).forEach(function (k) { e[k] = extra[k]; });
  return e;
}
function act(plan, events) { return P.actual(plan, P.summarizeEvents(events)); }

/* ---------- 営業日 ---------- */

t('朝7時より前は前の営業日の 24時以降として数える', function () {
  assert.deepStrictEqual(P.businessNow(jst(2027, 1, 6, 5, 2)), { day: '2027-01-05', min: 1742 });
  assert.deepStrictEqual(P.businessNow(jst(2027, 1, 6, 6, 59)), { day: '2027-01-05', min: 1859 });
  assert.deepStrictEqual(P.businessNow(jst(2027, 1, 6, 7, 0)), { day: '2027-01-06', min: 420 });
  assert.deepStrictEqual(P.businessNow(jst(2027, 1, 1, 0, 30)), { day: '2026-12-31', min: 1470 });
});

/* ---------- 記録のまとめ ---------- */

t('取り消した出勤は数えない。出勤は最初、退勤は最後を使う', function () {
  var a = { id: 'a', at: '2027-01-05T11:00:00Z', kind: 'in', min: 1200 };
  var b = { id: 'b', at: '2027-01-05T11:01:00Z', kind: 'cancel', ref: 'a' };
  var c = { id: 'c', at: '2027-01-05T11:20:00Z', kind: 'in', min: 1228 };
  var d = { id: 'd', at: '2027-01-05T20:00:00Z', kind: 'out', min: 1740 };
  var sm = P.summarizeEvents([d, c, b, a]);
  assert.strictEqual(sm.in.id, 'c');
  assert.strictEqual(sm.out.id, 'd');
  assert.ok(sm.cancelled.a);
});

/* ---------- 給与に使う時刻（予定の時刻から・理由つきで打刻どおり） ---------- */

t('出勤も退勤も押した：予定の時刻で入る（ずれが10分未満なら印なし）', function () {
  var r = act(PLAN, [ev('in', 1225), ev('out', 1745)]);
  assert.strictEqual(r.state, 'work');
  assert.strictEqual(r.start, 1230); assert.strictEqual(r.end, 1740);
  assert.deepStrictEqual(r.flags, []);
});

t('予定より10分以上ずれたら印が付く（時刻は予定のまま）', function () {
  var r = act(PLAN, [ev('in', 1215), ev('out', 1782)]);
  assert.strictEqual(r.start, 1230); assert.strictEqual(r.end, 1740);
  var keys = r.flags.map(function (f) { return f.key; });
  assert.deepStrictEqual(keys, ['earlyIn', 'lateOut']);
  assert.ok(/42分遅く退勤（打刻 29:42）/.test(r.flags[1].text));
  var late = act(PLAN, [ev('in', 1260), ev('out', 1700)]);
  assert.deepStrictEqual(late.flags.map(function (f) { return f.key; }), ['lateIn', 'earlyOut']);
});

t('出勤だけ押した：締めるまでは「まだ退勤を押していない」、締めのあとは予定の終わり', function () {
  var r = act(PLAN, [ev('in', 1229)]);
  assert.strictEqual(r.state, 'work'); assert.strictEqual(r.end, 1740);
  assert.ok(r.flags.some(function (f) { return f.key === 'noOut'; }));
  var c = act(PLAN, [ev('in', 1229), ev('closeout', 1740)]);
  assert.strictEqual(c.src.end, 'close');
  assert.ok(!c.flags.some(function (f) { return f.key === 'noOut'; }));
});

t('締めで予定の終わりにした人：締めを押した時刻が予定より10分以上あとなら印（時刻は予定の終わりのまま）', function () {
  function co(atIso, route) { return ev('closeout', 1740, { day: '2027-01-05', at: atIso, route: route || '打刻端末' }); }
  var late = act(PLAN, [ev('in', 1230), co('2027-01-05T20:40:00.000Z')]);           // 1/6 5:40 = 29:40
  assert.strictEqual(late.end, 1740);
  var f = late.flags.filter(function (x) { return x.key === 'closeLate'; });
  assert.strictEqual(f.length, 1);
  assert.ok(f[0].text.indexOf('29:40') >= 0 && f[0].text.indexOf('40分') >= 0, f[0].text);
  // 9分あとは印なし
  assert.ok(!act(PLAN, [ev('in', 1230), co('2027-01-05T20:09:00.000Z')]).flags.some(function (x) { return x.key === 'closeLate'; }));
  // 管理画面から締めた・次の日の昼に締めた は印なし
  assert.ok(!act(PLAN, [ev('in', 1230), co('2027-01-05T20:40:00.000Z', '管理画面')]).flags.some(function (x) { return x.key === 'closeLate'; }));
  assert.ok(!act(PLAN, [ev('in', 1230), co('2027-01-06T06:00:00.000Z')]).flags.some(function (x) { return x.key === 'closeLate'; }));
  // 早番が退勤を押し忘れて、夜中の締めで予定の終わりになった：押し忘れが分かるように印
  var early = { start: 870, end: 1380, brk: null };
  assert.ok(act(early, [ev('in', 870), co('2027-01-05T20:03:00.000Z')]).flags.some(function (x) { return x.key === 'closeLate'; }));
});

t('退勤だけ押した：出勤は予定の時刻で、印が付く', function () {
  var r = act(PLAN, [ev('out', 1741)]);
  assert.strictEqual(r.state, 'work'); assert.strictEqual(r.start, 1230);
  assert.ok(r.flags.some(function (f) { return f.key === 'noIn'; }));
});

t('出勤も退勤も押していない：来た／休みが決まるまで日報に入れない', function () {
  var r = act(PLAN, []);
  assert.strictEqual(r.state, 'pending');
  assert.strictEqual(act(PLAN, [ev('present', null)]).state, 'work');
  assert.strictEqual(act(PLAN, [ev('present', null)]).start, 1230);
  assert.strictEqual(act(PLAN, [ev('absent', null)]).state, 'absent');
});

t('直し：打刻どおり／予定どおり／時刻を入れる／休み（直しが一番強い）', function () {
  var base = [ev('in', 1215), ev('out', 1782)];
  var p = act(PLAN, base.concat([ev('fix', null, { mode: 'punch', by: '店長', text: '締めが混んだ' })]));
  assert.deepStrictEqual([p.start, p.end], [1215, 1782]);
  assert.ok(/打刻どおり（店長：締めが混んだ）/.test(p.fixed));
  var m = act(PLAN, base.concat([ev('fix', 1230, { end: 1770, mode: 'manual', by: '店長', text: '29:30まで' })]));
  assert.deepStrictEqual([m.start, m.end], [1230, 1770]);
  var a = act(PLAN, base.concat([ev('fix', null, { mode: 'absent', by: '店長', text: '押し間違い' })]));
  assert.strictEqual(a.state, 'absent');
  var half = act(PLAN, [ev('in', 1215), ev('closeout', 1740), ev('fix', null, { mode: 'punch', by: 'x', text: 'y' })]);
  assert.deepStrictEqual([half.start, half.end], [1215, 1740]);
});

t('確定シフトに無い人：打刻の時刻で入る。片方が無ければ直す人に回す', function () {
  var r = act(null, [ev('in', 1200), ev('out', 1500)]);
  assert.deepStrictEqual([r.state, r.start, r.end], ['work', 1200, 1500]);
  assert.ok(r.flags.some(function (f) { return f.key === 'unplanned'; }));
  var half = act(null, [ev('in', 1200)]);
  assert.deepStrictEqual([half.start, half.end], [1200, null]);
  assert.ok(half.flags.some(function (f) { return f.key === 'needFix'; }));
  assert.strictEqual(act(null, []).state, 'none');
});

t('終わりが始まりより前になったら日報に入れない', function () {
  var r = act(null, [ev('in', 1500), ev('out', 1400)]);
  assert.strictEqual(r.state, 'pending');
  assert.ok(r.flags.some(function (f) { return f.key === 'order'; }));
});

/* ---------- 日報のどの行に何を書くか ---------- */

function rows6(first) {
  var out = [];
  for (var i = 0; i < 6; i++) out.push({ row: first + i, K: '', Q: '', T: '', V: '', Y: '' });
  return out;
}

t('日報の場所：1日30行、日付は C 列、名前は見出しの下の6行', function () {
  assert.deepStrictEqual(P.nippoRows('2026-12-01'), { dateRow: 1, first: 15, count: 6 });
  assert.deepStrictEqual(P.nippoRows('2026-12-02'), { dateRow: 31, first: 45, count: 6 });
  assert.deepStrictEqual(P.nippoRows('2026-12-23'), { dateRow: 661, first: 675, count: 6 });
  assert.strictEqual(P.nippoTab('2027-01-05'), '2027.1月');
  assert.strictEqual(P.nippoDateText('2027-01-05'), '1月5日');
});

t('名前のある行はその行、無ければ空いている行に書く', function () {
  var rows = rows6(15);
  rows[0].K = '下間 一樹'; rows[0].V = '19:30';
  rows[1].V = '14:00';   // 名前が無いのに時刻がある行は空き行に数えない
  var r = P.planNippo(rows, {}, [
    { staffId: 'a', name: '見本一郎', want: { K: '見本一郎', Q: 1230, T: 1740, V: 1230, Y: 1740 } },
    { staffId: 'b', name: '下間一樹', want: { K: '下間一樹', Q: 1140, T: 1740, V: 1140, Y: 1740 } }
  ], false);
  var byRow = {};
  r.writes.forEach(function (w) { (byRow[w.row] = byRow[w.row] || {})[w.col] = w.value; });
  assert.deepStrictEqual(byRow[17], { K: '見本一郎', Q: 1230, T: 1740, V: 1230, Y: 1740 });
  assert.deepStrictEqual(byRow[15], { Q: 1140, T: 1740, Y: 1740 });   // 名前は空白の違いだけなので書かない
  assert.deepStrictEqual(r.conflicts.map(function (c) { return c.col; }), ['V']);  // 手で 19:30 と書いてあって予定の 19:00 と違う
});

t('前にこの仕組みが書いた値なら上書きする。手で直された所は上書きせず知らせる', function () {
  var rows = rows6(15);
  rows[0].K = '見本一郎'; rows[0].Q = '20:30'; rows[0].T = '29:00'; rows[0].V = '20:30'; rows[0].Y = '29:15';
  var last = { '15|K': '見本一郎', '15|Q': '1230', '15|T': '1740', '15|V': '1230', '15|Y': '1740' };
  var want = { K: '見本一郎', Q: 1230, T: 1740, V: 1215, Y: 1782 };
  var r = P.planNippo(rows, last, [{ staffId: 'a', name: '見本一郎', want: want }], false);
  assert.deepStrictEqual(r.writes.map(function (w) { return w.col + '=' + w.value; }), ['V=1215']);
  assert.deepStrictEqual(r.conflicts.map(function (c) { return c.col + ':' + c.cur; }), ['Y:29:15']);
  var f = P.planNippo(rows, last, [{ staffId: 'a', name: '見本一郎', want: want }], true);
  assert.deepStrictEqual(f.writes.map(function (w) { return w.col + '=' + w.value; }), ['V=1215', 'Y=1782']);
});

t('休みになった人：この仕組みが書いた所だけ消す。日報に何も無ければ行を取らない', function () {
  var rows = rows6(15);
  rows[0].K = '見本一郎'; rows[0].Q = '20:30'; rows[0].T = '29:00'; rows[0].V = '20:30'; rows[0].Y = '29:00';
  var last = { '15|K': '見本一郎', '15|Q': '1230', '15|T': '1740', '15|V': '1230', '15|Y': '1740' };
  var empty = { K: '', Q: '', T: '', V: '', Y: '' };
  var r = P.planNippo(rows, last, [{ staffId: 'a', name: '見本一郎', want: empty }], false);
  assert.strictEqual(r.writes.length, 5);
  assert.ok(r.writes.every(function (w) { return w.value === ''; }));
  var none = P.planNippo(rows6(15), {}, [{ staffId: 'b', name: '見本花子', want: empty }], false);
  assert.deepStrictEqual([none.writes.length, none.conflicts.length, none.noRoom.length], [0, 0, 0]);
});

t('6行が埋まっていたら書かずに「欄が足りない」で返す', function () {
  var rows = rows6(15).map(function (r, i) { r.K = '人' + i; return r; });
  var r = P.planNippo(rows, {}, [{ staffId: 'z', name: '新人', want: { K: '新人', V: 1200, Y: 1500 } }], false);
  assert.deepStrictEqual(r.noRoom, ['新人']);
  assert.strictEqual(r.writes.length, 0);
});

t('日報の文字の時刻（22.07 など）は読めない値として、上書きせずに知らせる', function () {
  var rows = rows6(15);
  rows[0].K = '見本春子'; rows[0].V = '22.07';
  var r = P.planNippo(rows, {}, [{ staffId: 'a', name: '見本春子', want: { K: '見本春子', V: 1320 } }], false);
  assert.strictEqual(r.writes.length, 0);
  assert.strictEqual(r.conflicts[0].cur, '22.07');
});

t('日報に書く中身：予定（出勤予定の欄）と、給与に使う時刻（実績の欄）', function () {
  var w = P.nippoWant('見本一郎', PLAN, act(PLAN, [ev('in', 1215), ev('closeout', 1740)]));
  assert.deepStrictEqual(w, { K: '見本一郎', Q: 1230, T: 1740, V: 1230, Y: 1740 });
  assert.strictEqual(P.nippoWant('見本一郎', PLAN, act(PLAN, [])), null);
  assert.deepStrictEqual(P.nippoWant('x', null, act(null, [ev('in', 1200)])), { K: 'x', V: 1200 });
});

console.log(passed + ' passed');
