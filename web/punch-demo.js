/*
 * OAK 打刻の見本（punch.html?demo=1 のときだけ使う）
 *  ・サーバーに送らない。押してよいか・何時まで数えるかの決まりは punch-rules.js（本物と同じ）
 *  ・時刻は一番下の「見本の時刻を変える」で切り替える。先へ進めると、触っていない人は時間どおりに出勤・休憩したことにする
 */
(function () {
  'use strict';
  var P = window.OakPunch;
  var STAFF = [{ id: 'd1', name: '見本 早番' }, { id: 'd2', name: '見本 中番' }, { id: 'd3', name: '見本 通し' }, { id: 'd5', name: '見本 遅番' }, { id: 'd4', name: '見本 予定外' }];
  var PLANS = {
    d1: { start: 870, end: 1380, brk: { start: 1140, len: 60 } },
    d2: { start: 1140, end: 1410, brk: null },
    d3: { start: 1230, end: 1740, brk: { start: 1380, len: 60 } },
    d5: { start: 1410, end: 1740, brk: null }
  };
  var SCENES = [
    { label: '早く来た', at: 1125 }, { label: '遅刻した', at: 1152 }, { label: '早く上がる', at: 1350 },
    { label: '遅く上がる', at: 1752 }, { label: '上限を過ぎた', at: 1790 }, { label: '締め忘れた次の日', at: 840, next: true }
  ];
  var H, day0, events, closes, scene, n = 0;

  function el(id) { return document.getElementById(id); }
  function fail(msg, code) { return Promise.reject(Object.assign(new Error(msg), { code: code || 'bad' })); }
  function add(day, staffId, kind, extra) {
    var e = { id: 'x' + (++n), at: new Date(H.nowMs()).toISOString(), day: day, staffId: staffId, kind: kind, route: '打刻端末' };
    Object.keys(extra || {}).forEach(function (k) { e[k] = extra[k]; });
    events.push(e);
    return e;
  }
  function sumOf(day, id) { return P.summarizeEvents(events.filter(function (e) { return e.day === day && e.staffId === id; })); }

  /* ---------- 時刻を切り替える ---------- */
  function setTime(min, next) {
    var now = P.businessNow(Date.now()), day = next ? P.addDays(day0, 1) : day0;
    var days = Math.round((Date.parse(day + 'T00:00:00Z') - Date.parse(now.day + 'T00:00:00Z')) / 86400000);
    H.setShift((days * 1440 + min - now.min) * 60000);
    var iso = new Date(H.nowMs()).toISOString();
    events = events.filter(function (e) { return e.at <= iso; });          // 前に戻したら、先の記録は無かったことにする
    Object.keys(closes).forEach(function (d) { if (closes[d].at > iso) delete closes[d]; });
    Object.keys(PLANS).forEach(function (id) {
      var pl = PLANS[id], sm = sumOf(day0, id);
      if (!next && min < pl.start + 15) return;
      if (!sm.in && !sm.out && !sm.attend) {
        var ago = ((next ? 1440 : 0) + min - (pl.start - 4)) * 60000;
        add(day0, id, 'in', { min: pl.start - 4, mode: 'fromPlan', text: '', at: new Date(H.nowMs() - ago).toISOString() });
        sm = sumOf(day0, id);
      }
      // 休憩も、触っていない人は予定どおりに押したことにする
      [['rest', pl.brk && pl.brk.start], ['back', pl.brk && pl.brk.start + pl.brk.len]].forEach(function (x) {
        if (!pl.brk || (!next && min < x[1])) return;
        var s2 = sumOf(day0, id);
        if (P.breakGate(x[0], x[1], pl, s2) || (x[0] === 'rest' && s2.breaks.length)) return;
        add(day0, id, x[0], { min: x[1], at: new Date(H.nowMs() - ((next ? 1440 : 0) + min - x[1]) * 60000).toISOString() });
      });
    });
  }
  function show(i) {
    scene = i; setTime(SCENES[i].at, SCENES[i].next); drawFoot();
    return H.reload().then(function () { el('yesterdayBox').open = !!SCENES[i].next; window.scrollTo(0, 0); });
  }
  function reset() { events = []; closes = {}; return show(0); }

  function drawFoot() {
    var b = el('demoFoot');
    if (!b) {
      b = document.createElement('details'); b.id = 'demoFoot'; b.className = 'demo-foot';
      b.innerHTML = '<summary>見本の時刻を変える（お店の画面には出ません）</summary><div></div>';
      el('app').appendChild(b);
      b.addEventListener('click', function (e) {
        var t = e.target.closest('button'); if (!t) return;
        if (t.dataset.scene) show(+t.dataset.scene); else reset();
      });
    }
    b.querySelector('div').innerHTML = SCENES.map(function (s, i) {
      return '<button type="button" data-scene="' + i + '"' + (i === scene ? ' class="on" aria-pressed="true"' : '') + '>' + (s.next ? '翌日 ' : '') + P.fmtTime(s.at) + ' ' + s.label + '</button>';
    }).join('') + '<button type="button">最初からやり直す</button>';
  }

  /* ---------- 画面に返す中身（本物の返事と同じ形） ---------- */
  function person(day, id) {
    var sm = sumOf(day, id), plan = PLANS[id] || null, a = P.actual(plan, sm);
    function pt(e) { return e ? { id: e.id, min: e.min, cancelable: H.nowMs() - Date.parse(e.at) < P.CANCEL_MIN * 60000 } : null; }
    return { staffId: id, name: STAFF.filter(function (x) { return x.id === id; })[0].name, plan: plan, auto: plan ? P.autoInfo(plan, sm.in) : null,
      in: pt(sm.in), out: pt(sm.out), breaks: sm.breaks.map(function (b) { return { start: pt(b.start), end: pt(b.end) }; }), closeout: sm.closeout ? { min: sm.closeout.min } : null, attend: sm.attend ? sm.attend.kind : null, fixed: false,
      memos: sm.memos.map(function (m) { return m.text; }), act: { state: a.state, start: a.start, end: a.end, flags: a.flags } };
  }
  function people(day) {
    return STAFF.map(function (s) { return person(day, s.id); }).filter(function (p) { return p.plan || p.act.state !== 'none' || p.memos.length; })
      .sort(function (a, b) { return (a.plan ? a.plan.start : 9999) - (b.plan ? b.plan.start : 9999); });
  }
  function closeOf(day) {
    var c = closes[day];
    return c ? { at: c.at, ok: true, text: c.text, afterClose: events.some(function (e) { return e.day === day && e.kind !== 'memo' && e.at > c.at; }) } : null;
  }
  function noPunch(p) { return p.plan && !p.in && !p.out && !p.closeout && !p.attend; }

  var api = {
    pView: function () {
      var now = P.businessNow(H.nowMs()), y = P.addDays(now.day, -1), ppl = people(now.day), prev = null, yp;
      if (y === day0) {
        yp = people(y); var c = closeOf(y);
        if (!c || c.afterClose || yp.some(noPunch)) prev = { day: y, confirmed: true, close: c, people: yp };
      }
      return Promise.resolve({
        store: 'ikebukuro', label: '池袋（見本）', day: now.day, nowMin: now.min,
        today: { day: now.day, confirmed: true, close: closeOf(now.day), people: ppl }, prev: prev,
        yesterday: { day: y, people: yp ? yp.map(function (p) { return { staffId: p.staffId, name: p.name, state: p.act.state, start: p.act.start, end: p.act.end }; })
          : [{ staffId: 'd2', name: '見本 中番', state: 'work', start: 1140, end: 1410 }] },
        others: STAFF.filter(function (s) { return !ppl.some(function (p) { return p.staffId === s.id; }); }),
        tomorrow: { day: P.addDays(now.day, 1), confirmed: true, people: Object.keys(PLANS).map(function (id) { return { name: person(now.day, id).name, plan: PLANS[id] }; }).sort(function (a, b) { return a.plan.start - b.plan.start; }) }
      });
    },
    pPunch: function (p) {
      var now = P.businessNow(H.nowMs()), sm = sumOf(now.day, p.staffId);
      if (p.kind === 'in' && sm.in) return fail('もう出勤を押しています（' + P.fmtTime(sm.in.min) + '）。');
      if (p.kind === 'out' && sm.out) return fail('もう退勤を押しています。');
      if (p.kind === 'rest' || p.kind === 'back') {
        var ng = P.breakGate(p.kind, now.min, PLANS[p.staffId] || null, sm);
        if (ng) return fail(ng);
        add(now.day, p.staffId, p.kind, { min: now.min });
        return Promise.resolve({ recorded: { kind: p.kind, min: now.min, day: now.day }, person: person(now.day, p.staffId) });
      }
      var g = P.gate(p.kind, now.min, PLANS[p.staffId] || null, sm, p, true);
      if (g.error) return fail(g.error, g.code);
      add(now.day, p.staffId, p.kind, { min: now.min, mode: g.mode, text: g.text });
      return Promise.resolve({ recorded: { kind: p.kind, min: now.min, day: now.day }, person: person(now.day, p.staffId) });
    },
    pCancel: function (p) {
      var t = events.filter(function (e) { return e.id === p.recordId; })[0];
      add(t.day, t.staffId, 'cancel', { ref: t.id });
      return Promise.resolve({ cancelled: t.id });
    },
    pMemo: function (p) { add(p.day, p.staffId, 'memo', { text: p.text }); return Promise.resolve({ saved: true }); },
    pClose: function (p) {
      Object.keys(p.attend || {}).forEach(function (id) { add(p.day, id, p.attend[id]); });
      people(p.day).forEach(function (x) { if (x.plan && x.in && !x.out && !x.closeout) add(p.day, x.staffId, 'closeout', { min: x.auto.end, route: p.auto ? '自動' : '打刻端末' }); });
      var ppl = people(p.day), w = ppl.filter(function (x) { return x.act.state === 'work'; }).length;
      closes[p.day] = { at: new Date(H.nowMs()).toISOString(), text: '日報に ' + w + '人' };
      return Promise.resolve({ day: p.day, nippo: { ok: true, people: w, writes: 0, conflicts: [], noRoom: [], badName: [],
        pending: ppl.filter(function (x) { return x.act.state === 'pending'; }).map(function (x) { return x.name; }), partial: [] } });
    }
  };

  window.OakPunchDemo = {
    // h: { nowMs, at（分か null）, setShift(ms), reload() }
    start: function (h) {
      H = h; day0 = P.businessNow(Date.now()).day; events = []; closes = {}; scene = h.at === null ? 0 : -1;
      setTime(h.at === null ? SCENES[0].at : h.at, false); drawFoot();
      return api;
    }
  };
})();
