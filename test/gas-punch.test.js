// node test/gas-punch.test.js
// 打刻（店の端末）→ 締め → 日報に書く → 直す、を偽の Sheets で通して確かめる
'use strict';
var assert = require('assert');
var fs = require('fs');
var path = require('path');
var loadGas = require('./_loader').loadGas;
var fakes = require('./_fakes');

var passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('ok   ' + name); } catch (e) { console.log('FAIL ' + name + '\n     ' + (e.stack || e.message).split('\n').slice(0, 5).join('\n     ')); process.exitCode = 1; } }

var F = fakes.make();
var ctx = loadGas(F.sandbox);
var KEY = 'admin-key-1234567890', PK = 'punch-key-ikebukuro-123', PK_SN = 'punch-key-sannomiya-456';
F.props.APP_KEY = KEY;
F.props.PUNCH_KEY_ikebukuro = PK;
F.props.PUNCH_KEY_sannomiya = PK_SN;

var NOW = 0;
ctx.nowMs_ = function () { return NOW; };
function at(y, mo, d, h, mi) { NOW = Date.UTC(y, mo - 1, d, h - 9, mi); }   // 日本時間で時計を合わせる

function call(body) { return JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }).getContent()); }
function dev(body, store) { return call(Object.assign({ pk: store === 'sannomiya' ? PK_SN : PK, store: store || 'ikebukuro' }, body)); }
function admin(body) { return call(Object.assign({ k: KEY, store: 'ikebukuro' }, body)); }
function okv(r) { assert.ok(r.ok, JSON.stringify(r)); return r; }
function rows(name) {
  var sh = F.active.getSheetByName(name); var last = sh.getLastRow();
  return last < 2 ? [] : sh.getRange(2, 1, last - 1, sh.getLastColumn()).getValues();
}

/* ---------- 準備：設定・スタッフ・確定シフト・偽の日報 ---------- */

ctx.ensureSettingRows_();
function setSetting(label, v) {
  var sh = F.active.getSheetByName('設定'), f = ctx.findSettingRow_(sh, label);
  sh.getRange(f.row, 2).setValue(v);
}
setSetting('池袋の日報', 'NIPPO_IK');
setSetting('三宮の日報', 'NIPPO_SN');

ctx.replaceRows_('スタッフ', [
  ['ik01', 'ikebukuro', '見本一郎', '見本いち', 'monthly', true, 1, true],
  ['ik02', 'ikebukuro', '見本花子', '花子', 'part', false, 2, true],
  ['ik03', 'ikebukuro', '見本太郎', '太郎', 'part', false, 3, true],
  ['ik04', 'ikebukuro', '見本桃子', '桃子', 'part', false, 4, true],
  ['ik09', 'ikebukuro', '辞めた人', '', 'part', false, 9, false],
  ['sn01', 'sannomiya', '見本三宮', '三宮', 'part', false, 1, true]
]);
function fin(store, date, id, s, e, bs, bl) { return ['final', store, '2027-01-1', date, id, s, e, bs === undefined ? '' : bs, bl === undefined ? '' : bl, false, '']; }
ctx.replaceRows_('シフト', [
  fin('ikebukuro', '2027-01-05', 'ik01', 1230, 1740, 1380, 60),   // 20:30〜29:00
  fin('ikebukuro', '2027-01-05', 'ik02', 870, 1380, 1140, 60),    // 14:30〜23:00
  fin('ikebukuro', '2027-01-05', 'ik03', 1140, 1380),            // 19:00〜23:00
  fin('ikebukuro', '2027-01-06', 'ik02', 870, 1380, 1140, 60),
  fin('ikebukuro', '2027-01-07', 'ik02', 870, 1380, 1140, 60),
  fin('sannomiya', '2027-01-05', 'sn01', 1410, 1740)
]);
// 給与の設定（端末に出てはいけない値）
setSetting('設定の上書き', JSON.stringify({ monthly: { baseYen: 204800, baseHours: 160, fixedPremiumYen: 65200, maxMonthMin: 10800 } }));

