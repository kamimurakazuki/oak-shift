/*
 * OAK シフト ルール判定（画面と node の両方で使う）
 * 時刻は「その日の0時からの分」で扱う。14:30 = 870、翌5:00 = 29*60 = 1740。
 * 日付は 'YYYY-MM-DD' の文字列。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OakRules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var DEFAULT_SETTINGS = {
    weekStartDow: 0,            // 1週間は日曜〜土曜（就業規則 第25条）
    dailyMaxMin: 8 * 60,        // 1日 実働8時間まで（8時間ちょうどは可）
    weekMaxMin: 40 * 60,        // 週40時間まで
    restBaseDate: '2027-01-01', // 休みは4週4休（就業規則 第28条）。この日から28日ごとに数える
    restBlockDays: 28,          // 4週間
    restMinDays: 4,             // 4週間で4日以上休む（休みの無い週があってもよい）
    partWeekMin: 0,             // アルバイトの週・半月・月の上限（分）。0 は使わない。値は設定タブで決める
    partHalfMin: 0,
    partMonthMin: 0,
    maxEndMin: 29 * 60 + 30,    // 終わりは29:30まで
    closeStartMin: 29 * 60,     // 29:00 以降に終わる勤務＝締めまでいる勤務
    closeMaxMin: 7 * 60 + 30,   // 締めまでいる日は予定の実働7時間30分まで（締めが30分延びても8時間に収まるように）
    closeMarginMin: 30,         // 締めが延びる見込み（週の上限の余白を見るときに使う）
    insureWeekMin: 30 * 60,     // 社会保険の線。週30時間以上（ちょうども入る）。締めが延びてここに届く週に黄色の印を出す（2026-12-28 上村さん）
    breakEdgeMin: 30,           // 休憩は出勤直後・退勤直前の30分には入れない
    breakWindow: [19 * 60, 23 * 60], // 休憩は2人いる19〜23時に取る
    breakStepMin: 15,
    nightStartMin: 22 * 60,     // 深夜 22時〜翌5時
    nightEndMin: 29 * 60,
    monthly: null,              // 月給の人の契約 { baseYen, baseHours, fixedPremiumYen, maxMonthMin }。設定タブで決める
    monthlyStaff: null,         // 人ごとの月給の契約 { 'スタッフID': { maxMonthMin, ... } }。ここにある人は monthly の代わりにこれを使う。
                                // 金額（baseYen・baseHours・fixedPremiumYen）を入れない人は、1か月の時間だけを見る（割増の金額は出さない）
    types: [
      { key: 'early', label: '早番', start: 870, end: 1380, maxPerWeek: 3, breakMin: 60,
        weekendStart: 810, weekendEnd: 1350, weekendStores: ['ikebukuro'] },
      { key: 'mid', label: '中番', start: 1140, end: 1410, maxPerWeek: 0 },
      { key: 'late', label: '遅番', start: 1410, end: 1740, maxPerWeek: 4 }, // 23:30〜29:00。週5回は締めの延びで週30時間に近づくので4回まで
      { key: 'through', label: '通し', start: 1230, end: 1740, maxPerWeek: 3, breakMin: 60 } // 20:30〜29:00（締めが延びても8時間に収まるよう30分遅く始める）
    ],
    open: {                     // 営業時間（人がいない時間の印に使う）
      ikebukuro: { weekday: [870, 1740], weekend: [810, 1740] },
      sannomiya: { weekday: [870, 1740], weekend: [870, 1740] }
    }
  };

  /* ---------- 日付 ---------- */
  function parseDate(iso) { var p = iso.split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); }
  function fmtDate(t) { var d = new Date(t); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function addDays(iso, n) { return fmtDate(parseDate(iso) + n * 86400000); }
  function dow(iso) { return new Date(parseDate(iso)).getUTCDay(); }
  function monthKey(iso) { return iso.slice(0, 7); }
  function weekStartOf(iso, startDow) { var d = dow(iso); return addDays(iso, -((d - startDow + 7) % 7)); }
  function daysInMonth(ym) { var y = +ym.slice(0, 4), m = +ym.slice(5, 7); return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
  function prevMonth(ym) { var y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1; if (m === 0) { y--; m = 12; } return y + '-' + pad(m); }
  function periodOf(iso) { return monthKey(iso) + '-' + (+iso.slice(8, 10) <= 15 ? '1' : '2'); }
  function periodDates(period) {
    var ym = period.slice(0, 7), half = period.slice(8), out = [];
    var from = half === '1' ? 1 : 16, to = half === '1' ? 15 : daysInMonth(ym);
    for (var d = from; d <= to; d++) out.push(ym + '-' + pad(d));
    return out;
  }
  function isWeekend(iso) { var d = dow(iso); return d === 0 || d === 6; }

  /* ---------- 時刻 ---------- */
  function hoursToMin(h) { return Math.round(Number(h) * 60); }
  function minToHours(m) { return Math.round(m / 60 * 100) / 100; }
  function fmtTime(m) { var h = Math.floor(m / 60), mm = m % 60; return h + ':' + pad(mm); }
  function fmtDur(m) { var h = Math.floor(m / 60), mm = m % 60; return mm ? h + '時間' + mm + '分' : h + '時間'; }
  // "14:30" "14.5" "1430" "29" "5:00(翌)" などを分に
  function parseTime(s) {
    if (s === null || s === undefined) return null;
    s = String(s).trim().replace(/[：]/g, ':').replace(/[０-９．]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); });
    if (!s) return null;
    var m;
    if ((m = s.match(/^(\d{1,2}):(\d{2})$/))) return +m[1] * 60 + +m[2];
    if ((m = s.match(/^(\d{1,2})(\d{2})$/)) && s.length >= 3) return +m[1] * 60 + +m[2];
    if (/^\d+(\.\d+)?$/.test(s)) return hoursToMin(+s);
    return null;
  }
  // "14:30-23:00" "14.5-23" "1430〜2300"
  function parseRange(s) {
    if (!s) return null;
    var parts = String(s).split(/[-〜~ー－―]/).filter(function (x) { return x.trim() !== ''; });
    if (parts.length !== 2) return null;
    var a = parseTime(parts[0]), b = parseTime(parts[1]);
    if (a === null || b === null) return null;
    if (b <= a && b + 24 * 60 > a) b += 24 * 60; // 23:30-5:00 → 翌5時
    return { start: a, end: b };
  }

  /* ---------- 休憩 ---------- */
  // 拘束時間（分）から必要な休憩（分）：働く時間が6時間を超えたら45分、8時間を超えたら60分
  function requiredBreakMin(spanMin) {
    if (spanMin <= 360) return 0;
    if (spanMin - 45 <= 480) return 45;
    return 60;
  }
  function brkOf(s) { return s.brk && s.brk.len > 0 ? s.brk : null; }
  function netMin(s) { var b = brkOf(s); return s.end - s.start - (b ? b.len : 0); }
  function overlap(a1, a2, b1, b2) { return Math.max(0, Math.min(a2, b2) - Math.max(a1, b1)); }
  function nightMin(s, st) {
    st = st || DEFAULT_SETTINGS;
    var n = overlap(s.start, s.end, st.nightStartMin, st.nightEndMin) + overlap(s.start, s.end, 0, 5 * 60);
    var b = brkOf(s);
    if (b) n -= overlap(b.start, b.start + b.len, st.nightStartMin, st.nightEndMin) + overlap(b.start, b.start + b.len, 0, 5 * 60);
    return n;
  }
  function onDuty(s, t) { // t の時点で働いているか（休憩中は除く）
    if (t < s.start || t >= s.end) return false;
    var b = brkOf(s);
    return !(b && t >= b.start && t < b.start + b.len);
  }

  // 入れる休憩の長さ：法律で必要な長さと、型で決めた長さ（早番・通しは60分）の長い方
  function breakFor(s, store, st) {
    st = st || DEFAULT_SETTINGS;
    var req = requiredBreakMin(s.end - s.start);
    var ty = store ? classify(s, store, s.date, st) : null;
    return ty && ty.breakMin ? Math.max(req, ty.breakMin) : req;
  }

  // その日の全員の休憩を置き直す（手で動かした休憩は、長さが足りて勤務の途中にあればそのまま）
  function placeBreaks(dayShifts, settings, store) {
    var st = settings || DEFAULT_SETTINGS;
    var list = dayShifts.slice().sort(function (a, b) { return a.start - b.start || a.end - b.end; });
    list.forEach(function (s) {
      var want = breakFor(s, store, st);
      var b = s.brk;
      var keep = s.brkManual && b && b.len >= requiredBreakMin(s.end - s.start) &&
        b.start >= s.start + st.breakEdgeMin && b.start + b.len <= s.end - st.breakEdgeMin;
      if (keep && (b.len >= want || b.len > 0)) return;
      if (s.brkManual && !b && want === 0) return;
      s.brkManual = false;
      s.brk = null;
    });
    list.forEach(function (s) {
      if (s.brk || s.brkManual) return;
      var req = breakFor(s, store, st);
      if (!req) return;
      var lo = s.start + st.breakEdgeMin, hi = s.end - st.breakEdgeMin - req;
      var best = null, bestScore = Infinity, mid = (s.start + s.end) / 2;
      for (var t = Math.ceil(lo / st.breakStepMin) * st.breakStepMin; t <= hi; t += st.breakStepMin) {
        var e = t + req, score = 0;
        // 19〜23時から外れた分
        score += (Math.max(0, st.breakWindow[0] - t) + Math.max(0, e - st.breakWindow[1])) * 100;
        // 休憩中にほかに誰もいない時間
        var alone = 0;
        for (var x = t; x < e; x += 15) {
          var anyone = list.some(function (o) { return o !== s && onDuty(o, x); });
          if (!anyone) alone += 15;
        }
        score += alone * 1000;
        // ほかの人の休憩と重なる時間
        list.forEach(function (o) { if (o !== s && brkOf(o)) score += overlap(t, e, o.brk.start, o.brk.start + o.brk.len) * 20; });
        // 勤務の真ん中に近いほど良い
        score += Math.abs((t + e) / 2 - mid) / 100;
        if (score < bestScore) { bestScore = score; best = t; }
      }
      if (best === null) best = Math.max(s.start, Math.round((mid - req / 2) / 15) * 15);
      s.brk = { start: best, len: req };
    });
    return dayShifts;
  }

  // 休憩を置ける始まりの時刻（breakStepMin 刻み）。休憩がいらない勤務は len 0・空
  // 入力欄の選択肢と日ごとの図の「置ける範囲」は、どちらもこれを使う
  function breakSlots(s, store, st) {
    st = st || DEFAULT_SETTINGS;
    var len = breakFor(s, store, st), step = st.breakStepMin || 15, edge = st.breakEdgeMin || 0, out = [];
    if (!len) return { len: 0, slots: out };
    for (var t = Math.ceil((s.start + edge) / step) * step; t <= s.end - edge - len; t += step) out.push(t);
    return { len: len, slots: out };
  }

  // その日の営業時間 [開店, 閉店]（分）
  function openHours(store, iso, st) {
    st = st || DEFAULT_SETTINGS;
    var o = st.open && st.open[store];
    if (!o) return null;
    return isWeekend(iso) ? o.weekend : o.weekday;
  }

  // from〜to を step 分ごとに、働いている人数（休憩中の人は数えない）。人がいない時間の判定と同じ数え方
  function dayCount(dayShifts, from, to, step) {
    step = step || 15;
    var out = [];
    for (var t = from; t < to; t += step) {
      var n = 0;
      dayShifts.forEach(function (s) { if (onDuty(s, t)) n++; });
      out.push({ t: t, n: n });
    }
    return out;
  }

  // 今のルールの一覧（数字は設定から）。level は check と同じ：block 直すまで確定できない／reason 理由を書けば確定できる／warn 確認だけ
  function ruleList(st) {
    st = st || DEFAULT_SETTINGS;
    var out = [], unset = '（未設定）';
    function dur(m) { return m > 0 ? fmtDur(m) : unset; }
    function add(level, key, text) { out.push({ level: level, key: key, text: text }); }
    var otNote = '「1日8時間・週40時間を超えてもよい」にした人は印だけ';
    var brkTypes = st.types.filter(function (ty) { return ty.breakMin; }).map(function (ty) { return ty.label; });
    add('block', 'settings', '設定タブの上限（アルバイトの週・半月・月）と月給の人の契約が入っていない');
    add('block', 'time', '始まりと終わりの時刻が正しくない、または終わりが ' + fmtTime(st.maxEndMin) + ' より遅い');
    add('block', 'break', '休憩が足りない（働く時間が6時間を超えたら45分、8時間を超えたら60分' +
      (brkTypes.length ? '。' + brkTypes.join('・') + 'は60分' : '') + '）、または出勤直後・退勤直前の' + st.breakEdgeMin + '分に入っている');
    add('block', 'day8', '1日の実働が ' + fmtDur(st.dailyMaxMin) + ' を超える（ちょうどは可）。' + otNote);
    add('block', 'close', fmtTime(st.closeStartMin) + ' まで働く日の実働が ' + fmtDur(st.closeMaxMin) + ' を超える（締めが延びても8時間に収まるように）。' + otNote);
    add('block', 'week40', '1週間（日〜土）の実働が ' + fmtDur(st.weekMaxMin) + ' を超える。' + otNote);
    var rtl = restTerms(st);
    add('block', 'dayoff', '4週間（' + rtl.base.replace(/-/g, '/') + ' から' + rtl.days + '日ごと）に休みが' + rtl.min + '日ない（休みの無い週があってもよい）');
    st.types.forEach(function (ty) {
      if (ty.maxPerWeek) add('block', 'type-' + ty.key, ty.label + 'は1週間に' + ty.maxPerWeek + '回まで（アルバイトだけ。月給の人は見ない）');
    });
    add('block', 'partMonth', '先月 ' + dur(st.partMonthMin) + ' を超えたアルバイトが、今月も超える');
    var c = st.monthly, per = isObj(st.monthlyStaff) && Object.keys(st.monthlyStaff).length > 0;
    add('block', 'monthHours', '月給の人が1か月 ' + (c && c.maxMonthMin ? fmtDur(c.maxMonthMin) : unset) + ' を超える' +
      (per ? '（人ごとに契約を決めた人は、その人の上限）' : ''));
    add('block', 'premium', '月給の人の深夜・残業の割増が、固定の割増 ' + (c && c.fixedPremiumYen ? yen(c.fixedPremiumYen) : unset) + ' を超える' +
      (per ? '（人ごとの契約で金額を決めていない人は見ない）' : ''));
    add('reason', 'partWeek', 'アルバイトが1週間 ' + dur(st.partWeekMin) + ' を超える');
    add('reason', 'partHalf', 'アルバイトが半月 ' + dur(st.partHalfMin) + ' を超える');
    add('reason', 'partMonth', 'アルバイトが1か月 ' + dur(st.partMonthMin) + ' を超える（翌月は必ず以内に戻す）');
    add('warn', 'cover', '営業時間の中に誰もいない時間がある（休憩で誰もいなくなる時間も）');
    add('warn', 'hope', '希望で「×（出られない）」の日に入れている');
    add('warn', 'closeMargin', 'アルバイトの1週間が、締めが' + st.closeMarginMin + '分ずつ延びると、社会保険の線（週' + fmtDur(st.insureWeekMin) + '）に届く');
    return out;
  }

  /* ---------- 型 ---------- */
  function classify(s, store, iso, st) {
    st = st || DEFAULT_SETTINGS;
    for (var i = 0; i < st.types.length; i++) {
      var ty = st.types[i];
      var ws = ty.weekendStores && ty.weekendStores.indexOf(store) >= 0 && isWeekend(iso);
      var a = ws ? ty.weekendStart : ty.start, b = ws ? ty.weekendEnd : ty.end;
      if (s.start === a && s.end === b) return ty;
    }
    return null;
  }
  function typeTimes(ty, store, iso) {
    var ws = ty.weekendStores && ty.weekendStores.indexOf(store) >= 0 && isWeekend(iso);
    return ws ? { start: ty.weekendStart, end: ty.weekendEnd } : { start: ty.start, end: ty.end };
  }

  /* ---------- 集計 ---------- */
  function groupBy(arr, keyFn) { var m = {}; arr.forEach(function (x) { var k = keyFn(x); (m[k] = m[k] || []).push(x); }); return m; }

  // 4週4休：その日が入る4週間の初日（restBaseDate から28日ごと。前の日付もさかのぼって数える）
  function restTerms(st) {
    st = st || DEFAULT_SETTINGS;
    return { base: st.restBaseDate || DEFAULT_SETTINGS.restBaseDate, days: st.restBlockDays || DEFAULT_SETTINGS.restBlockDays,
      min: st.restMinDays || DEFAULT_SETTINGS.restMinDays };
  }
  function restBlockStart(iso, st) {
    var r = restTerms(st), diff = Math.round((parseDate(iso) - parseDate(r.base)) / 86400000);
    return addDays(r.base, Math.floor(diff / r.days) * r.days);
  }
  // 4週間の休みが4日に満たない分の勤務日＝法定休日の労働の日（最後の勤務日からさかのぼって、足りない日数分）
  function holidayWorkDates(shifts, st) {
    var r = restTerms(st), out = {};
    var byBlock = groupBy(shifts, function (s) { return restBlockStart(s.date, st); });
    Object.keys(byBlock).forEach(function (b) {
      var days = {}; byBlock[b].forEach(function (s) { if (netMin(s) > 0) days[s.date] = true; });
      var ds = Object.keys(days).sort(), over = ds.length - (r.days - r.min);
      if (over > 0) ds.slice(-over).forEach(function (d) { out[d] = true; });
    });
    return out;
  }

  function isObj(x) { return !!x && typeof x === 'object' && !Array.isArray(x); }
  // その人の月給の契約。人ごとの契約（monthlyStaff）があればそれ、なければ共通の monthly
  function monthlyContract(staff, st) {
    st = st || DEFAULT_SETTINGS;
    var own = staff && isObj(st.monthlyStaff) ? st.monthlyStaff[staff.id] : null;
    if (isObj(own)) return own;
    return isObj(st.monthly) ? st.monthly : null;
  }
  // 割増を金額で見る契約か（基本給・基準の時間・固定の割増がそろっている）
  function hasYenTerms(c) { return !!(c && c.baseYen > 0 && c.baseHours > 0 && c.fixedPremiumYen > 0); }
  // 確定の前に見られる契約か（金額がそろっている、または1か月の上限の時間がある）
  function contractReady(c) { return hasYenTerms(c) || !!(c && c.maxMonthMin > 0); }

  // 月給の人の割増（円）。月の全シフトで計算する。contract を渡さないときは共通の monthly
  // allShifts（その人の前後の月も入ったシフト）を渡すと、月をまたぐ4週間の休みも数える
  function monthlyPremium(shifts, st, contract, allShifts) {
    st = st || DEFAULT_SETTINGS;
    var c = contract || st.monthly, hourly = c.baseYen / c.baseHours;
    var net = 0, night = 0, overDay = 0, weekMap = {}, holiday = 0;
    shifts.forEach(function (s) {
      var n = netMin(s); net += n; night += nightMin(s, st);
      var o = Math.max(0, n - 480); overDay += o;
      var w = weekStartOf(s.date, st.weekStartDow);
      weekMap[w] = (weekMap[w] || 0) + n - o;
    });
    var overWeek = 0;
    Object.keys(weekMap).forEach(function (w) { overWeek += Math.max(0, weekMap[w] - st.weekMaxMin); });
    // 4週間の休みが4日に満たない分の勤務日の労働は、法定休日の労働（35%）
    var hol = holidayWorkDates(allShifts || shifts, st);
    shifts.forEach(function (s) { if (hol[s.date]) holiday += netMin(s); });
    var overMonth = Math.max(0, net - overDay - overWeek - c.baseHours * 60);
    var overtime = overDay + overWeek + overMonth;
    var yen = overtime / 60 * hourly * 1.25 + night / 60 * hourly * 0.25 + holiday / 60 * hourly * 0.35;
    return {
      netMin: net, nightMin: night, overDayMin: overDay, overWeekMin: overWeek, overMonthMin: overMonth,
      overtimeMin: overtime, holidayMin: holiday, premiumYen: Math.round(yen),
      extraYen: Math.max(0, Math.round(yen) - c.fixedPremiumYen)
    };
  }

  function summarize(staff, shifts, period, st) {
    st = st || DEFAULT_SETTINGS;
    var ym = period.slice(0, 7), dates = periodDates(period);
    var mine = shifts.filter(function (s) { return s.staffId === staff.id; });
    var inPeriod = mine.filter(function (s) { return dates.indexOf(s.date) >= 0; });
    var inMonth = mine.filter(function (s) { return monthKey(s.date) === ym; });
    var sum = function (a) { return a.reduce(function (t, s) { return t + netMin(s); }, 0); };
    var out = {
      periodMin: sum(inPeriod), monthMin: sum(inMonth), days: inPeriod.length,
      nightMin: inPeriod.reduce(function (t, s) { return t + nightMin(s, st); }, 0)
    };
    if (staff.kind === 'monthly') {
      var mc = monthlyContract(staff, st);
      if (hasYenTerms(mc)) out.premium = monthlyPremium(inMonth, st, mc, mine);
    }
    return out;
  }

  /* ---------- 判定 ----------
   * level: 'block'   直すまで確定できない
   *        'reason'  理由を書けば確定できる（一時的に超えてよいもの）
   *        'warn'    印だけ（確定はできる）
   */
  function issueKey(rule, staffId, scope) { return rule + '|' + staffId + '|' + scope; }

  function check(input) {
    var st = input.settings || DEFAULT_SETTINGS;
    var period = input.period, store = input.store, dates = periodDates(period);
    var ym = period.slice(0, 7);
    var staffById = {}; input.staff.forEach(function (p) { staffById[p.id] = p; });
    var all = input.shifts;               // 前後の期間も含めた全シフト（両店）
    var overrides = input.overrides || {};
    var issues = [];
    function add(level, rule, staffId, scope, msg, dates_) {
      var key = issueKey(rule, staffId, scope);
      var ov = overrides[key];
      issues.push({ level: level, rule: rule, staffId: staffId, scope: scope, key: key, message: msg,
        dates: dates_ || [], overridden: level === 'reason' && !!(ov && String(ov).trim()), reason: ov || '' });
    }
    var inPeriod = function (iso) { return dates.indexOf(iso) >= 0; };
    var storeStaff = input.staff.filter(function (p) { return p.store === store; });
    var ids = {}; storeStaff.forEach(function (p) { ids[p.id] = true; });
    var mine = all.filter(function (s) { return ids[s.staffId]; });

    // 上限や契約が設定タブに入っていないと、その確認ができないので確定させない
    var hasPart = storeStaff.some(function (p) { return p.kind !== 'monthly'; });
    var notReady = storeStaff.filter(function (p) { return p.kind === 'monthly' && !contractReady(monthlyContract(p, st)); });
    if (hasPart && !(st.partWeekMin > 0 && st.partHalfMin > 0 && st.partMonthMin > 0))
      add('block', 'settings', '', 'part', '設定が未入力です：アルバイトの週・半月・月の上限（設定タブの「設定の上書き」）');
    if (notReady.length)
      add('block', 'settings', '', 'monthly', '設定が未入力です：月給の人の契約（' + notReady.map(function (p) { return p.name; }).join('、') + '。設定タブの「設定の上書き」）');

    // 1日ごと
    mine.filter(function (s) { return inPeriod(s.date); }).forEach(function (s) {
      var p = staffById[s.staffId], name = p.name, d = s.date;
      if (!(s.end > s.start)) { add('block', 'time', s.staffId, d, name + '：' + md(d) + ' 始まりと終わりの時刻が正しくありません', [d]); return; }
      if (s.end > st.maxEndMin) add('block', 'time', s.staffId, d, name + '：' + md(d) + ' 終わりが ' + fmtTime(st.maxEndMin) + ' より遅いです', [d]);
      var req = requiredBreakMin(s.end - s.start), b = brkOf(s);
      if (req && (!b || b.len < req)) add('block', 'break', s.staffId, d, name + '：' + md(d) + ' 休憩が足りません（' + req + '分必要）', [d]);
      if (b && (b.start < s.start + st.breakEdgeMin || b.start + b.len > s.end - st.breakEdgeMin))
        add('block', 'break', s.staffId, d, name + '：' + md(d) + ' 休憩は勤務の途中に入れてください（出勤直後・退勤直前の30分は不可）', [d]);
      var n = netMin(s);
      if (n > st.dailyMaxMin) add(p.allowOvertime ? 'warn' : 'block', 'day8', s.staffId, d,
        name + '：' + md(d) + ' 1日の実働が ' + fmtDur(n) + '（8時間まで）', [d]);
      else if (st.closeMaxMin && s.end >= st.closeStartMin && n > st.closeMaxMin) add(p.allowOvertime ? 'warn' : 'block', 'close', s.staffId, d,
        name + '：' + md(d) + ' 締めまでいる日の実働が ' + fmtDur(n) + '（' + fmtDur(st.closeMaxMin) + 'まで。締めが延びても8時間に収まるように、始まりを遅らせてください）', [d]);
    });

    // 週ごと（期間にかかる週。前後の期間のシフトも数える）
    var weeks = {}; dates.forEach(function (d) { weeks[weekStartOf(d, st.weekStartDow)] = true; });
    Object.keys(weeks).sort().forEach(function (w) {
      var wDates = []; for (var i = 0; i < 7; i++) wDates.push(addDays(w, i));
      storeStaff.forEach(function (p) {
        var ws = all.filter(function (s) { return s.staffId === p.id && wDates.indexOf(s.date) >= 0; });
        if (!ws.length) return;
        var tot = ws.reduce(function (t, s) { return t + netMin(s); }, 0);
        var touched = ws.some(function (s) { return inPeriod(s.date); });
        if (!touched) return;
        var label = md(w) + '〜' + md(addDays(w, 6)) + 'の週';
        var wd = ws.map(function (s) { return s.date; });
        if (tot > st.weekMaxMin) add(p.allowOvertime ? 'warn' : 'block', 'week40', p.id, w, p.name + '：' + label + 'が ' + fmtDur(tot) + '（週40時間まで）', wd);
        if (p.kind !== 'monthly' && st.partWeekMin && tot > st.partWeekMin) add('reason', 'partWeek', p.id, w, p.name + '：' + label + 'が ' + fmtDur(tot) + '（週' + fmtDur(st.partWeekMin) + 'まで）', wd);
        else if (p.kind !== 'monthly' && st.insureWeekMin && st.closeMarginMin) {
          var closes = ws.filter(function (s) { return s.end >= st.closeStartMin; });
          var worst = tot + closes.length * st.closeMarginMin;
          if (closes.length && worst >= st.insureWeekMin) add('warn', 'closeMargin', p.id, w, p.name + '：' + label + 'は予定 ' + fmtDur(tot) + 'ですが、締めが' + st.closeMarginMin + '分ずつ延びると ' + fmtDur(worst) + '（社会保険の線の週' + fmtDur(st.insureWeekMin) + 'に届きます）', closes.map(function (s) { return s.date; }));
        }
        if (p.kind !== 'monthly') st.types.forEach(function (ty) { // 型の回数はアルバイトだけ（2026-12-25 上村さん「月給の人は外す」）
          if (!ty.maxPerWeek) return;
          var c = ws.filter(function (s) { var t = classify(s, p.store, s.date, st); return t && t.key === ty.key; });
          if (c.length > ty.maxPerWeek) add('block', 'type-' + ty.key, p.id, w, p.name + '：' + label + 'の' + ty.label + 'が ' + c.length + '回（週' + ty.maxPerWeek + '回まで）', c.map(function (s) { return s.date; }));
        });
      });
    });

    // 4週間ごと（4週4休。前後の期間のシフトも数える。まだ組んでいない日は休みとして数える）
    var rt = restTerms(st), blocks = {};
    dates.forEach(function (d) { blocks[restBlockStart(d, st)] = true; });
    Object.keys(blocks).sort().forEach(function (b) {
      var bEnd = addDays(b, rt.days - 1);
      storeStaff.forEach(function (p) {
        var days = {};
        all.forEach(function (s) { if (s.staffId === p.id && s.date >= b && s.date <= bEnd && netMin(s) > 0) days[s.date] = true; });
        var ds = Object.keys(days).sort(), off = rt.days - ds.length;
        if (off >= rt.min || !ds.some(function (d) { return inPeriod(d); })) return;
        add('block', 'dayoff', p.id, b, p.name + '：' + md(b) + '〜' + md(bEnd) + 'の4週間の休みが ' + off + '日です（4週間で' + rt.min + '日は休み）', ds.slice(-(rt.min - off)));
      });
    });

    // 半月・月
    var prevYm = prevMonth(ym);
    storeStaff.forEach(function (p) {
      var ps = all.filter(function (s) { return s.staffId === p.id; });
      var half = ps.filter(function (s) { return inPeriod(s.date); }).reduce(function (t, s) { return t + netMin(s); }, 0);
      var monthShifts = ps.filter(function (s) { return monthKey(s.date) === ym; });
      var month = monthShifts.reduce(function (t, s) { return t + netMin(s); }, 0);
      var prev = ps.filter(function (s) { return monthKey(s.date) === prevYm; }).reduce(function (t, s) { return t + netMin(s); }, 0);
      var prevKnown = input.prevMonthMin && input.prevMonthMin[p.id] !== undefined ? input.prevMonthMin[p.id] : prev;
      if (p.kind === 'monthly') {
        var c = monthlyContract(p, st);
        if (!c) return;
        if (c.maxMonthMin && month > c.maxMonthMin) add('block', 'monthHours', p.id, ym, p.name + '：' + ym.replace('-', '年') + '月が ' + fmtDur(month) + '（月' + fmtDur(c.maxMonthMin) + 'まで）');
        if (hasYenTerms(c)) {
          var pr = monthlyPremium(monthShifts, st, c, ps);
          if (pr.premiumYen > c.fixedPremiumYen) add('block', 'premium', p.id, ym,
            p.name + '：残業・深夜の割増が ' + yen(pr.premiumYen) + 'で、固定割増手当 ' + yen(c.fixedPremiumYen) + 'を ' + yen(pr.extraYen) + '超えます（月給に収まりません）');
        }
        return;
      }
      if (st.partHalfMin && half > st.partHalfMin) add('reason', 'partHalf', p.id, period, p.name + '：この半月が ' + fmtDur(half) + '（半月' + fmtDur(st.partHalfMin) + 'まで）');
      if (st.partMonthMin && month > st.partMonthMin) {
        var lim = fmtDur(st.partMonthMin);
        if (prevKnown > st.partMonthMin) add('block', 'partMonth', p.id, ym, p.name + '：先月も' + lim + 'を超えています。今月は' + lim + '以内に戻してください（今月 ' + fmtDur(month) + '）');
        else add('reason', 'partMonth', p.id, ym, p.name + '：' + ym.replace('-', '年') + '月が ' + fmtDur(month) + '（月' + lim + 'まで。翌月は必ず' + lim + '以内）');
      }
    });

    // 希望で「出られない（×）」の日に入れた（印だけ）
    var hopeX = {}; (input.hopes || []).forEach(function (h) { if (h.value === 'x') hopeX[h.staffId + '|' + h.date] = true; });
    mine.filter(function (s) { return inPeriod(s.date) && hopeX[s.staffId + '|' + s.date]; }).forEach(function (s) {
      add('warn', 'hope', s.staffId, s.date, staffById[s.staffId].name + '：' + md(s.date) + ' は希望で「×（出られない）」の日です', [s.date]);
    });

    // 人がいない時間（印だけ）
    dates.forEach(function (d) {
      var o = st.open[store]; if (!o) return;
      var hours = isWeekend(d) ? o.weekend : o.weekday;
      var day = mine.filter(function (s) { return s.date === d; });
      var gaps = [], cur = null;
      for (var t = hours[0]; t < hours[1]; t += 15) {
        var anyone = day.some(function (s) { return onDuty(s, t); });
        if (!anyone) { if (!cur) cur = [t, t + 15]; else cur[1] = t + 15; }
        else if (cur) { gaps.push(cur); cur = null; }
      }
      if (cur) gaps.push(cur);
      gaps.forEach(function (g) {
        var onBreak = day.some(function (s) { var b = brkOf(s); return b && overlap(g[0], g[1], b.start, b.start + b.len) > 0; });
        add('warn', 'cover', 'store', d + '@' + g[0], md(d) + ' ' + fmtTime(g[0]) + '〜' + fmtTime(g[1]) + ' に' + (onBreak ? '休憩中で' : '') + '誰もいません', [d]);
      });
    });

    var blocking = issues.filter(function (x) { return x.level === 'block' || (x.level === 'reason' && !x.overridden); });
    return { issues: issues, canConfirm: blocking.length === 0, blockingCount: blocking.length };
  }

  function md(iso) { return (+iso.slice(5, 7)) + '/' + (+iso.slice(8, 10)); }
  function yen(n) { return n.toLocaleString('ja-JP') + '円'; }

  return {
    DEFAULT_SETTINGS: DEFAULT_SETTINGS,
    parseTime: parseTime, parseRange: parseRange, fmtTime: fmtTime, fmtDur: fmtDur, hoursToMin: hoursToMin, minToHours: minToHours,
    requiredBreakMin: requiredBreakMin, breakFor: breakFor, netMin: netMin, nightMin: nightMin, placeBreaks: placeBreaks,
    breakSlots: breakSlots, openHours: openHours, dayCount: dayCount, onDuty: onDuty, ruleList: ruleList,
    restBlockStart: restBlockStart, holidayWorkDates: holidayWorkDates,
    classify: classify, typeTimes: typeTimes, monthlyPremium: monthlyPremium, monthlyContract: monthlyContract, hasYenTerms: hasYenTerms,
    summarize: summarize, check: check,
    periodDates: periodDates, periodOf: periodOf, weekStartOf: weekStartOf, addDays: addDays, dow: dow,
    monthKey: monthKey, prevMonth: prevMonth, isWeekend: isWeekend, md: md, yen: yen
  };
});
