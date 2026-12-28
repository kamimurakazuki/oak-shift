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
function br(kind, min) { return ev(kind, min, { at: '2027-01-05T09:' + String(min % 60 + (kind === 'back' ? 1 : 0)).padStart(2, '0') + ':00.000Z' }); }
var BRK = [br('rest', 1380), br('back', 1440)];   // 予定どおりに押した休憩 23:00〜24:00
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

/* ---------- 数える時刻（2026-12-28 の決まり） ---------- */

function keys(r) { return r.flags.map(function (f) { return f.key; }); }
var LATE = { start: 1410, end: 1740, brk: null };   // 遅番 23:30〜29:00（休憩なし）
var MID = { start: 1140, end: 1410, brk: null };    // 中番 19:00〜23:30

t('予定より早く押した：理由が無ければ予定の時刻から。理由があれば押した時刻から', function () {
  var r = act(PLAN, [ev('in', 1225)]);
  assert.deepStrictEqual([r.start, r.end, keys(r)], [1230, 1740, []]);
  var e = act(PLAN, [ev('in', 1215, { text: '仕込み' })]);
  assert.strictEqual(e.start, 1215);
  assert.deepStrictEqual(keys(e), ['earlyIn']);
  assert.ok(/15分早く出勤（20:15 から数えます・理由：仕込み）/.test(e.flags[0].text), e.flags[0].text);
});

t('遅刻：押した時刻から数える（1分でも印）', function () {
  var r = act(PLAN, [ev('in', 1242)]);
  assert.deepStrictEqual([r.start, r.end, keys(r)], [1242, 1740, ['lateIn']]);
  assert.ok(/12分遅れて出勤（20:42 から数えます）/.test(r.flags[0].text));
  assert.deepStrictEqual(keys(act(PLAN, [ev('in', 1231)])), ['lateIn']);
  assert.deepStrictEqual(keys(act(PLAN, [ev('in', 1230)])), []);
});

t('遅刻の理由：書いても書かなくても押した時刻から。書いた理由は印に出る', function () {
  assert.deepStrictEqual(P.gate('in', 1242, PLAN, { in: null }, { reason: '電車が遅れた' }, true), { text: '電車が遅れた', mode: 'reason' });
  var r = act(PLAN, [ev('in', 1242, { text: '電車が遅れた' })]);
  assert.strictEqual(r.start, 1242); assert.ok(/12分遅れて出勤（20:42 から数えます・理由：電車が遅れた）/.test(r.flags[0].text), r.flags[0].text);
  assert.strictEqual(act(PLAN, [ev('in', 1242)]).start, 1242);
});

t('退勤は押さなくても予定の終わり。早く上がった人は押した時刻まで', function () {
  var r = act(PLAN, [ev('in', 1230)]);
  assert.deepStrictEqual([r.state, r.end, r.src.end, keys(r)], ['work', 1740, 'plan', []]);
  var c = act(PLAN, [ev('in', 1230), ev('closeout', 1740)]);
  assert.deepStrictEqual([c.end, c.src.end], [1740, 'close']);
  var early = act(PLAN, BRK.concat([ev('in', 1230), ev('out', 1700)]));
  assert.strictEqual(early.end, 1700);
  assert.deepStrictEqual(keys(early), ['earlyOut']);
});

t('予定のあとまで伸ばす：理由があれば押した時刻まで。理由が無ければ予定の終わり（押した時刻は印に残る）', function () {
  var r = act(PLAN, BRK.concat([ev('in', 1230), ev('out', 1752, { text: 'お客さんが残っていた', mode: 'reason' })]));
  assert.deepStrictEqual([r.end, keys(r)], [1752, ['lateOut']]);
  assert.ok(/12分遅く退勤（29:12 まで数えます・理由：お客さんが残っていた）/.test(r.flags[0].text), r.flags[0].text);
  var n = act(PLAN, [ev('in', 1230), ev('out', 1752)]);
  assert.strictEqual(n.end, 1740);
  assert.ok(/理由なしで 29:12/.test(n.flags[0].text));
});

t('上限：休憩60分なら実働8時間、休憩なしなら6時間。予定の終わりは上限より前なら変わらない', function () {
  assert.deepStrictEqual(P.autoInfo(PLAN, { min: 1230 }), { start: 1230, end: 1740, limit: 1770, capped: false });   // 通し 29:30
  assert.strictEqual(P.autoInfo(LATE, { min: 1410 }).limit, 1770);   // 遅番 29:30
  assert.strictEqual(P.autoInfo(MID, { min: 1140 }).limit, 1500);    // 中番 25:00
  assert.strictEqual(P.autoInfo(PLAN, { min: 1260 }).limit, 1800);   // 30分遅刻なら上限も30分あと
  // もともと8時間を超える予定（残業してよい人）は、予定の長さが上限。自動の退勤を予定より早くしない
  var long = { start: 1140, end: 1740, brk: { start: 1290, len: 60 } };
  assert.deepStrictEqual([P.autoInfo(long, { min: 1140 }).end, P.autoInfo(long, { min: 1140 }).limit], [1740, 1740]);
  // 休憩のあとに来た人は休憩を取っていないので、6時間（か予定の長さ）
  assert.strictEqual(P.autoInfo(PLAN, { min: 1500 }).end, 1740);
});