// 偽の日報。時刻の列（Q T V Y）は [h]:mm で表示する
var TIME_COLS = { 17: true, 20: true, 22: true, 25: true };
function nippoBook(tabs) {
  var b = new F.Book();
  tabs.forEach(function (tab) {
    var sh = b.insertSheet(tab);
    sh.displayFn = function (v, r, c) {
      if (typeof v === 'number' && TIME_COLS[c]) { var m = Math.round(v * 1440); return Math.floor(m / 60) + ':' + (m % 60 < 10 ? '0' : '') + (m % 60); }
      return v === '' || v === undefined || v === null ? '' : String(v);
    };
    for (var d = 1; d <= 31; d++) sh.getRange(1 + 30 * (d - 1), 3).setValue('1月' + d + '日');
  });
  return b;
}
F.external.NIPPO_IK = nippoBook(['2027.1月']);
F.external.NIPPO_SN = nippoBook(['2026.12月']);   // 三宮は 1月のタブがまだ無い
var NIK = F.external.NIPPO_IK.getSheetByName('2027.1月');
function cell(r, c) { return NIK.getRange(r, c).getValue(); }
function mins(v) { return typeof v === 'number' ? Math.round(v * 1440) : v; }
// 1/5 の名前の行は 135〜140。一郎さんは手で書いた行がある（終わり 29:15）
NIK.getRange(135, 11).setValue('見本 一郎');
NIK.getRange(135, 25).setValue(1755 / 1440);

/* ---------- 鍵 ---------- */

t('打刻の鍵：違う鍵・ほかの店の鍵は通らない。打刻の鍵ではシフトの読み込みや保存はできない', function () {
  at(2027, 1, 5, 14, 0);
  assert.strictEqual(call({ pk: 'wrong', store: 'ikebukuro', action: 'pView' }).code, 'auth');
  assert.strictEqual(call({ pk: PK_SN, store: 'ikebukuro', action: 'pView' }).code, 'auth');
  var r = call({ pk: PK, store: 'ikebukuro', action: 'load', period: '2027-01-1' });
  assert.strictEqual(r.ok, false); assert.strictEqual(r.error, '知らない操作です。');
  var r2 = call({ pk: PK, k: KEY, store: 'ikebukuro', action: 'staffSave' });
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(call({ k: KEY, store: 'ikebukuro', action: 'pView' }).error, '知らない操作です。');
});

t('今日の画面：予定の3人と休憩が出る。時給や割増の設定は返さない。予定に無い人の候補はその店の在籍者だけ', function () {
  at(2027, 1, 5, 14, 0);
  var r = okv(dev({ action: 'pView' }));
  assert.strictEqual(r.day, '2027-01-05');
  assert.deepStrictEqual(r.today.people.map(function (p) { return p.name; }), ['見本花子', '見本太郎', '見本一郎']);
  assert.deepStrictEqual(r.today.people[2].plan, { start: 1230, end: 1740, brk: { start: 1380, len: 60 } });
  assert.deepStrictEqual(r.others.map(function (p) { return p.name; }), ['見本桃子']);
  assert.ok(r.today.confirmed);
  assert.deepStrictEqual(r.tomorrow.people.map(function (p) { return p.name; }), ['見本花子']);
  var s = JSON.stringify(r);
  ['baseYen', 'fixedPremiumYen', '204800', 'monthly', 'part', 'NIPPO_IK'].forEach(function (w) { assert.ok(s.indexOf(w) < 0, w + ' が返っている'); });
});

/* ---------- 打刻 ---------- */

t('出勤：時刻はサーバーの時計。2回押すと止める。10分以内なら取り消せる', function () {
  at(2027, 1, 5, 14, 27);
  var r = okv(dev({ action: 'pPunch', staffId: 'ik02', kind: 'in' }));
  assert.deepStrictEqual(r.recorded, { kind: 'in', min: 867, day: '2027-01-05' });
  assert.ok(r.person.in.cancelable);
  var twice = dev({ action: 'pPunch', staffId: 'ik02', kind: 'in' });
  assert.strictEqual(twice.ok, false); assert.ok(/もう出勤を押しています（14:27）/.test(twice.error));
  at(2027, 1, 5, 14, 30);
  okv(dev({ action: 'pCancel', recordId: r.person.in.id }));
  assert.strictEqual(dev({ action: 'pCancel', recordId: r.person.in.id }).ok, false);
  okv(dev({ action: 'pPunch', staffId: 'ik02', kind: 'in' }));
  at(2027, 1, 5, 14, 41);
  var v = okv(dev({ action: 'pView' }));
  var kusano = v.today.people.filter(function (p) { return p.staffId === 'ik02'; })[0];
  assert.strictEqual(kusano.in.min, 870);
  assert.strictEqual(kusano.in.cancelable, false);   // 11分たったので取り消せない
  var late = dev({ action: 'pCancel', recordId: kusano.in.id });
  assert.ok(/10分を過ぎた/.test(late.error));
});

