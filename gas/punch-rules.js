/*
 * OAK シフト 打刻の決まり（画面と Apps Script と node の両方で使う）
 * 時刻は rules.js と同じく「営業日の0時からの分」。翌5:02 = 29*60+2 = 1742。
 *
 * 持ち主の決定（2026-12-24。時刻の数え方は 2026-12-28 に下のとおり変えた）
 *  ・打刻は店に置いた端末1台で押す。名前を選んでから、出勤・休憩・戻る・退勤を押す（休憩のボタンは 2026-12-28 に足した）
 *  ・休憩の打刻は記録と印だけ。日報に入る時刻・上限・給与には使わない（給与の休憩は確定シフトのとおり。2026-12-16 の決定のまま）
 *  ・出勤も退勤も押していない人は、締めの人が「来た／休み」を選ぶ（働いていない日を勤務として残さないため）
 *  ・締めの人がボタンを押すと日報に入る。押さなくても、次の日に端末の画面が自動で入れる
 *
 * 時刻の数え方（2026-12-28 上村さん）
 *  ・予定より早い出勤は、理由が無ければ押せない。理由なしのときは「予定の時刻から出勤」だけ（予定の30分前から）
 *  ・遅刻は、押した時刻から数える
 *  ・退勤は押さなくてよい。予定の終わりで自動の退勤になる
 *  ・押すのは、早く上がるとき（押した時刻まで）と、理由を書いて伸ばすとき（押した時刻まで）だけ
 *  ・残業（実働8時間）と休憩（休憩なしで6時間）の上限に届いたら、理由があってもそこで切る
 *    上限のあとも働いたときは、本人が端末の「メモを書く」で伝える。直す人（1人）が「打刻・実績」で本当の時刻に直す
 *    （上限を超えた申告を受け付けないことは、労働時間の把握のガイドライン〔厚労省 2017/1/20〕で禁止されているので、直す道は必ず残す）
 *  ・どの場合も、押した本当の時刻はそのまま残す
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
  var EARLY_OPEN_MIN = 30;      // 「予定の時刻から出勤」を押せるのは、予定のこの分前から
  var DAY_LIMIT_MIN = 8 * 60;   // 1日の実働の上限（ここから残業の割増）
  var NO_BREAK_LIMIT_MIN = 6 * 60;  // 休憩が45分に足りない勤務の上限（6時間を超えると休憩が要る）
  var BREAK_ENOUGH_MIN = 45;
  var CLOSE_LATE_MAX = 120;     // 締めを押したのが退勤よりこの分より後なら、早番・中番の人なので印にしない

  var KIND = {
    in: '出勤', out: '退勤', rest: '休憩', back: '戻り', closeout: '締めで退勤', cancel: '取り消し', memo: 'メモ',
    present: '来た', absent: '休み', fix: '直し', close: '締め'
  };
  var FIX_MODE = { plan: '予定どおり', punch: '打刻どおり', manual: '時刻を入れる', absent: '休み' };
  // 出勤・退勤の記録の「方法」の欄
  var PUNCH_MODE = { fromPlan: '予定の時刻から', reason: '理由つき', cap: '上限で切る' };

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
   * 返す形：{ in, out, closeout, attend, fix, breaks: [{ start, end }], memos: [], cancelled: {id: true} }
   *   breaks の start は休憩、end は戻り（まだ戻っていなければ null）
   *   in は最初の出勤、out は最後の退勤（取り消したものは除く）
   */
  function summarizeEvents(events) {
    var cancelled = {}, out = { in: null, out: null, closeout: null, attend: null, fix: null, breaks: [], memos: [], cancelled: cancelled };
    var list = (events || []).slice().sort(function (a, b) { return String(a.at).localeCompare(String(b.at)); });
    list.forEach(function (e) { if (e.kind === 'cancel' && e.ref) cancelled[e.ref] = true; });
    list.forEach(function (e) {
      if (cancelled[e.id]) return;
      if (e.kind === 'in') { if (!out.in) out.in = e; }
      else if (e.kind === 'out') out.out = e;
      else if (e.kind === 'rest') { if (!openBreak(out)) out.breaks.push({ start: e, end: null }); }
      else if (e.kind === 'back') { var ob = openBreak(out); if (ob) ob.end = e; }
      else if (e.kind === 'closeout') out.closeout = e;
      else if (e.kind === 'present' || e.kind === 'absent') out.attend = e;
      else if (e.kind === 'fix') out.fix = e;
      else if (e.kind === 'memo' && e.text) out.memos.push({ at: e.at, text: e.text, by: e.by || '' });
    });
    return out;
  }

  // まだ戻っていない休憩（無ければ null）
  function openBreak(sm) { var b = sm.breaks && sm.breaks.length ? sm.breaks[sm.breaks.length - 1] : null; return b && !b.end ? b : null; }
  // 押した休憩の合計（分）。戻っていない分は入れない
  function breakTotal(sm) { return (sm.breaks || []).reduce(function (t, b) { return t + (b.end ? Math.max(0, b.end.min - b.start.min) : 0); }, 0); }

  // 分 → 「45分」「1時間5分」
  function fmtDiff(m) { var h = Math.floor(m / 60), mm = m % 60; return h ? h + '時間' + (mm ? mm + '分' : '') : mm + '分'; }

  /* ---------- 数える時刻（予定・押した時刻・理由から） ---------- */

  // 数え始めの時刻：予定より早く押しても、理由が無ければ予定の時刻から。遅刻は押した時刻から
  function countedStart(plan, inEv) {
    if (!inEv) return plan.start;
    return inEv.min < plan.start && !inEv.text ? plan.start : inEv.min;
  }

  /*
   * 自動の退勤の時刻と、上限の時刻。
   * end：押さなくても退勤になる時刻（予定の終わり。早出で上限に先に届くときは上限）
   * limit：理由があっても、ここを過ぎたら切る時刻。もともとの予定が上限より長い人は、予定の長さまで
   */
  function autoInfo(plan, inEv) {
    var start = countedStart(plan, inEv);
    var len = plan.brk && plan.brk.len ? plan.brk.len : 0;
    var brk = len && plan.brk.start >= start ? len : 0;   // 休憩のあとに来た人は、休憩を取っていない
    var base = brk >= BREAK_ENOUGH_MIN ? DAY_LIMIT_MIN : NO_BREAK_LIMIT_MIN;
    var limit = start + brk + Math.max(base, plan.end - plan.start - len);
    return { start: start, end: Math.min(plan.end, limit), limit: limit, capped: limit < plan.end };
  }

  /*
   * 出勤・退勤を押してよいかを決める（端末の見本とサーバーで同じ決まりを使う）。
   * req: { reason, fromPlan }   confirmed: その日のシフトが確定しているか
   * 返す形：{ text, mode } か { error, code, info }
   *   code：early＝予定より早い／past＝予定の終わりのあとに出勤／unplanned＝確定シフトに無い／late＝予定の終わりのあと
   */
  function gate(kind, min, plan, sm, req, confirmed) {
    var text = String(req && req.reason ? req.reason : '').replace(/\s+/g, ' ').trim();
    if (kind === 'in') {
      if (plan && min < plan.start) {
        if (text) return { text: text, mode: 'reason' };
        var can = plan.start - min <= EARLY_OPEN_MIN;
        if (req && req.fromPlan && can) return { text: '', mode: 'fromPlan' };
        return { code: 'early', info: { start: plan.start, canPlan: can }, error: '予定は ' + fmtTime(plan.start) + ' からです。早く始めるときは理由を書いてください。' +
          (can ? '理由が無いときは「' + fmtTime(plan.start) + ' から出勤にする」を押してください。' : '理由が無いときは ' + fmtTime(plan.start - EARLY_OPEN_MIN) + ' から押せます。') };
      }
      if (plan && min >= plan.end && !text) return { code: 'past', info: { end: plan.end }, error: '予定の時間（' + fmtTime(plan.start) + '〜' + fmtTime(plan.end) + '）は終わっています。押し忘れのときは「メモを書く」に書いてください。' };
      if (!plan && confirmed && !text) return { code: 'unplanned', info: {}, error: '確定シフトに無い出勤です。理由を書いてください（例：だれの代わりか）。' };
      return { text: text, mode: text ? 'reason' : '' };
    }
    if (!plan) return { text: text, mode: text ? 'reason' : '' };
    var a = autoInfo(plan, sm.in);
    if (min <= a.end) return { text: text, mode: text ? 'reason' : '' };
    if (!text) return { code: 'late', info: a, error: fmtTime(a.end) + ' で自動の退勤になっています。そのあとも働いたときは、理由を書いてください。' };
    return { text: text, mode: min > a.limit ? 'cap' : 'reason' };
  }

  // 休憩・戻るを押してよいか。だめなら理由の文、よければ ''
  function breakGate(kind, min, plan, sm) {
    var ob = openBreak(sm);
    if (!sm.in) return 'まだ出勤を押していません。先に「出勤」を押してください。';
    if (sm.out || sm.closeout) return 'もう退勤しています。';
    if (kind === 'back') return ob ? '' : '休憩に入っていません。';
    if (ob) return 'もう休憩に入っています（' + fmtTime(ob.start.min) + ' から）。';
    if (plan && min >= autoInfo(plan, sm.in).end) return '退勤の時刻を過ぎています。';
    return '';
  }

  // 押した休憩が予定とちがうときの印（退勤か締めのあとだけ。働いている途中は出さない）
  function breakFlags(plan, sm, r, flags) {
    if (!sm.in || !(sm.out || sm.closeout)) return;
    var ob = openBreak(sm), want = plan && plan.brk && plan.brk.len ? plan.brk : null, sum = breakTotal(sm);
    if (ob) flags.push({ key: 'brkOpen', text: '休憩（' + fmtTime(ob.start.min) + ' から）の「戻る」を押していません。戻った時刻を確かめてください' });
    else if (!sm.breaks.length && want && want.start >= r.start && want.start + want.len <= r.end) flags.push({ key: 'brkNone', text: '休憩を押していません（予定は ' + fmtTime(want.start) + '〜' + fmtTime(want.start + want.len) + '）。休憩を取ったか確かめてください' });
    else if (sm.breaks.length && want && Math.abs(sum - want.len) >= DIFF_MIN) flags.push({ key: 'brkDiff', text: '押した休憩は合計' + fmtDiff(sum) + 'です（予定は' + fmtDiff(want.len) + '）' });
    else if (sm.breaks.length && plan && !want) flags.push({ key: 'brkDiff', text: '予定に無い休憩を' + fmtDiff(sum) + '取っています' });
  }

  function why(e) { return e && e.text ? '・理由：' + e.text : ''; }

  // 予定のある人の、日報に入れる始めと終わり。印も付ける
  function countByRule(plan, sm, r, flags) {
    var a = autoInfo(plan, sm.in), i = sm.in, o = sm.out;
    r.start = a.start; r.src.start = i && a.start !== plan.start ? 'punch' : 'plan';
    if (i && a.start > plan.start) flags.push({ key: 'lateIn', text: '予定より' + fmtDiff(a.start - plan.start) + '遅れて出勤（' + fmtTime(a.start) + ' から数えます' + why(i) + '）' });
    else if (i && a.start < plan.start) flags.push({ key: 'earlyIn', text: '予定より' + fmtDiff(plan.start - a.start) + '早く出勤（' + fmtTime(a.start) + ' から数えます' + why(i) + '）' });

    if (!o) {
      r.end = a.end; r.src.end = sm.closeout ? 'close' : 'plan';
      if (a.capped) flags.push({ key: 'capped', text: '早く出勤した分、上限に届くので ' + fmtTime(a.end) + ' で自動の退勤にしました（予定は ' + fmtTime(plan.end) + '）。そのあとも働いていなかったか確かめてください' });
    } else if (o.min <= a.end) {
      r.end = o.min; r.src.end = 'punch';
      if (o.min < plan.end) flags.push({ key: 'earlyOut', text: '予定より' + fmtDiff(plan.end - o.min) + '早く退勤（' + fmtTime(o.min) + ' まで数えます' + why(o) + '）' });
    } else if (!o.text) {
      r.end = a.end; r.src.end = 'plan';
      flags.push({ key: 'lateOut', text: '理由なしで ' + fmtTime(o.min) + ' に退勤を押しています（' + fmtTime(a.end) + ' まで数えます）' });
    } else {
      r.end = Math.min(o.min, a.limit); r.src.end = 'punch';
      if (o.min > a.limit) flags.push({ key: 'cap', text: '上限の ' + fmtTime(r.end) + ' で切りました（退勤を押したのは ' + fmtTime(o.min) + why(o) + '）。そのあとも働いていたら、直す人が直します' });
      else if (o.min > plan.end) flags.push({ key: 'lateOut', text: '予定より' + fmtDiff(o.min - plan.end) + '遅く退勤（' + fmtTime(o.min) + ' まで数えます' + why(o) + '）' });
    }
    var b = plan.brk;
    if (b && b.len && (b.start < r.start || b.start + b.len > r.end)) flags.push({ key: 'brk', text: '予定の休憩（' + fmtTime(b.start) + '〜' + fmtTime(b.start + b.len) + '）が働いた時間の外にかかっています。休憩を取ったか確かめてください' });
  }

  function closeFlags(plan, sm, flags) {
    // 自動の退勤の人：締めを押した本当の時刻が退勤よりあとなら印（締めまで働いていたのに理由を書き忘れた人が分かるように）
    // 管理画面から締めた日・自動で締めた日・次の日の昼などに締めた日は、押した時刻に意味が無いので印にしない
    var c = sm.closeout;
    if (!sm.out && c && c.route !== '管理画面' && c.route !== '自動' && c.day && c.at) {
      var ms = Date.parse(c.at);
      if (!isNaN(ms)) {
        var b = businessNow(ms);
        var days = Math.round((Date.parse(b.day + 'T00:00:00Z') - Date.parse(c.day + 'T00:00:00Z')) / 86400000);
        var pm = b.min + days * 1440, d3 = pm - c.min;
        if (d3 >= DIFF_MIN && d3 <= CLOSE_LATE_MAX && pm <= MAX_MIN) flags.push({ key: 'closeLate', text: '自動の退勤は ' + fmtTime(c.min) + '。締めを押したのは ' + fmtTime(pm) + '（' + fmtDiff(d3) + 'あと）なので、そのあとも働いていなかったか確かめてください' });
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
      r.state = 'work';
      if (any && !sm.in) flags.push({ key: 'noIn', text: '出勤の打刻なし（予定の時刻で入れます）' });
      countByRule(plan, sm, r, flags);
      breakFlags(plan, sm, r, flags);
      closeFlags(plan, sm, flags);
    } else {
      if (!sm.in && !sm.out) {
        if (sm.attend && sm.attend.kind === 'absent') r.state = 'absent';
        return r;
      }
      r.state = 'work';
      r.start = sm.in ? sm.in.min : null; r.end = sm.out ? sm.out.min : null;
      r.src = { start: sm.in ? 'punch' : '', end: sm.out ? 'punch' : '' };
      flags.push({ key: 'unplanned', text: '確定シフトに無い勤務（打刻の時刻で入れます' + why(sm.in) + '）' });
      breakFlags(null, sm, r, flags);
      if (sm.in && sm.out && sm.out.min - sm.in.min > NO_BREAK_LIMIT_MIN && breakTotal(sm) < BREAK_ENOUGH_MIN) flags.push({ key: 'brk', text: '6時間を超えています。休憩を取ったか確かめてください' });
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
    EARLY_OPEN_MIN: EARLY_OPEN_MIN, DAY_LIMIT_MIN: DAY_LIMIT_MIN, NO_BREAK_LIMIT_MIN: NO_BREAK_LIMIT_MIN,
    KIND: KIND, FIX_MODE: FIX_MODE, PUNCH_MODE: PUNCH_MODE, NIPPO_COL: NIPPO_COL, NIPPO_COLS: NIPPO_COLS, NIPPO_TIME: NIPPO_TIME,
    fmtTime: fmtTime, fmtDiff: fmtDiff, addDays: addDays, isMin: isMin, jstParts: jstParts, businessNow: businessNow,
    parseHM: parseHM, normCell: normCell, summarizeEvents: summarizeEvents, countedStart: countedStart, autoInfo: autoInfo, gate: gate, breakGate: breakGate, openBreak: openBreak, breakTotal: breakTotal, actual: actual,
    planNippo: planNippo, nippoWant: nippoWant, nippoRows: nippoRows, nippoTab: nippoTab,
    nippoDateText: nippoDateText
  };
});