t('上限のあと：理由があっても上限で切る。押した本当の時刻と理由は印に残る。店長は「直す」で本当の時刻にできる', function () {
  var base = BRK.concat([ev('in', 1230), ev('out', 1790, { text: '締め作業', mode: 'cap' })]);
  var cap = act(PLAN, base);
  assert.deepStrictEqual([cap.end, keys(cap)], [1770, ['cap']]);
  assert.ok(/29:30 で切りました（退勤を押したのは 29:50・理由：締め作業）/.test(cap.flags[0].text), cap.flags[0].text);
  var edge = act(PLAN, BRK.concat([ev('in', 1230), ev('out', 1770, { text: '締め作業' })]));
  assert.deepStrictEqual([edge.end, keys(edge)], [1770, ['lateOut']]);
  var fixed = act(PLAN, base.concat([ev('fix', null, { mode: 'punch', by: '店長', text: '本人から 29:50 までと聞いた' })]));
  assert.deepStrictEqual([fixed.start, fixed.end], [1230, 1790]);
});

t('理由つきの早出で上限に先に届く人：上限で自動の退勤にして、確かめる印を付ける', function () {
  var r = act(LATE, [ev('in', 1365, { text: '仕込み' })]);   // 22:45 から → 6時間で 28:45
  assert.deepStrictEqual([r.start, r.end, keys(r)], [1365, 1725, ['earlyIn', 'capped']]);
  // 予定の 29:00 に理由つきで押しても、上限の 28:45 で切る
  var o = act(LATE, [ev('in', 1365, { text: '仕込み' }), ev('out', 1740, { text: '締め作業', mode: 'cap' })]);
  assert.deepStrictEqual([o.end, keys(o)], [1725, ['earlyIn', 'cap']]);
});

t('遅刻や早上がりで予定の休憩が外にかかったら印（freee に送る前に確かめる）', function () {
  assert.ok(keys(act(PLAN, [ev('in', 1230), ev('out', 1390)])).indexOf('brk') >= 0);
  assert.ok(keys(act(PLAN, [ev('in', 1400)])).indexOf('brk') >= 0);
  assert.ok(keys(act(PLAN, [ev('in', 1230), ev('out', 1500)])).indexOf('brk') < 0);
});

t('押してよいか：早い出勤は理由が無ければ押せない。30分前からは「予定の時刻から」が押せる', function () {
  var no = { in: null };
  assert.strictEqual(P.gate('in', 1220, PLAN, no, {}, true).code, 'early');
  assert.deepStrictEqual(P.gate('in', 1220, PLAN, no, { fromPlan: true }, true), { text: '', mode: 'fromPlan' });
  assert.strictEqual(P.gate('in', 1199, PLAN, no, { fromPlan: true }, true).code, 'early');   // 31分前
  assert.deepStrictEqual(P.gate('in', 1100, PLAN, no, { reason: ' 仕込み ' }, true), { text: '仕込み', mode: 'reason' });
  assert.strictEqual(P.gate('in', 1100, PLAN, no, { reason: '   ' }, true).code, 'early');
  assert.ok(!P.gate('in', 1230, PLAN, no, {}, true).error);
  assert.ok(!P.gate('in', 1300, PLAN, no, {}, true).error);
  assert.strictEqual(P.gate('in', 1745, PLAN, no, {}, true).code, 'past');
  assert.strictEqual(P.gate('in', 1200, null, no, {}, true).code, 'unplanned');
  assert.ok(!P.gate('in', 1200, null, no, {}, false).error);   // シフトが未確定の日は理由なしで押せる
});

t('押してよいか：早く上がるのは理由なし。予定のあとは理由が要る。上限のあとも理由が要り、「上限で切る」になる', function () {
  var sm = { in: { min: 1230 } };
  assert.ok(!P.gate('out', 1700, PLAN, sm, {}, true).error);
  assert.ok(!P.gate('out', 1740, PLAN, sm, {}, true).error);
  assert.strictEqual(P.gate('out', 1741, PLAN, sm, {}, true).code, 'late');
  assert.deepStrictEqual(P.gate('out', 1770, PLAN, sm, { reason: 'x' }, true), { text: 'x', mode: 'reason' });
  assert.deepStrictEqual(P.gate('out', 1771, PLAN, sm, { reason: 'x' }, true), { text: 'x', mode: 'cap' });
  assert.strictEqual(P.gate('out', 1771, PLAN, sm, {}, true).code, 'late');
  assert.ok(!P.gate('out', 1900, null, sm, {}, true).error);
});