t('ほかの店の人・在籍していない人は押せない', function () {
  at(2027, 1, 5, 15, 0);
  assert.strictEqual(dev({ action: 'pPunch', staffId: 'sn01', kind: 'in' }).ok, false);
  assert.strictEqual(dev({ action: 'pPunch', staffId: 'ik09', kind: 'in' }).ok, false);
});

t('出勤と退勤を押していく（予定に無い桃子さんも押せる。夜中の1時は前の日の25:00）', function () {
  at(2027, 1, 5, 20, 20); okv(dev({ action: 'pPunch', staffId: 'ik01', kind: 'in' }));
  at(2027, 1, 5, 21, 0); okv(dev({ action: 'pPunch', staffId: 'ik04', kind: 'in' }));
  at(2027, 1, 5, 23, 5); okv(dev({ action: 'pPunch', staffId: 'ik02', kind: 'out' }));
  at(2027, 1, 6, 1, 0);
  var r = okv(dev({ action: 'pPunch', staffId: 'ik04', kind: 'out' }));
  assert.deepStrictEqual(r.recorded, { kind: 'out', min: 1500, day: '2027-01-05' });
  okv(dev({ action: 'pMemo', day: '2027-01-05', staffId: 'ik04', text: '太郎さんの代わりに入りました' }));
});

/* ---------- 締め ---------- */

t('締め：出勤も退勤も押していない人がいると、来た／休みを選ぶまで止める', function () {
  at(2027, 1, 6, 5, 3);
  var r = dev({ action: 'pClose', day: '2027-01-05' });
  assert.strictEqual(r.code, 'blocked');
  assert.deepStrictEqual(r.names, ['見本太郎']);
  assert.strictEqual(cell(136, 11), '');   // まだ日報に何も書いていない
});

t('締め：日報に名前・予定・実績を書く。手で書いた違う値は上書きせず知らせる', function () {
  at(2027, 1, 6, 5, 3);
  var r = okv(dev({ action: 'pClose', day: '2027-01-05', attend: { ik03: 'absent' } }));
  assert.ok(r.nippo.ok, JSON.stringify(r.nippo));
  // 一郎さん：手で書いた行（135）を使う。予定 20:30〜29:00、実績は予定の時刻（20:20 の打刻でも 20:30）、終わりは手の 29:15 のまま
  assert.deepStrictEqual([mins(cell(135, 17)), mins(cell(135, 20)), mins(cell(135, 22)), mins(cell(135, 25))], [1230, 1740, 1230, 1755]);
  assert.strictEqual(cell(135, 11), '見本 一郎');
  assert.deepStrictEqual(r.nippo.conflicts.map(function (c) { return c.name + ' ' + c.col + ' ' + c.cur + '→' + c.want; }), ['見本一郎 実績の終わり 29:15→29:00']);
  // 花子さん：空いている次の行（136）
  assert.deepStrictEqual([cell(136, 11), mins(cell(136, 22)), mins(cell(136, 25))], ['見本花子', 870, 1380]);
  // 桃子さん：予定が無いので打刻の時刻、出勤予定の欄は空のまま
  assert.deepStrictEqual([cell(137, 11), cell(137, 17), mins(cell(137, 22)), mins(cell(137, 25))], ['見本桃子', '', 1260, 1500]);
  // 太郎さん（休み）：行を取らない
  assert.strictEqual(cell(138, 11), '');
  // 記録：一郎さんの「締めで退勤」は予定の終わり 29:00、押した時刻（05:03）も残る
  var ev = rows('打刻').filter(function (x) { return x[5] === '締めで退勤'; });
  assert.strictEqual(ev.length, 1);
  assert.deepStrictEqual([ev[0][4], ev[0][6], ev[0][1]], ['ik01', 1740, new Date(NOW).toISOString()]);
  assert.ok(rows('打刻').some(function (x) { return x[5] === '休み' && x[4] === 'ik03'; }));
  var close = rows('打刻').filter(function (x) { return x[5] === '締め'; });
  assert.strictEqual(close.length, 1); assert.strictEqual(close[0][8], 'ok');
  assert.ok(rows('日報の書き込み').length >= 10);
});

