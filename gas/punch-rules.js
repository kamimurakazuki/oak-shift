/*
 * OAK シフト 打刻の決まり（画面と Apps Script と node の両方で使う）
 * 時刻は rules.js と同じく「営業日の0時からの分」。翌5:02 = 29*60+2 = 1742。
 *
 * 持ち主の決定（2026-12-24）
 *  ・打刻は店に置いた端末1台で押す。休憩は押さない（確定シフトの休憩のとおり）
 *  ・給与の時間は予定の時刻で数える。予定とずれたときは、直す人が理由を書けば打刻どおりにできる
 *  ・押し忘れは予定どおり。ただし出勤も退勤も押していない人は、締めの人が「来た／休み」を選ぶ
 *    （働いていない日を勤務として残さないため）
 *  ・締めの人がボタンを押すと日報に入る。まだ退勤を押していない人は予定の終わりで退勤にする
 *  ・直せるのはシフト作成画面のリンクを持つ人だけ。名前と理由を残す
 *  ・押した記録は消さない。取り消し・直しは新しい行を足す
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OakPunch = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DAY_START_MIN = 7 * 60;   // 朝7時より前は前の営業日
  var DIFF_MIN = 10;            // 予定とこれ以上ずれたら印を付ける
  var CANCEL_MIN = 10;          // 押してからこの分までは端末で取り消せる
  var MAX_MIN = 31 * 60;        // 時刻として受け付ける上限（31:00）

  var KIND = {
    in: '出勤', out: '退勤', closeout: '締めで退勤', cancel: '取り消し', memo: 'メモ',
    present: '来た', absent: '休み', fix: '直し', close: '締め'
  };
  var FIX_MODE = { plan: '予定どおり', punch: '打刻どおり', manual: '時刻を入れる', absent: '休み' };

  // 日報の列（1 始まり）。名前 K・出勤予定 Q〜T・シフト実績 V〜Y
  var NIPPO_COL = { K: 11, Q: 17, T: 20, V: 22, Y: 25 };
  var NIPPO_COLS = ['K', 'Q', 'T', 'V', 'Y'];
  var NIPPO_TIME = { Q: true, T: true, V: true, Y: true };

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function fmtTime(m) { var h = Math.floor(m / 60), mm = m % 60; return h + ':' + pad(mm); }
  function addDays(iso, n) {
    var p = iso.split('-'), d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }
  function isMin(v) { return typeof v === 'number' && isFinite(v) && v === Math.floor(v) && v >= 0 && v <= MAX_MIN; }

  // ミリ秒 → 日本時間の { date, min }
  function jstParts(ms) {
    var d = new Date(ms + 9 * 3600 * 1000);
    return {
      date: d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()),
      min: d.getUTCHours() * 60 + d.getUTCMinutes()
    };
  }

  // 今がどの営業日の何分か。朝7時より前は前の日の 24:00 以降として数える
  function businessNow(ms) {
    var j = jstParts(ms);
    if (j.min < DAY_START_MIN) return { day: addDays(j.date, -1), min: j.min + 1440 };
    return { day: j.date, min: j.min };
  }

  // 日報の表示の時刻（"29:00" "14:20"）→ 分。読めなければ null
  function parseHM(s) {
    var m = String(s === null || s === undefined ? '' : s).trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (!m || +m[2] >= 60) return null;
    return +m[1] * 60 + +m[2];
  }

  // 日報のセルを比べる形にそろえる。時刻の列は分の数字の文字列、名前は空白を取った文字列。空は ''
  function normCell(col, v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return NIPPO_TIME[col] ? String(Math.round(v)) : String(v);
    var s = String(v).trim();
    if (!s) return '';
    if (NIPPO_TIME[col]) { var m = parseHM(s); return m === null ? 'text:' + s : String(m); }
    return s.replace(/[\s\u3000]+/g, '');
  }

  /*
   * ある人のある営業日の記録をまとめる。
   * events: [{ id, at, kind, min, end, mode, by, text, ref, route }]（その人・その日だけ。at は ISO）
   * 返す形：{ in, out, closeout, attend, fix, memos: [], cancelled: {id: true} }
   *   in は最初の出勤、out は最後の退勤（取り消したものは除く）
   */
  function summarizeEvents(events) {
    var cancelled = {}, out = { in: null, out: null, closeout: null, attend: null, fix: null, memos: [], cancelled: cancelled };
    var list = (events || []).slice().sort(function (a, b) { return String(a.at).localeCompare(String(b.at)); });
    list.forEach(function (e) { if (e.kind === 'cancel' && e.ref) cancelled[e.ref] = true; });
    list.forEach(function (e) {
      if (cancelled[e.id]) return;
      if (e.kind === 'in') { if (!out.in) out.in = e; }
      else if (e.kind === 'out') out.out = e;
      else if (e.kind === 'closeout') out.closeout = e;
      else if (e.kind === 'present' || e.kind === 'absent') out.attend = e;
      else if (e.kind === 'fix') out.fix = e;
      else if (e.kind === 'memo' && e.text) out.memos.push({ at: e.at, text: e.text, by: e.by || '' });
    });
    return out;
  }

  // 分 → 「45分」「1時間5分」
  function fmtDiff(m) { var h = Math.floor(m / 60), mm = m % 60; return h ? h + '時間' + (mm ? mm + '分' : '') : mm + '分'; }

  function diffFlags(plan, sm, flags) {
    if (sm.in) {
      var d1 = sm.in.min - plan.start;
      if (d1 >= DIFF_MIN) flags.push({ key: 'lateIn', text: '予定より' + fmtDiff(d1) + '遅れて出勤（打刻 ' + fmtTime(sm.in.min) + '）' });
      else if (-d1 >= DIFF_MIN) flags.push({ key: 'earlyIn', text: '予定より' + fmtDiff(-d1) + '早く出勤（打刻 ' + fmtTime(sm.in.min) + '）' });
    }
    if (sm.out) {
      var d2 = sm.out.min - plan.end;
      if (d2 >= DIFF_MIN) flags.push({ key: 'lateOut', text: '予定より' + fmtDiff(d2) + '遅く退勤（打刻 ' + fmtTime(sm.out.min) + '）' });
      else if (-d2 >= DIFF_MIN) flags.push({ key: 'earlyOut', text: '予定より' + fmtDiff(-d2) + '早く退勤（打刻 ' + fmtTime(sm.out.min) + '）' });
    }
    // 締めで退勤にした人：締めを押した本当の時刻が予定の終わりより遅ければ印（締めまで働いていたなら、直す人が理由つきで直す）
    // 管理画面から締めた日や、次の日の昼などに締めた日は、押した時刻に意味が無いので印にしない
    var c = sm.closeout;
    if (!sm.out && c && c.route !== '管理画面' && c.day && c.at) {
      var ms = Date.parse(c.at);
      if (!isNaN(ms)) {
        var b = businessNow(ms);
        var days = Math.round((Date.parse(b.day + 'T00:00:00Z') - Date.parse(c.day + 'T00:00:00Z')) / 86400000);
        var pm = b.min + days * 1440, d3 = pm - plan.end;
        if (d3 >= DIFF_MIN && pm <= MAX_MIN) flags.push({ key: 'closeLate', text: '退勤を押さず、締めで予定の終わりにしました（締めを押したのは ' + fmtTime(pm) + '・予定より' + fmtDiff(d3) + 'あと）' });
      }
    }
  }

  /*
   * 日報に入れる時刻を決める。
   * plan: { start, end, brk } か null（確定シフトに無い人）
   * sm: summarizeEvents の結果
   * 返す形：{
   *   state: 'work' | 'absent' | 'pending' | 'none',
   *     work＝時刻が決まった（start か end が null なら片方だけ）／absent＝休み／pending＝来た・休みが決まっていない／none＝記録なし
   *   start, end, src: { start, end }（'plan' 'punch' 'close' 'fix'）, flags: [{ key, text }], fixed: 直しの説明 or ''
   * }
   */
  function actual(plan, sm) {
    var flags = [], r = { state: 'none', start: null, end: null, src: { start: '', end: '' }, flags: flags, fixed: '' };
    var f = sm.fix;
    if (f) {
      r.fixed = (FIX_MODE[f.mode] || '直し') + '（' + (f.by || '') + '：' + (f.text || '') + '）';
      if (f.mode === 'absent') { r.state = 'absent'; return r; }
      if (f.mode === 'manual') {
        r.state = 'work'; r.start = f.min; r.end = f.end; r.src = { start: 'fix', end: 'fix' };
      } else if (f.mode === 'plan') {
        if (!plan) { flags.push({ key: 'noPlan', text: '予定が無いので「予定どおり」にできません' }); r.state = 'pending'; return r; }
        r.state = 'work'; r.start = plan.start; r.end = plan.end; r.src = { start: 'fix', end: 'fix' };
      } else {  // punch
        r.state = 'work';
        r.start = sm.in ? sm.in.min : (plan ? plan.start : null);
        r.end = sm.out ? sm.out.min : (sm.closeout ? sm.closeout.min : (plan ? plan.end : null));
        r.src = { start: sm.in ? 'fix' : 'plan', end: sm.out ? 'fix' : (sm.closeout ? 'close' : 'plan') };
      }
    } else if (plan) {
      var any = sm.in || sm.out || sm.closeout;
      if (!any) {
        if (sm.attend && sm.attend.kind === 'absent') { r.state = 'absent'; return r; }
        if (!sm.attend) { r.state = 'pending'; flags.push({ key: 'noPunch', text: '出勤も退勤も押していません（来た／休みを選んでください）' }); return r; }
        flags.push({ key: 'noPunch', text: '打刻なし（締めの人が「来た」を選んだので予定の時刻）' });
      }
      r.state = 'work'; r.start = plan.start; r.end = plan.end;
      r.src = { start: 'plan', end: sm.out ? 'plan' : (sm.closeout ? 'close' : 'plan') };
      if (any && !sm.in) flags.push({ key: 'noIn', text: '出勤の打刻なし（予定の時刻で入れます）' });
      if (any && !sm.out && !sm.closeout) flags.push({ key: 'noOut', text: 'まだ退勤を押していません（締めると予定の終わりで入ります）' });
      diffFlags(plan, sm, flags);
    } else {
      if (!sm.in && !sm.out) {
        if (sm.attend && sm.attend.kind === 'absent') r.state = 'absent';
        return r;
      }
      r.state = 'work';
      r.start = sm.in ? sm.in.min : null; r.end = sm.out ? sm.out.min : null;
      r.src = { start: sm.in ? 'punch' : '', end: sm.out ? 'punch' : '' };
      flags.push({ key: 'unplanned', text: '確定シフトに無い勤務（打刻の時刻で入れます）' });
      if (!sm.in) flags.push({ key: 'needFix', text: '出勤の打刻がありません。直す人が直してください' });
      if (!sm.out) flags.push({ key: 'needFix', text: '退勤の打刻がありません。直す人が直してください' });
    }
    if (r.state === 'work' && r.start !== null && r.end !== null && r.end <= r.start) {
      flags.push({ key: 'order', text: '終わりが始まりより前です（' + fmtTime(r.start) + '〜' + fmtTime(r.end) + '）。直す人が直してください' });
      r.state = 'pending';
    }
    return r;
  }

  /*
   * 日報のその日の6行に、だれをどの行に何を書くかを決める（書くのは呼ぶ側）。
   * rows: [{ row, K, Q, T, V, Y }]   日報の今の表示（getDisplayValues の文字列）
   * last: { 'row|col': '書いた値（normCell の形）' }   この仕組みが前に書いた値
   * people: [{ staffId, name, want: { K, Q, T, V, Y } }]
   *   want の値：名前は文字列、時刻は分、'' は「この仕組みが書いた値なら消す」、undefined は触らない
   * force: true なら手で書いた値も上書きする（直す人が選んだときだけ）
   * 返す形：{ writes: [{ staffId, row, col, value, prev }], conflicts: [{ staffId, name, col, cur, want }], noRoom: [name] }
   *   value は名前なら文字列、時刻なら分、消すなら ''。prev は書く前の表示
   */
  function planNippo(rows, last, people, force) {
    var writes = [], conflicts = [], noRoom = [], used = {};
    last = last || {};
    function hasAny(w) { return NIPPO_COLS.some(function (c) { return w[c] !== undefined && w[c] !== ''; }); }
    function rowOf(name) {
      var n = normCell('K', name);
      for (var i = 0; i < rows.length; i++) if (!used[rows[i].row] && normCell('K', rows[i].K) === n) return rows[i];
      return null;
    }
    function emptyRow() {
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        if (used[r.row]) continue;
        if (NIPPO_COLS.every(function (c) { return normCell(c, r[c]) === ''; })) return r;
      }
      return null;
    }
    // 名前が日報にある人から先に行を決める（空いた行の取り合いで、名前のある行を取られないように）
    var withRow = [], without = [];
    people.forEach(function (p) { (rowOf(p.name) ? withRow : without).push(p); });
    withRow.concat(without).forEach(function (p) {
      var w = p.want || {};
      var r = rowOf(p.name);
      if (!r) {
        if (!hasAny(w)) return;           // 書くものが無い人（休み）は行を取らない
        r = emptyRow();
        if (!r) { noRoom.push(p.name); return; }
      }
      used[r.row] = true;
      NIPPO_COLS.forEach(function (c) {
        var want = w[c];
        if (want === undefined) return;
        var cur = normCell(c, r[c]), wn = want === '' ? '' : normCell(c, want);
        if (cur === wn) return;
        var mine = Object.prototype.hasOwnProperty.call(last, r.row + '|' + c) && last[r.row + '|' + c] === cur;
        if (cur === '' || mine || force) {
          if (cur === '' && wn === '') return;
          writes.push({ staffId: p.staffId, row: r.row, col: c, value: want, prev: r[c] === undefined ? '' : String(r[c]) });
        } else {
          conflicts.push({ staffId: p.staffId, name: p.name, col: c, cur: String(r[c]), want: want });
        }
      });
    });
    return { writes: writes, conflicts: conflicts, noRoom: noRoom };
  }

  // 日報に書く中身（ある人）。actual の結果と予定から
  function nippoWant(name, plan, act) {
    if (act.state === 'absent') return { K: '', Q: '', T: '', V: '', Y: '' };
    if (act.state !== 'work') return null;
    var w = { K: name };
    if (plan) { w.Q = plan.start; w.T = plan.end; }
    if (act.start !== null) w.V = act.start;
    if (act.end !== null) w.Y = act.end;
    return w;
  }

  // 日報の何行目か。1日30行。その日の見出しの日付は C 列の (1+30(d-1)) 行目、名前の行は +14〜+19
  function nippoRows(iso) {
    var d = +iso.slice(8, 10), top = 1 + 30 * (d - 1);
    return { dateRow: top, first: top + 14, count: 6 };
  }
  function nippoTab(iso) { return (+iso.slice(0, 4)) + '.' + (+iso.slice(5, 7)) + '月'; }
  function nippoDateText(iso) { return (+iso.slice(5, 7)) + '月' + (+iso.slice(8, 10)) + '日'; }

  return {
    DAY_START_MIN: DAY_START_MIN, DIFF_MIN: DIFF_MIN, CANCEL_MIN: CANCEL_MIN, MAX_MIN: MAX_MIN,
    KIND: KIND, FIX_MODE: FIX_MODE, NIPPO_COL: NIPPO_COL, NIPPO_COLS: NIPPO_COLS, NIPPO_TIME: NIPPO_TIME,
    fmtTime: fmtTime, fmtDiff: fmtDiff, addDays: addDays, isMin: isMin, jstParts: jstParts, businessNow: businessNow,
    parseHM: parseHM, normCell: normCell, summarizeEvents: summarizeEvents, actual: actual,
    planNippo: planNippo, nippoWant: nippoWant, nippoRows: nippoRows, nippoTab: nippoTab,
    nippoDateText: nippoDateText
  };
});