t('休憩：押せるのは出勤のあと・退勤の前だけ。二重には入れない。取り消すと休憩の前に戻る', function () {
  function sm(list) { return P.summarizeEvents(list); }
  var inn = ev('in', 1230);
  assert.ok(/先に「出勤」/.test(P.breakGate('rest', 1300, PLAN, sm([]))));
  assert.strictEqual(P.breakGate('rest', 1380, PLAN, sm([inn])), '');
  assert.ok(/休憩に入っていません/.test(P.breakGate('back', 1380, PLAN, sm([inn]))));
  var on = sm([inn, BRK[0]]);
  assert.ok(P.openBreak(on)); assert.strictEqual(P.breakGate('back', 1440, PLAN, on), '');
  assert.ok(/もう休憩に入っています（23:00 から）/.test(P.breakGate('rest', 1400, PLAN, on)));
  assert.ok(/退勤の時刻を過ぎています/.test(P.breakGate('rest', 1740, PLAN, sm([inn]))));
  assert.ok(/もう退勤/.test(P.breakGate('rest', 1700, PLAN, sm([inn, ev('out', 1690)]))));
  var two = sm([inn, BRK[0], BRK[1]]);
  assert.strictEqual(P.openBreak(two), null); assert.strictEqual(P.breakTotal(two), 60);
  assert.strictEqual(P.breakGate('rest', 1500, PLAN, two), '');   // 2回目の休憩は入れる
  assert.ok(P.openBreak(sm([inn, BRK[0], BRK[1], ev('cancel', null, { ref: BRK[1].id })])));
  assert.strictEqual(sm([inn, BRK[0], ev('cancel', null, { ref: BRK[0].id })]).breaks.length, 0);
});

t('休憩の打刻は印だけ。日報に入る時刻と上限は変わらない（押していない・戻っていない・予定とちがう）', function () {
  var end = ev('closeout', 1740, { route: '自動' }), inn = ev('in', 1230);
  function run(list, plan) { var r = act(plan || PLAN, [inn, end].concat(list)); assert.deepStrictEqual([r.start, r.end], [1230, 1740]); return r; }
  assert.deepStrictEqual(keys(run(BRK)), []);
  assert.deepStrictEqual(keys(run([])), ['brkNone']);
  assert.deepStrictEqual(keys(run([BRK[0]])), ['brkOpen']);
  var short = run([BRK[0], br('back', 1410)]);
  assert.deepStrictEqual(keys(short), ['brkDiff']); assert.ok(/合計30分です（予定は1時間）/.test(short.flags[0].text), short.flags[0].text);
  assert.deepStrictEqual(keys(run([BRK[0], br('back', 1435)])), []);                    // 10分までのちがいは印にしない
  assert.deepStrictEqual(keys(run(BRK, { start: 1230, end: 1740, brk: null })), ['brkDiff']);  // 予定に無い休憩
  assert.deepStrictEqual(keys(act(PLAN, [inn, BRK[0]])), []);                           // 働いている途中は出さない
});

t('締めを押した時刻が自動の退勤より10分以上あとなら印（早番・中番の人と、自動・管理画面の締めは印にしない）', function () {
  function co(min, atIso, route) { return ev('closeout', min, { day: '2027-01-05', at: atIso, route: route || '打刻端末' }); }
  function marked(r) { return keys(r).indexOf('closeLate') >= 0; }
  var late = act(PLAN, BRK.concat([ev('in', 1230), co(1740, '2027-01-05T20:40:00.000Z')]));           // 1/6 5:40 = 29:40
  assert.strictEqual(late.end, 1740); assert.ok(marked(late));
  assert.ok(/締めを押したのは 29:40（40分あと）/.test(late.flags[0].text), late.flags[0].text);
  assert.ok(!marked(act(PLAN, [ev('in', 1230), co(1740, '2027-01-05T20:09:00.000Z')])));
  assert.ok(!marked(act(PLAN, [ev('in', 1230), co(1740, '2027-01-05T20:40:00.000Z', '管理画面')])));
  assert.ok(!marked(act(PLAN, [ev('in', 1230), co(1740, '2027-01-05T22:00:00.000Z', '自動')])));
  var early = { start: 870, end: 1380, brk: null };
  assert.ok(!marked(act(early, [ev('in', 870), co(1380, '2027-01-05T20:03:00.000Z')])));   // 早番 23:00 の人は毎日のことなので印にしない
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
  rows[0].K = '見本 二郎'; rows[0].V = '19:30';
  rows[1].V = '14:00';   // 名前が無いのに時刻がある行は空き行に数えない
  var r = P.planNippo(rows, {}, [
    { staffId: 'a', name: '見本一郎', want: { K: '見本一郎', Q: 1230, T: 1740, V: 1230, Y: 1740 } },
    { staffId: 'b', name: '見本二郎', want: { K: '見本二郎', Q: 1140, T: 1740, V: 1140, Y: 1740 } }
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
  // 遅刻と理由つきの延長は、実績の欄だけ変わる（出勤予定の欄は予定のまま）
  assert.deepStrictEqual(P.nippoWant('見本一郎', PLAN, act(PLAN, [ev('in', 1242), ev('out', 1752, { text: 'x' })])), { K: '見本一郎', Q: 1230, T: 1740, V: 1242, Y: 1752 });
  assert.strictEqual(P.nippoWant('見本一郎', PLAN, act(PLAN, [])), null);
  assert.deepStrictEqual(P.nippoWant('x', null, act(null, [ev('in', 1200)])), { K: 'x', V: 1200 });
});

console.log(passed + ' passed');