t('もう一度締めても同じ値は書き直さない（違う所の知らせは残る）', function () {
  at(2027, 1, 6, 5, 10);
  var before = rows('日報の書き込み').length;
  var r = okv(dev({ action: 'pClose', day: '2027-01-05' }));
  assert.strictEqual(r.nippo.writes, 0);
  assert.strictEqual(r.nippo.conflicts.length, 1);
  assert.strictEqual(rows('日報の書き込み').length, before);
});

t('打刻の記録は消えない（取り消しも新しい行）', function () {
  var kinds = rows('打刻').map(function (x) { return x[5]; });
  assert.strictEqual(kinds.filter(function (k) { return k === '取り消し'; }).length, 1);
  assert.strictEqual(kinds.filter(function (k) { return k === '出勤'; }).length, 4);   // 花子さんの取り消した1回を含む
});

/* ---------- 直す（シフト作成画面の鍵） ---------- */

t('直し：名前と理由が要る。打刻の鍵では直せない', function () {
  at(2027, 1, 6, 15, 0);
  assert.ok(/名前/.test(admin({ action: 'punchFix', day: '2027-01-05', staffId: 'ik01', mode: 'punch', reason: 'x' }).error));
  assert.ok(/空/.test(admin({ action: 'punchFix', day: '2027-01-05', staffId: 'ik01', mode: 'punch', by: '店長', reason: ' ' }).error));
  assert.strictEqual(dev({ action: 'punchFix', day: '2027-01-05', staffId: 'ik01', mode: 'punch', by: '店長', reason: 'x' }).ok, false);
  assert.ok(/まだ来ていない/.test(admin({ action: 'punchFix', day: '2027-01-09', staffId: 'ik02', mode: 'plan', by: '店長', reason: 'x' }).error));
});

t('直し（打刻どおり）：締めたあとならその人の行だけ日報を書き直す。手で書いた所は「上書きする」を選んだときだけ', function () {
  at(2027, 1, 6, 15, 0);
  var r = okv(admin({ action: 'punchFix', day: '2027-01-05', staffId: 'ik01', mode: 'punch', by: '店長', reason: '20:20 から仕込みをした' }));
  assert.strictEqual(mins(cell(135, 22)), 1220);   // 20:20
  assert.strictEqual(mins(cell(135, 25)), 1755);   // 手の 29:15 は残る
  assert.strictEqual(r.nippo.conflicts.length, 1);
  var f = okv(admin({ action: 'punchNippo', day: '2027-01-05', staffId: 'ik01', by: '店長', force: true }));
  assert.strictEqual(f.nippo.conflicts.length, 0);
  assert.strictEqual(mins(cell(135, 25)), 1740);
});

t('直し（予定どおり）：休みにした太郎さんを来たことにすると、日報に行が増える', function () {
  at(2027, 1, 6, 15, 5);
  okv(admin({ action: 'punchFix', day: '2027-01-05', staffId: 'ik03', mode: 'plan', by: '店長', reason: '休みと押し間違い' }));
  assert.deepStrictEqual([cell(138, 11), mins(cell(138, 22)), mins(cell(138, 25))], ['見本太郎', 1140, 1380]);
});

t('直し（休み）：この仕組みが書いた所だけ消す', function () {
  at(2027, 1, 6, 15, 10);
  okv(admin({ action: 'punchFix', day: '2027-01-05', staffId: 'ik03', mode: 'absent', by: '店長', reason: 'やはり休み' }));
  assert.deepStrictEqual([cell(138, 11), cell(138, 22), cell(138, 25)], ['', '', '']);
});

t('一覧：期間の今日までの日、締めの状態、直しの理由と直した人が出る', function () {
  at(2027, 1, 6, 15, 20);
  var r = okv(admin({ action: 'punchList', period: '2027-01-1' }));
  assert.deepStrictEqual(r.days.map(function (d) { return d.day; }).slice(-2), ['2027-01-05', '2027-01-06']);
  var d5 = r.days.filter(function (d) { return d.day === '2027-01-05'; })[0];
  assert.ok(d5.close.ok);
  var nishi = d5.people.filter(function (p) { return p.staffId === 'ik01'; })[0];
  assert.deepStrictEqual([nishi.fix.mode, nishi.fix.by, nishi.fix.reason], ['punch', '店長', '20:20 から仕込みをした']);
  var ara = d5.people.filter(function (p) { return p.staffId === 'ik04'; })[0];
  assert.deepStrictEqual(ara.memos.map(function (m) { return m.text; }), ['太郎さんの代わりに入りました']);
});

