/*
 * 「打刻・実績」の見本（tools/build-fix-demo.py で作る1枚のページだけで使う。本物の画面では読み込まない）
 *  ・サーバーに送らない。開き直すと元に戻る。名前も時刻も作り物
 *  ・日報に入る時刻と印の決まりは punch-rules.js、画面は app.js（どちらも本物と同じ）
 */
(function () {
  'use strict';
  var P = window.OakPunch, R = window.OakRules, A = window.OakApi;
  var FIXER = window.OAK_FIX_DEMO_FIXER || '見本 直す人', PERIOD = '2027-01-1', can = true, n = 0;
  function jst(day, min) { return new Date(Date.parse(day + 'T00:00:00Z') + (min - 540) * 60000).toISOString(); }
  var NOW = jst('2027-01-08', 960), TODAY = '2027-01-08';   // 1/8（金）16:00 に開いたことにする

  var STAFF = [
    { id: 'd1', store: 'ikebukuro', name: '見本 早番' }, { id: 'd2', store: 'ikebukuro', name: '見本 中番' },
    { id: 'd3', store: 'ikebukuro', name: '見本 通し' }, { id: 'd4', store: 'ikebukuro', name: '見本 遅番' },
    { id: 'e1', store: 'sannomiya', name: '三宮見本 中番' }, { id: 'e2', store: 'sannomiya', name: '三宮見本 遅番' }
  ].map(function (p, i) { return Object.assign({ sheetName: p.name, kind: 'part', allowOvertime: false, order: i + 1, active: true }, p); });
  var PLANS = {
    d1: { start: 870, end: 1380, brk: { start: 1140, len: 60 } }, d2: { start: 1140, end: 1410, brk: null },
    d3: { start: 1230, end: 1740, brk: { start: 1380, len: 60 } }, d4: { start: 1410, end: 1740, brk: null },
    e1: { start: 1140, end: 1410, brk: null }, e2: { start: 1410, end: 1740, brk: null }
  };
  var WORK = {                                            // その日に入っている人
    '2027-01-04': ['d1', 'd2', 'd3', 'e1', 'e2'], '2027-01-05': ['d1', 'd2', 'd3', 'e1', 'e2'], '2027-01-06': ['d1', 'd2', 'd3', 'e1'],
    '2027-01-07': ['d1', 'd2', 'd3', 'd4', 'e1', 'e2'], '2027-01-08': ['d1', 'd2', 'd3', 'e1', 'e2'],
    '2027-01-09': ['d1', 'd2', 'd3', 'd4', 'e1', 'e2'], '2027-01-10': ['d1', 'd2', 'd3', 'e1', 'e2']
  };
  function storeOf(id) { return STAFF.filter(function (s) { return s.id === id; })[0].store; }

  /* ---------- 打刻の記録 ---------- */
  var events = [], closes = {}, hand = {};
  function add(day, id, kind, min, o) {
    events.push(Object.assign({ id: 'v' + (++n), day: day, staffId: id, kind: kind, min: min, end: null, route: '打刻端末', by: '', text: '', at: jst(day, min === null ? 1200 : min) }, o || {}));
  }
  function punch(day, id, o) {                            // o に書いた所だけ、時間どおりと変える
    var pl = PLANS[id]; o = o || {};
    add(day, id, 'in', o.in === undefined ? pl.start - 4 : o.in, { text: o.inWhy || '' });
    if (pl.brk && o.rest !== false) { add(day, id, 'rest', o.rest || pl.brk.start); add(day, id, 'back', o.back || pl.brk.start + pl.brk.len); }
    if (o.out) add(day, id, 'out', o.out, { text: o.outWhy || '' });
    if (o.memo) add(day, id, 'memo', null, { text: o.memo, at: jst(day, o.memoAt) });
  }
  function close(day, store, min, o) {
    WORK[day].forEach(function (id) {
      if (storeOf(id) !== store) return;
      if (!P.summarizeEvents(of(day, id)).out) add(day, id, 'closeout', PLANS[id].end, { day: day, at: jst(day, min), route: (o || {}).route || '打刻端末' });
    });
    closes[day + '|' + store] = Object.assign({ at: jst(day, min), route: '打刻端末', ok: true, text: '' }, o || {});
  }
  function of(day, id) { return events.filter(function (e) { return e.day === day && e.staffId === id; }); }

  punch('2027-01-04', 'd1'); punch('2027-01-04', 'd2'); punch('2027-01-04', 'd3'); close('2027-01-04', 'ikebukuro', 1744);
  punch('2027-01-05', 'd1', { in: 892, memo: '14:30 に来ていました。出勤を押し忘れました。', memoAt: 894 });
  punch('2027-01-05', 'd2'); punch('2027-01-05', 'd3'); close('2027-01-05', 'ikebukuro', 1744);
  events.push({ id: 'fx1', at: jst('2027-01-06', 990), day: '2027-01-05', staffId: 'd1', kind: 'fix', min: null, end: null, mode: 'plan', route: '管理画面', by: FIXER, text: '14:30 に来ていたのを確かめた' });
  punch('2027-01-06', 'd1', { rest: false }); punch('2027-01-06', 'd2', { out: 1350 });
  punch('2027-01-06', 'd3'); close('2027-01-06', 'ikebukuro', 1744);
  hand['2027-01-06|d3|Y'] = 1755;                         // 日報に手で 29:15 と書いてある
  add('2027-01-06', 'd3', 'memo', null, { text: 'お客さんが残っていて 29:20 まで片付けました。', at: jst('2027-01-06', 2200) });
  punch('2027-01-07', 'd1'); punch('2027-01-07', 'd2', { in: 1152, inWhy: '電車が遅れた' });
  punch('2027-01-07', 'd3', { out: 1790, outWhy: 'お客さんが残っていた', memo: '29:50 まで締め作業をしました。', memoAt: 1791 }); punch('2027-01-07', 'd4');
  close('2027-01-07', 'ikebukuro', 1742);                 // d3 は締めのあとに押した
  punch('2027-01-08', 'd1', { in: 855, inWhy: '仕込み・開店の準備', rest: false });

  ['2027-01-04', '2027-01-05', '2027-01-06'].forEach(function (d) { punch(d, 'e1'); if (WORK[d].indexOf('e2') >= 0) punch(d, 'e2'); close(d, 'sannomiya', 1743); });
  punch('2027-01-07', 'e1'); punch('2027-01-07', 'e2', { out: 1760, outWhy: 'お客さんが残っていた' }); close('2027-01-07', 'sannomiya', 1761);

  /* ---------- 画面に返す中身（本物の返事と同じ形） ---------- */
  function person(day, id) {
    var pl = (WORK[day] || []).indexOf(id) >= 0 ? PLANS[id] : null, sm = P.summarizeEvents(of(day, id)), a = P.actual(pl, sm), f = sm.fix;
    function pt(e) { return e ? { min: e.min, at: e.at, route: e.route, by: e.by } : null; }
    return { staffId: id, name: STAFF.filter(function (s) { return s.id === id; })[0].name, plan: pl, in: pt(sm.in), out: pt(sm.out), closeout: pt(sm.closeout),
      breaks: sm.breaks.map(function (b) { return { start: b.start.min, end: b.end ? b.end.min : null }; }), attend: null,
      fix: f ? { mode: f.mode, start: f.min, end: f.end, reason: f.text, by: f.by, at: f.at } : null, memos: sm.memos,
      act: { state: a.state, start: a.start, end: a.end, src: a.src, flags: a.flags.map(function (g) { return g.text; }) } };
  }
  function dayOf(day, store) {
    var c = closes[day + '|' + store], ids = (WORK[day] || []).filter(function (id) { return storeOf(id) === store; });
    var after = !!c && events.some(function (e) { return e.day === day && ids.indexOf(e.staffId) >= 0 && ['in', 'out', 'rest', 'back'].indexOf(e.kind) >= 0 && e.at > c.at && !of(day, e.staffId).some(function (x) { return x.kind === 'fix' && x.at >= e.at; }); });
    return { day: day, confirmed: true, close: c ? Object.assign({}, c, { afterClose: after }) : null, people: ids.map(function (id) { return person(day, id); }) };
  }
  // 日報に入れる。手で書いてある値と違う所は、上書きを選んだときだけ変える
  function nippo(day, store, only, force) {
    var conflicts = [], ppl = dayOf(day, store).people;
    ppl.forEach(function (p) {
      if (only && p.staffId !== only) return;
      [['V', 'start', '実績の始め'], ['Y', 'end', '実績の終わり']].forEach(function (c) {
        var k = day + '|' + p.staffId + '|' + c[0], cur = hand[k], want = p.act[c[1]];
        if (cur === undefined || cur === want) return;
        if (force) delete hand[k]; else conflicts.push({ staffId: p.staffId, name: p.name, col: c[2], cur: P.fmtTime(cur), want: want === null ? '（空）' : P.fmtTime(want) });
      });
    });
    return { ok: true, people: only ? 1 : ppl.length, writes: 0, conflicts: conflicts, noRoom: [], badName: [], pending: [], partial: [] };
  }
  function deny() { var e = new Error('打刻を直せるのは ' + FIXER + ' さんだけです。'); e.code = 'fixer'; return Promise.reject(e); }

  var mem = {}, key = 'oakFixDemo';
  var shifts = [];
  Object.keys(WORK).forEach(function (d) { WORK[d].forEach(function (id) { var p = PLANS[id]; shifts.push({ staffId: id, date: d, start: p.start, end: p.end, brk: p.brk ? { start: p.brk.start, len: p.brk.len } : null, brkManual: false, note: '' }); }); });
  function fin(store) { return shifts.filter(function (s) { return storeOf(s.staffId) === store; }); }
  function info(store) { return { store: store, period: PERIOD, status: 'final', rev: 1, confirmedAt: jst('2026-12-29', 1200), overrides: {}, hopeTab: '' }; }
  var db = { staff: STAFF, drafts: shifts, finals: {}, periods: {}, hopes: {}, nextStaffId: 9 };
  ['ikebukuro', 'sannomiya'].forEach(function (s) { db.finals[s + '|' + PERIOD] = fin(s); db.periods[s + '|' + PERIOD] = info(s); });
  mem[key] = JSON.stringify(db);
  var api = new A.LocalApi({ dbKey: key, rules: R, now: Date.parse(NOW), storage: { getItem: function (k) { return mem[k] === undefined ? null : mem[k]; }, setItem: function (k, v) { mem[k] = v; } } });

  api.punchList = function (p) {
    var days = R.periodDates(p.period).filter(function (d) { return d <= TODAY; }).map(function (d) { return dayOf(d, p.store); });
    return Promise.resolve(JSON.parse(JSON.stringify({ today: TODAY, days: days, fixer: { name: FIXER, can: can } })));
  };
  api.punchFix = function (p) {
    if (!can) return deny();
    events.push({ id: 'v' + (++n), at: new Date(Date.parse(NOW) + n * 1000).toISOString(), day: p.day, staffId: p.staffId, kind: 'fix', mode: p.mode, min: p.mode === 'manual' ? p.start : null, end: p.mode === 'manual' ? p.end : null, route: '管理画面', by: FIXER, text: p.reason });
    return Promise.resolve({ person: person(p.day, p.staffId), nippo: closes[p.day + '|' + p.store] ? nippo(p.day, p.store, p.staffId, !!p.force) : null });
  };
  api.punchNippo = function (p) { return can ? Promise.resolve({ nippo: reclose(p, nippo(p.day, p.store, p.staffId, !!p.force)) }) : deny(); };
  api.punchClose = function (p) {
    if (!can) return deny();
    var miss = dayOf(p.day, p.store).people.filter(function (x) { return x.act.state === 'pending'; }).map(function (x) { return x.name; });
    if (miss.length) { var e = new Error('来たか休みかが決まっていない人がいます：' + miss.join('、')); e.code = 'blocked'; return Promise.reject(e); }
    close(p.day, p.store, 960, { route: '管理画面', at: NOW });
    return Promise.resolve({ day: p.day, nippo: reclose(p, nippo(p.day, p.store, null, false)) });
  };
  function reclose(p, r) { closes[p.day + '|' + p.store] = { at: new Date(Date.parse(NOW) + (++n) * 1000).toISOString(), route: '管理画面', ok: true, text: '' }; return r; }

  /* ---------- 見本だけの切り替え ---------- */
  function drawFoot() {
    var b = document.getElementById('fixDemoFoot');
    if (!b) {
      b = document.createElement('div'); b.id = 'fixDemoFoot';
      b.addEventListener('click', function (e) {
        var t = e.target.closest('button'); if (!t) return;
        can = t.dataset.can === '1'; drawFoot();
        var re = document.querySelector('#modal [data-act="pfReload"]'); (re || document.getElementById('btnPunch')).click();
      });
      document.body.appendChild(b);
    }
    b.innerHTML = '<span>見本の切り替え（本物には出ません）</span>' + [['1', FIXER + 'さんの画面'], ['0', 'ほかの人の画面']].map(function (x) {
      var on = (x[0] === '1') === can; return '<button type="button" data-can="' + x[0] + '"' + (on ? ' class="on" aria-pressed="true"' : ' aria-pressed="false"') + '>' + x[1] + '</button>';
    }).join('');
  }
  window.OakFixDemo = { api: api, period: PERIOD };
  drawFoot();
})();