/* ---------- 書けないとき ---------- */

t('日報の日付が合わないときは書かない（打刻は残り、前の日の締めが要ると出る）', function () {
  NIK.getRange(1 + 30 * 6, 3).setValue('1月8日');   // 1/7 の見出しを壊す
  at(2027, 1, 7, 14, 25); okv(dev({ action: 'pPunch', staffId: 'ik02', kind: 'in' }));
  at(2027, 1, 7, 23, 2); okv(dev({ action: 'pPunch', staffId: 'ik02', kind: 'out' }));
  at(2027, 1, 8, 5, 0);
  var r = okv(dev({ action: 'pClose', day: '2027-01-07' }));
  assert.strictEqual(r.nippo.ok, false);
  assert.ok(/合わないため、書くのを止めました/.test(r.nippo.error));
  assert.strictEqual(NIK.getRange(1 + 30 * 6 + 14, 11).getValue(), '');
  at(2027, 1, 8, 14, 0);
  var v = okv(dev({ action: 'pView' }));
  assert.strictEqual(v.prev.day, '2027-01-07');
  assert.strictEqual(v.prev.close.ok, false);
  NIK.getRange(1 + 30 * 6, 3).setValue('1月7日');
});

t('日報に月のタブが無いとき：打刻は残し、タブができたら入れ直せる', function () {
  at(2027, 1, 5, 23, 31); okv(dev({ action: 'pPunch', staffId: 'sn01', kind: 'in' }, 'sannomiya'));
  at(2027, 1, 6, 5, 1);
  var r = okv(dev({ action: 'pClose', day: '2027-01-05' }, 'sannomiya'));
  assert.ok(/「2027\.1月」のタブがありません/.test(r.nippo.error));
  var sn = F.external.NIPPO_SN, sh = sn.insertSheet('2027.1月');
  sh.displayFn = NIK.displayFn;
  sh.getRange(121, 3).setValue('1月5日');
  at(2027, 1, 6, 15, 0);
  var again = okv(call({ k: KEY, store: 'sannomiya', action: 'punchNippo', day: '2027-01-05', by: '店長' }));
  assert.ok(again.nippo.ok);
  assert.deepStrictEqual([sh.getRange(135, 11).getValue(), Math.round(sh.getRange(135, 22).getValue() * 1440)], ['見本三宮', 1410]);
});

t('締めを押した時刻が予定の終わりより遅い人は一覧に印。管理画面から締めた日は印にしない', function () {
  // 1/6：花子さん（14:30〜23:00）が出勤だけ押して、店の端末で 29:40 に締めた
  at(2027, 1, 6, 14, 28); okv(dev({ action: 'pPunch', staffId: 'ik02', kind: 'in' }));
  at(2027, 1, 7, 5, 40); okv(dev({ action: 'pClose', day: '2027-01-06' }));
  // 1/9：太郎さん（19:00〜23:00）が出勤だけ押して、管理画面から締めた
  ctx.replaceRows_('シフト', ctx.readRows_('シフト').concat([fin('ikebukuro', '2027-01-09', 'ik03', 1140, 1380)]));
  at(2027, 1, 9, 19, 0); okv(dev({ action: 'pPunch', staffId: 'ik03', kind: 'in' }));
  at(2027, 1, 10, 5, 40); okv(admin({ action: 'punchClose', day: '2027-01-09', by: '店長' }));
  at(2027, 1, 10, 15, 0);
  var r = okv(admin({ action: 'punchList', period: '2027-01-1' }));
  function person(day, id) { return r.days.filter(function (d) { return d.day === day; })[0].people.filter(function (p) { return p.staffId === id; })[0]; }
  var h = person('2027-01-06', 'ik02');
  assert.strictEqual(h.act.end, 1380);   // 日報に入るのは予定の終わりのまま
  assert.ok(h.act.flags.some(function (f) { return /締めを押したのは 29:40/.test(f); }), JSON.stringify(h.act.flags));
  var tr = person('2027-01-09', 'ik03');
  assert.strictEqual(tr.closeout.route, '管理画面');
  assert.ok(!tr.act.flags.some(function (f) { return /締めを押したのは/.test(f); }), JSON.stringify(tr.act.flags));
});

t('日報の途中で書けなかったとき：書けた分は控えに残し、締めは「入れられませんでした」になる', function () {
  // 1/12：花子さん（予定なし）が出勤・退勤。日報の V 列（実績の始め）だけ書けないようにする
  var sh = F.external.NIPPO_IK.getSheetByName('2027.1月');
  var orig = sh.getRange;
  sh.getRange = function (r, c) { var rg = orig.apply(sh, arguments); if (c === 22 && r >= 345 && r <= 350) rg.setValue = function () { throw new Error('protected'); }; return rg; };
  at(2027, 1, 12, 15, 0); okv(dev({ action: 'pPunch', staffId: 'ik02', kind: 'in' }));
  at(2027, 1, 12, 21, 0); okv(dev({ action: 'pPunch', staffId: 'ik02', kind: 'out' }));
  var before = rows('日報の書き込み').length;
  at(2027, 1, 13, 5, 0);
  var r = okv(dev({ action: 'pClose', day: '2027-01-12' }));
  sh.getRange = orig;
  assert.strictEqual(r.nippo.ok, false);
  assert.ok(/345行目に書けませんでした/.test(r.nippo.error), r.nippo.error);
  var added = rows('日報の書き込み').slice(before);
  assert.deepStrictEqual(added.map(function (x) { return x[5]; }), ['K']);   // 名前だけ書けた
  assert.strictEqual(cell(345, 11), '見本花子');
  // 直ったら入れ直せる（名前は控えのとおりこの仕組みの値なので、ぶつからない）
  at(2027, 1, 13, 15, 0);
  var again = okv(admin({ action: 'punchNippo', day: '2027-01-12', by: '店長' }));
  assert.ok(again.nippo.ok); assert.strictEqual(again.nippo.conflicts.length, 0);
  assert.strictEqual(mins(cell(345, 22)), 900);
});

t('日報の名前の選択肢に無い人は書かずに知らせる（ほかの人は書く）', function () {
  var rule = { getAllowInvalid: function () { return false; }, getCriteriaType: function () { return 'VALUE_IN_LIST'; },
    getCriteriaValues: function () { return [['見本一郎', '見本花子', '見本太郎'], true]; } };
  NIK.dvFn = function (r, c) { return c === 11 ? rule : null; };
  at(2027, 1, 14, 15, 0); okv(dev({ action: 'pPunch', staffId: 'ik02', kind: 'in' })); okv(dev({ action: 'pPunch', staffId: 'ik04', kind: 'in' }));
  at(2027, 1, 14, 21, 0); okv(dev({ action: 'pPunch', staffId: 'ik02', kind: 'out' })); okv(dev({ action: 'pPunch', staffId: 'ik04', kind: 'out' }));
  at(2027, 1, 15, 5, 0);
  var r = okv(dev({ action: 'pClose', day: '2027-01-14' }));
  NIK.dvFn = null;
  assert.ok(r.nippo.ok, JSON.stringify(r.nippo));
  assert.deepStrictEqual(r.nippo.badName, ['見本桃子']);
  var first = 1 + 30 * 13 + 14;
  assert.deepStrictEqual([cell(first, 11), cell(first + 1, 11)], ['見本花子', '']);
  var close = rows('打刻').filter(function (x) { return x[5] === '締め'; }).pop();
  assert.ok(/日報の名前の選択肢に無い 見本桃子/.test(close[11]), close[11]);
});

t('端末から締められるのは今日と前の日だけ', function () {
  at(2027, 1, 8, 14, 0);
  assert.ok(/今日か前の日/.test(dev({ action: 'pClose', day: '2027-01-05' }).error));
  assert.ok(/今日か前の日/.test(dev({ action: 'pMemo', day: '2027-01-05', staffId: 'ik02', text: 'x' }).error));
});

t('gas/punch-rules.js は web/punch-rules.js と同じ', function () {
  var a = fs.readFileSync(path.join(__dirname, '..', 'web', 'punch-rules.js'));
  var b = fs.readFileSync(path.join(__dirname, '..', 'gas', 'punch-rules.js'));
  assert.ok(a.equals(b));
});

console.log(passed + ' passed');
