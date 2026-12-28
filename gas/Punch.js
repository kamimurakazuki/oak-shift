/*
 * 打刻（店の端末）と、打刻・実績の一覧（シフト作成画面）の受け口。
 *
 * 店の端末は「打刻の鍵」（店ごと・pk）で呼ぶ。できるのは：
 *   pView 今日の予定と打刻を見る／pPunch 出勤・休憩・戻り・退勤／pCancel 押した直後の取り消し／pMemo メモ／pClose 締めて日報に入れる
 *   返すのは名前・予定の時刻・休憩・打刻だけ（時給・割増・設定は返さない）
 * シフト作成画面の鍵（k）で呼べるのは：
 *   punchList 期間の一覧（見るだけ）。ここから右は「直す人の鍵」（f）も要る：punchFix 直す（理由が要る）／punchClose 締める／punchNippo 日報に入れ直す
 *
 * 時刻はサーバーの時計で決める（端末の時計は使わない）。
 * 打刻のタブには足すだけ。消す・書き換えることはしない。
 * 版：2026-12-28（早出は理由・自動の退勤・上限・直す人の鍵）
 */

var PUNCH_KEY_PROP_ = { ikebukuro: 'PUNCH_KEY_ikebukuro', sannomiya: 'PUNCH_KEY_sannomiya' };
var FIX_KEY_PROP_ = 'FIX_KEY', FIX_KEY_FOR_PROP_ = 'FIX_KEY_FOR';   // 打刻を直す人の鍵と、その鍵を渡した人の名前
var FIXER_SETTING_ = '打刻を直す人';                               // 設定タブの行（店の名簿と同じ名前を書く）
var NIPPO_SETTING_ = { ikebukuro: '池袋の日報', sannomiya: '三宮の日報' };
var STORE_LABEL_ = { ikebukuro: '池袋', sannomiya: '三宮' };
var ROUTE_DEVICE_ = '打刻端末';
var ROUTE_ADMIN_ = '管理画面';
var ROUTE_AUTO_ = '自動';   // 締めを押し忘れた前の日を、端末の画面が自動で締めた
var NIPPO_COL_LABEL_ = { K: '名前', Q: '出勤予定の始め', T: '出勤予定の終わり', V: '実績の始め', Y: '実績の終わり' };

var PUNCH_KINDS_ = { in: true, rest: true, back: true, out: true };   // 端末で押せる・取り消せるもの

// テストで差し替える
function nowMs_() { return Date.now(); }

function getPunchKey_(store) {
  return String(PropertiesService.getScriptProperties().getProperty(PUNCH_KEY_PROP_[store]) || '');
}

function newId_() { return Utilities.getUuid().replace(/-/g, '').slice(0, 12); }

/* ---------- 打刻のタブ ---------- */

function revMap_(m) { var r = {}; Object.keys(m).forEach(function (k) { r[m[k]] = k; }); return r; }

function rowToEvent_(r) {
  var kinds = revMap_(OakPunch.KIND);
  var kind = kinds[str_(r[5])] || str_(r[5]);
  var modes = revMap_(kind === 'fix' ? OakPunch.FIX_MODE : OakPunch.PUNCH_MODE);
  return {
    id: str_(r[0]), at: str_(r[1]), store: str_(r[2]), day: normDate_(r[3]), staffId: str_(r[4]), kind: kind,
    min: r[6] === '' || r[6] === null ? null : toNum_(r[6]),
    end: r[7] === '' || r[7] === null ? null : toNum_(r[7]),
    mode: modes[str_(r[8])] || str_(r[8]), route: str_(r[9]), by: str_(r[10]), text: str_(r[11]), ref: str_(r[12])
  };
}

function eventToRow_(e) {
  var mode = (e.kind === 'fix' ? OakPunch.FIX_MODE[e.mode] : OakPunch.PUNCH_MODE[e.mode]) || e.mode || '';
  return [e.id, e.at, e.store, e.day, e.staffId || '', OakPunch.KIND[e.kind] || e.kind,
    e.min === null || e.min === undefined ? '' : e.min, e.end === null || e.end === undefined ? '' : e.end,
    mode, e.route || '', e.by || '', e.text || '', e.ref || ''];
}

function makeEvent_(store, day, staffId, kind, extra) {
  var e = { id: newId_(), at: new Date(nowMs_()).toISOString(), store: store, day: day, staffId: staffId || '', kind: kind };
  Object.keys(extra || {}).forEach(function (k) { e[k] = extra[k]; });
  return e;
}

// その店の材料（スタッフ・シフト・打刻）をまとめて読む
function punchBase_(store) {
  return {
    staff: readStaff_(),
    recs: readShiftRecs_(),
    events: readRows_(TAB.punch).map(rowToEvent_).filter(function (e) { return e.store === store && e.id; })
  };
}

function addEvents_(base, list) {
  if (!list.length) return;
  appendRows_(TAB.punch, list.map(eventToRow_));
  list.forEach(function (e) { base.events.push(e); });
}

/* ---------- 1日分の計算 ---------- */

function dayData_(store, day, base) {
  var byId = {};
  base.staff.forEach(function (p) { byId[p.id] = p; });
  var plans = {}, periodFinal = false, period = OakRules.periodOf(day);
  base.recs.forEach(function (x) {
    if (x.layer !== 'final' || x.store !== store) return;
    if (x.period === period) periodFinal = true;
    if (x.shift.date === day) plans[x.shift.staffId] = x.shift;
  });
  var evs = base.events.filter(function (e) { return e.day === day; });
  var byStaff = {};
  evs.forEach(function (e) { if (e.staffId) (byStaff[e.staffId] = byStaff[e.staffId] || []).push(e); });
  var ids = Object.keys(plans);
  Object.keys(byStaff).forEach(function (id) { if (!plans[id]) ids.push(id); });
  var people = ids.map(function (id) {
    var p = byId[id] || { id: id, name: id, order: 9999 };
    var s = plans[id];
    var plan = s ? { start: s.start, end: s.end, brk: s.brk ? { start: s.brk.start, len: s.brk.len } : null } : null;
    var sm = OakPunch.summarizeEvents(byStaff[id] || []);
    return { staffId: id, name: p.name, order: p.order || 0, plan: plan, sm: sm, act: OakPunch.actual(plan, sm) };
  }).filter(function (x) { return x.plan || x.act.state !== 'none' || x.sm.memos.length; });
  people.sort(function (a, b) {
    var sa = a.plan ? a.plan.start : 9999, sb = b.plan ? b.plan.start : 9999;
    return (sa - sb) || (a.order - b.order) || String(a.name).localeCompare(String(b.name), 'ja');
  });
  var closes = evs.filter(function (e) { return e.kind === 'close'; }).sort(function (a, b) { return a.at.localeCompare(b.at); });
  var lastClose = closes.length ? closes[closes.length - 1] : null;
  var fixAt = {};   // 直しは、その場でその人の分を日報に入れる。直しより前に押した記録も、もう済んだこととして数えない
  evs.forEach(function (e) { if (e.kind === 'fix' && !(fixAt[e.staffId] > e.at)) fixAt[e.staffId] = e.at; });
  var afterClose = !!lastClose && evs.some(function (e) {
    return e.kind !== 'close' && e.kind !== 'memo' && e.kind !== 'fix' && e.at > lastClose.at && !(fixAt[e.staffId] >= e.at);
  });
  return { day: day, people: people, lastClose: lastClose, afterClose: afterClose, confirmed: periodFinal };
}

function canCancel_(e, nowMsVal) {
  return !!e && e.route === ROUTE_DEVICE_ && PUNCH_KINDS_[e.kind] === true &&
    nowMsVal - Date.parse(e.at) <= OakPunch.CANCEL_MIN * 60000;
}

// 店の端末に返す形（理由・直した人・時給などは返さない）
function devicePerson_(x, nowMsVal) {
  function pt(e) { return e ? { id: e.id, min: e.min, cancelable: canCancel_(e, nowMsVal) } : null; }
  return {
    staffId: x.staffId, name: x.name, plan: x.plan,
    auto: x.plan ? OakPunch.autoInfo(x.plan, x.sm.in) : null,
    in: pt(x.sm.in), out: pt(x.sm.out), closeout: x.sm.closeout ? { min: x.sm.closeout.min } : null,
    breaks: x.sm.breaks.map(function (b) { return { start: pt(b.start), end: pt(b.end) }; }),
    attend: x.sm.attend ? x.sm.attend.kind : null, fixed: !!x.sm.fix,
    memos: x.sm.memos.map(function (m) { return m.text; }),
    act: { state: x.act.state, start: x.act.start, end: x.act.end, flags: x.act.flags.map(function (f) { return { key: f.key, text: f.text }; }) }
  };
}

function closeInfo_(d) {
  var c = d.lastClose;
  return c ? { at: c.at, route: c.route, ok: c.mode !== 'ng', text: c.text, afterClose: d.afterClose } : null;
}

function deviceDay_(d, nowMsVal) {
  return {
    day: d.day, confirmed: d.confirmed, close: closeInfo_(d),
    people: d.people.map(function (x) { return devicePerson_(x, nowMsVal); })
  };
}

/* ---------- 店の端末 ---------- */

function handlePunchRequest_(req) {
  var store = reqStore_(req);
  var key = getPunchKey_(store);
  if (!key) throw new AppError('この店の打刻の鍵がまだありません。管理者に連絡してください。', 'auth');
  if (typeof req.pk !== 'string' || !safeEqual_(req.pk, key)) throw new AppError('打刻の鍵が違います。管理者から届いたリンクをもう一度開いてください。', 'auth');
  var body;
  switch (String(req.action || '')) {
    case 'pView': body = actionPunchView_(store); break;
    case 'pPunch': body = actionPunch_(req, store); break;
    case 'pCancel': body = actionPunchCancel_(req, store); break;
    case 'pMemo': body = actionPunchMemo_(req, store); break;
    case 'pClose': body = actionPunchClose_(req, store); break;
    default: throw new AppError('知らない操作です。', 'bad');
  }
  var res = { ok: true };
  Object.keys(body).forEach(function (k) { res[k] = body[k]; });
  return res;
}

function actionPunchView_(store) {
  var ms = nowMs_(), now = OakPunch.businessNow(ms), base = punchBase_(store);
  var today = dayData_(store, now.day, base);
  var yDay = OakPunch.addDays(now.day, -1), y = dayData_(store, yDay, base);
  // 締めたあとでも、来た／休みが決まっていない人が残っていれば出す（自動の締めは、その人だけ残して入れる）
  var yNeeds = y.people.length > 0 && (!y.lastClose || y.afterClose || y.lastClose.mode === 'ng' || y.people.some(noPunch_));
  var inToday = {};
  today.people.forEach(function (x) { inToday[x.staffId] = true; });
  var others = base.staff.filter(function (p) { return p.store === store && p.active && !inToday[p.id]; })
    .map(function (p) { return { id: p.id, name: p.name }; });
  var tDay = OakPunch.addDays(now.day, 1), t = dayData_(store, tDay, base);
  var tomorrow = t.people.filter(function (x) { return x.plan; })
    .map(function (x) { return { name: x.name, plan: x.plan }; });
  return {
    store: store, label: STORE_LABEL_[store], day: now.day, nowMin: now.min,
    today: deviceDay_(today, ms),
    prev: yNeeds ? deviceDay_(y, ms) : null,
    // 前の日に日報へ入る時刻（違うときに本人がメモを残せるように、締めたあとも出す）
    yesterday: { day: yDay, people: y.people.map(function (x) { return { staffId: x.staffId, name: x.name, state: x.act.state, start: x.act.start, end: x.act.end }; }) },
    others: others, tomorrow: { day: tDay, confirmed: t.confirmed, people: tomorrow }
  };
}

function reqStaffOfStore_(base, store, staffId, activeOnly) {
  var p = base.staff.filter(function (x) { return x.id === staffId && x.store === store; })[0];
  if (!p || (activeOnly && !p.active)) throw new AppError('その名前が見つかりません。画面を読み込み直してください。', 'bad');
  return p;
}

function actionPunch_(req, store) {
  var kind = req.kind;
  if (PUNCH_KINDS_[kind] !== true) throw new AppError('出勤・休憩・退勤のどれかが分かりません。', 'bad');
  var staffId = String(req.staffId || '');
  return withLock_(function () {
    var ms = nowMs_(), now = OakPunch.businessNow(ms), base = punchBase_(store);
    reqStaffOfStore_(base, store, staffId, true);
    var sm = OakPunch.summarizeEvents(base.events.filter(function (e) { return e.day === now.day && e.staffId === staffId; }));
    var fmt = OakPunch.fmtTime;
    if (kind === 'in' && sm.in) throw new AppError('もう出勤を押しています（' + fmt(sm.in.min) + '）。押し間違いなら、すぐ下の「取り消し」を押してください。', 'bad');
    if (kind === 'in' && (sm.out || sm.closeout)) throw new AppError('今日はもう退勤しています。続けて働くときは、直す人に伝えてください。', 'bad');
    if (kind === 'out' && sm.out) throw new AppError('もう退勤を押しています（' + fmt(sm.out.min) + '）。', 'bad');
    if (kind === 'out' && !sm.in && !sm.closeout) throw new AppError('まだ出勤を押していません。先に「出勤」を押してください。', 'bad');
    var d0 = dayData_(store, now.day, base);
    var x0 = d0.people.filter(function (p) { return p.staffId === staffId; })[0];
    if (kind === 'rest' || kind === 'back') {
      var ng = OakPunch.breakGate(kind, now.min, x0 ? x0.plan : null, sm);
      if (ng) throw new AppError(ng, 'bad');
      return recordPunch_(base, store, now, staffId, kind, { min: now.min, route: ROUTE_DEVICE_ }, ms);
    }
    var reason = req.reason === undefined || req.reason === null || req.reason === '' ? '' : reqMemoText_(req.reason, 200);
    var g = OakPunch.gate(kind, now.min, x0 ? x0.plan : null, sm, { reason: reason, fromPlan: req.fromPlan === true }, d0.confirmed);
    if (g.error) throw new AppError(g.error, g.code, { info: g.info });
    return recordPunch_(base, store, now, staffId, kind, { min: now.min, mode: g.mode, text: g.text, route: ROUTE_DEVICE_ }, ms);
  });
}

function recordPunch_(base, store, now, staffId, kind, extra, ms) {
  addEvents_(base, [makeEvent_(store, now.day, staffId, kind, extra)]);
  var x = dayData_(store, now.day, base).people.filter(function (p) { return p.staffId === staffId; })[0];
  return { recorded: { kind: kind, min: now.min, day: now.day }, person: devicePerson_(x, ms) };
}

function actionPunchCancel_(req, store) {
  var id = String(req.recordId || '');
  return withLock_(function () {
    var ms = nowMs_(), base = punchBase_(store);
    var e = base.events.filter(function (x) { return x.id === id; })[0];
    if (!e) throw new AppError('取り消す記録が見つかりません。画面を読み込み直してください。', 'bad');
    var done = base.events.some(function (x) { return x.kind === 'cancel' && x.ref === id; });
    if (done) throw new AppError('この記録はもう取り消してあります。', 'bad');
    if (!canCancel_(e, ms)) throw new AppError('押してから' + OakPunch.CANCEL_MIN + '分を過ぎたので、ここでは取り消せません。メモに書いて、直す人に伝えてください。', 'bad');
    // 取り消せるのは、その人が最後に押したものだけ（休憩のあとに出勤だけ消える、などを防ぐ）
    var gone = {};
    base.events.forEach(function (x) { if (x.kind === 'cancel') gone[x.ref] = true; });
    var later = base.events.some(function (x) { return x.staffId === e.staffId && x.day === e.day && PUNCH_KINDS_[x.kind] === true && !gone[x.id] && x.at > e.at; });
    if (later) throw new AppError('このあとに押した記録があります。先にそちらを取り消してください。', 'bad');
    addEvents_(base, [makeEvent_(store, e.day, e.staffId, 'cancel', { ref: id, route: ROUTE_DEVICE_ })]);
    return { cancelled: id };
  });
}

function reqMemoText_(v, max) {
  var s = String(v === null || v === undefined ? '' : v).replace(/\s+/g, ' ').trim();
  if (!s) throw new AppError('書く内容が空です。', 'bad');
  if (s.length > max) throw new AppError(max + '文字までで書いてください。', 'bad');
  return s;
}

// 端末から触れる日は、今日と前の日だけ
function reqDeviceDay_(req) {
  var now = OakPunch.businessNow(nowMs_()), d = String(req.day || '');
  if (d !== now.day && d !== OakPunch.addDays(now.day, -1)) throw new AppError('今日か前の日だけ選べます。画面を読み込み直してください。', 'bad');
  return d;
}

function actionPunchMemo_(req, store) {
  var day = reqDeviceDay_(req), staffId = String(req.staffId || ''), text = reqMemoText_(req.text, 200);
  return withLock_(function () {
    var base = punchBase_(store);
    reqStaffOfStore_(base, store, staffId, false);
    addEvents_(base, [makeEvent_(store, day, staffId, 'memo', { text: text, route: ROUTE_DEVICE_ })]);
    return { saved: true };
  });
}

function actionPunchClose_(req, store) {
  var day = reqDeviceDay_(req);
  if (req.auto === true && day === OakPunch.businessNow(nowMs_()).day) throw new AppError('自動で締めるのは前の日だけです。', 'bad');
  return closeDay_(store, day, req.attend, req.auto === true ? ROUTE_AUTO_ : ROUTE_DEVICE_, '');
}

/* ---------- 締める ---------- */

// 予定があるのに出勤も退勤も押していなくて、来た／休みも決まっていない人
function noPunch_(x) { return !!x.plan && !x.sm.in && !x.sm.out && !x.sm.closeout && !x.sm.attend && !x.sm.fix; }

// 来た／休みを決め、退勤を押していない人を自動の退勤（予定の終わり）にして、日報に入れる
function closeDay_(store, day, attend, route, by, force) {
  return withLock_(function () {
    var base = punchBase_(store);
    var d = dayData_(store, day, base);
    if (!d.people.length) throw new AppError('この日は予定も打刻もありません。', 'bad');
    // 自動の締めは、まだ締めていない日か、締めたあとに押した記録がある日だけ（画面が2つ開いていても1回で済むように）
    if (route === ROUTE_AUTO_ && d.lastClose && !d.afterClose) return { day: day, nippo: null, skipped: true, result: deviceDay_(d, nowMs_()) };
    var add = [], missing = [];
    d.people.forEach(function (x) {
      if (!noPunch_(x)) return;
      var a = attend && attend[x.staffId];
      if (a === 'present' || a === 'absent') add.push(makeEvent_(store, day, x.staffId, a, { route: route, by: by || '' }));
      else missing.push(x.name);
    });
    if (missing.length && route !== ROUTE_AUTO_) throw new AppError('出勤も退勤も押していない人がいます。来たか休みかを選んでください：' + missing.join('、'), 'blocked', { names: missing });
    d.people.forEach(function (x) {
      if (x.plan && !x.sm.fix && (x.sm.in) && !x.sm.out && !x.sm.closeout) {
        add.push(makeEvent_(store, day, x.staffId, 'closeout', { min: OakPunch.autoInfo(x.plan, x.sm.in).end, route: route, by: by || '' }));
      }
    });
    addEvents_(base, add);
    d = dayData_(store, day, base);
    var nippo = tryWriteNippo_(store, day, d.people, route, !!force, null);
    addEvents_(base, [makeEvent_(store, day, '', 'close', { mode: nippo.ok ? 'ok' : 'ng', text: nippoSummary_(nippo), route: route, by: by || '' })]);
    d = dayData_(store, day, base);
    return { day: day, nippo: nippo, result: deviceDay_(d, nowMs_()) };
  });
}

function tryWriteNippo_(store, day, people, route, force, onlyIds) {
  try {
    return writeNippoDay_(store, day, people, route, force, onlyIds);
  } catch (err) {
    if (err && err.isAppError) return { ok: false, error: err.message };
    try { console.error('oak-shift nippo error: ' + (err && err.stack ? err.stack : err)); } catch (ignore) {}
    return { ok: false, error: '日報に書くところでエラーが起きました。打刻は残っています。' };
  }
}

function nippoSummary_(n) {
  if (!n.ok) return '日報に入れられませんでした：' + n.error;
  var t = '日報に ' + n.people + '人';
  if (n.conflicts.length) t += '・手で書いた所と違う ' + n.conflicts.length + '件';
  if (n.noRoom.length) t += '・欄が足りない ' + n.noRoom.join('、');
  if (n.badName && n.badName.length) t += '・日報の名前の選択肢に無い ' + n.badName.join('、');
  if (n.pending.length) t += '・入れていない ' + n.pending.join('、');
  if (n.partial.length) t += '・片方の時刻だけ ' + n.partial.join('、');
  return t;
}

/* ---------- 日報に書く ---------- */

function lastNippoWrites_(store, day) {
  var m = {};
  readRows_(TAB.nippoLog).forEach(function (r) {
    if (str_(r[1]) === store && normDate_(r[2]) === day) m[toNum_(r[4]) + '|' + str_(r[5])] = str_(r[6]);
  });
  return m;
}

function writeNippoDay_(store, day, people, route, force, onlyIds) {
  var id = getSetting_(NIPPO_SETTING_[store]);
  if (!id) throw new AppError('設定タブの「' + NIPPO_SETTING_[store] + '」が空です。打刻は残っています。', 'nippo');
  var ss;
  try { ss = SpreadsheetApp.openById(id); } catch (e) { throw new AppError('日報のファイルを開けませんでした。打刻は残っています。', 'nippo'); }
  var tab = OakPunch.nippoTab(day), sh = ss.getSheetByName(tab);
  if (!sh) throw new AppError('日報に「' + tab + '」のタブがありません。打刻は残っているので、タブができたら「日報に入れ直す」を押してください。', 'nippo');
  var pos = OakPunch.nippoRows(day);
  var dt = String(sh.getRange(pos.dateRow, 3).getDisplayValue()).trim();
  if (dt !== OakPunch.nippoDateText(day)) {
    throw new AppError('日報「' + tab + '」の ' + pos.dateRow + '行目の日付が「' + dt + '」で、' + OakPunch.nippoDateText(day) + ' と合わないため、書くのを止めました。打刻は残っています。', 'nippo');
  }
  var disp = sh.getRange(pos.first, 1, pos.count, 25).getDisplayValues();
  var rows = disp.map(function (r, i) { return { row: pos.first + i, K: r[10], Q: r[16], T: r[19], V: r[21], Y: r[24] }; });
  var last = lastNippoWrites_(store, day);
  var ppl = [], pending = [], partial = [];
  people.forEach(function (x) {
    if (onlyIds && !onlyIds[x.staffId]) return;
    var w = OakPunch.nippoWant(x.name, x.plan, x.act);
    if (w) ppl.push({ staffId: x.staffId, name: x.name, want: w });
    else if (x.act.state === 'pending') pending.push(x.name);
    if (x.act.state === 'work' && (x.act.start === null || x.act.end === null)) partial.push(x.name);
  });
  // 日報の名前の欄の選択肢に無い名前は書かない（入力の決まりで弾かれると、ほかの人の書き込みまで止まるため。2026-12-24 写しで確かめた）
  var choices = nippoNameChoices_(sh.getRange(pos.first, OakPunch.NIPPO_COL.K)), badName = [];
  if (choices) {
    var onSheet = {};
    rows.forEach(function (r) { var n = OakPunch.normCell('K', r.K); if (n) onSheet[n] = true; });
    ppl = ppl.filter(function (p) {
      var n = OakPunch.normCell('K', p.name);
      if (!p.want.K || choices[n] || onSheet[n]) return true;
      badName.push(p.name);
      return false;
    });
  }
  var plan = OakPunch.planNippo(rows, last, ppl, force);
  var at = new Date(nowMs_()).toISOString(), log = [], who = {};
  // 途中で書けなかった（保護など）ときも、そこまで書いた分は控えに残す（次に「手で書いた値」と見なさないように）
  try {
    plan.writes.forEach(function (w) {
      var v = w.value === '' ? '' : (OakPunch.NIPPO_TIME[w.col] ? w.value / 1440 : String(w.value));
      sh.getRange(w.row, OakPunch.NIPPO_COL[w.col]).setValue(v);
      log.push([at, store, day, w.staffId, w.row, w.col, w.value === '' ? '' : OakPunch.normCell(w.col, w.value), w.prev, route]);
      who[w.staffId] = true;
    });
    SpreadsheetApp.flush();   // 書けなかったことが後で分かる場合があるので、ここで確かめる
  } catch (e) {
    try { if (log.length) appendRows_(TAB.nippoLog, log); } catch (ignore) {}
    // setValue の途中で止まったら、その行が分かる。最後の確かめ（flush）で止まったら、どこまで書けたかは分からない
    var stop = plan.writes[log.length];
    throw new AppError('日報' + (stop ? 'の ' + stop.row + '行目' : '') + 'に書けませんでした（保護されている・入力の決まりに合わないなど）。' +
      (stop ? (log.length ? log.length + '件は書きました。' : '') : '一部は書けていないことがあります。') + '打刻は残っています。', 'nippo');
  }
  if (log.length) appendRows_(TAB.nippoLog, log);
  var names = {};
  ppl.forEach(function (p) { names[p.staffId] = p.name; });
  return {
    ok: true, tab: tab, people: ppl.length, changed: Object.keys(who).length, writes: plan.writes.length,
    conflicts: plan.conflicts.map(function (c) {
      return { staffId: c.staffId, name: c.name, col: NIPPO_COL_LABEL_[c.col] || c.col, cur: c.cur,
        want: c.want === '' ? '（空）' : (OakPunch.NIPPO_TIME[c.col] ? OakPunch.fmtTime(c.want) : String(c.want)) };
    }),
    noRoom: plan.noRoom, badName: badName, pending: pending, partial: partial
  };
}

// 日報の名前の欄の選択肢。一覧に無い名前を弾く決まりのときだけ返す（弾かないなら null）
function nippoNameChoices_(range) {
  var dv = null;
  try { dv = range.getDataValidation ? range.getDataValidation() : null; } catch (e) { dv = null; }
  if (!dv || dv.getAllowInvalid()) return null;
  var type = String(dv.getCriteriaType()), cv = dv.getCriteriaValues() || [], list;
  if (type === 'VALUE_IN_LIST') list = cv[0] || [];
  else if (type === 'VALUE_IN_RANGE') list = cv[0] ? cv[0].getValues().reduce(function (a, r) { return a.concat(r); }, []) : [];
  else return null;
  var m = {};
  list.forEach(function (x) { var n = OakPunch.normCell('K', x); if (n) m[n] = true; });
  return m;
}

/* ---------- シフト作成画面から（鍵 k） ---------- */

function reqPastDay_(req) {
  var d = normDate_(req.day);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new AppError('日付が正しくありません。', 'bad');
  if (d > OakPunch.businessNow(nowMs_()).day) throw new AppError('まだ来ていない日です。', 'bad');
  return d;
}

function adminPerson_(x) {
  function pt(e) { return e ? { min: e.min, at: e.at, route: e.route, by: e.by } : null; }
  var f = x.sm.fix;
  return {
    staffId: x.staffId, name: x.name, plan: x.plan,
    in: pt(x.sm.in), out: pt(x.sm.out), closeout: pt(x.sm.closeout),
    breaks: x.sm.breaks.map(function (b) { return { start: b.start.min, end: b.end ? b.end.min : null }; }),
    attend: x.sm.attend ? { kind: x.sm.attend.kind, at: x.sm.attend.at, route: x.sm.attend.route, by: x.sm.attend.by } : null,
    fix: f ? { mode: f.mode, start: f.min, end: f.end, reason: f.text, by: f.by, at: f.at } : null,
    memos: x.sm.memos,
    act: { state: x.act.state, start: x.act.start, end: x.act.end, src: x.act.src, flags: x.act.flags.map(function (g) { return g.text; }) }
  };
}

function actionPunchList_(req) {
  var store = reqStore_(req), period = reqPeriod_(req), base = punchBase_(store);
  var today = OakPunch.businessNow(nowMs_()).day;
  var days = OakRules.periodDates(period).filter(function (d) { return d <= today; }).map(function (day) {
    var d = dayData_(store, day, base);
    return { day: day, confirmed: d.confirmed, close: closeInfo_(d), people: d.people.map(adminPerson_) };
  });
  var fx = fixerInfo_(req);
  return { today: today, days: days, fixer: { name: fx.name, can: fx.can } };
}

// 打刻を直す・管理画面から締める・日報に入れ直すのは、「直す人の鍵」（f）を持つ人だけ（2026-12-28 決定）
//  ・直した人の名前は、画面から送られた名前を使わない。設定タブの「打刻を直す人」の名前を記録する
//  ・設定タブの名前を変えると、前の人の鍵はその場で使えなくなる（Setup.js で新しい鍵を作る）
function fixerInfo_(req) {
  var props = PropertiesService.getScriptProperties(), name = getSetting_(FIXER_SETTING_);
  var key = String(props.getProperty(FIX_KEY_PROP_) || ''), ready = !!(name && key && props.getProperty(FIX_KEY_FOR_PROP_) === name);
  return { name: name, ready: ready, can: ready && typeof req.f === 'string' && safeEqual_(req.f, key) };
}
function reqFixer_(req) {
  var x = fixerInfo_(req);
  if (!x.ready) throw new AppError('打刻を直す人がまだ決まっていません。管理者に連絡してください。', 'fixer');
  if (!x.can) throw new AppError('打刻を直せるのは ' + x.name + ' さんだけです。', 'fixer');
  return x.name;
}

function actionPunchFix_(req) {
  var by = reqFixer_(req);
  var store = reqStore_(req), day = reqPastDay_(req), staffId = String(req.staffId || '');
  var mode = String(req.mode || '');
  if (!OakPunch.FIX_MODE[mode]) throw new AppError('直し方を選んでください。', 'bad');
  var reason = reqMemoText_(req.reason, 200);
  var extra = { mode: mode, text: reason, by: by, route: ROUTE_ADMIN_ };
  if (mode === 'manual') {
    if (!OakPunch.isMin(req.start) || !OakPunch.isMin(req.end) || req.end <= req.start) throw new AppError('始めと終わりの時刻が正しくありません。', 'bad');
    extra.min = req.start; extra.end = req.end;
  }
  return withLock_(function () {
    var base = punchBase_(store);
    reqStaffOfStore_(base, store, staffId, false);
    var before = dayData_(store, day, base);
    var x0 = before.people.filter(function (p) { return p.staffId === staffId; })[0];
    if (mode === 'plan' && !(x0 && x0.plan)) throw new AppError('この人はこの日の確定シフトが無いので「予定どおり」にはできません。', 'bad');
    addEvents_(base, [makeEvent_(store, day, staffId, 'fix', extra)]);
    var d = dayData_(store, day, base), nippo = null;
    if (d.lastClose) {
      var only = {}; only[staffId] = true;
      nippo = tryWriteNippo_(store, day, d.people, ROUTE_ADMIN_, !!req.force, only);
      // 直しが日報に入らなかったら、その日に「日報に入れられませんでした」を残す（あとで「日報に入れ直す」を押せるように）
      if (!nippo.ok) addEvents_(base, [makeEvent_(store, day, '', 'close', { mode: 'ng', text: '直し：' + nippoSummary_(nippo), route: ROUTE_ADMIN_, by: by })]);
    }
    var x = d.people.filter(function (p) { return p.staffId === staffId; })[0];
    return { person: x ? adminPerson_(x) : null, nippo: nippo };
  });
}

function actionPunchCloseAdmin_(req) {
  var by = reqFixer_(req), store = reqStore_(req), day = reqPastDay_(req);
  return closeDay_(store, day, req.attend, ROUTE_ADMIN_, by, !!req.force);
}

// 締めたあとに、日報に入れ直す（タブができた・上書きする と決めた とき）
function actionPunchNippo_(req) {
  var by = reqFixer_(req), store = reqStore_(req), day = reqPastDay_(req);
  var only = null;
  if (req.staffId) { only = {}; only[String(req.staffId)] = true; }
  return withLock_(function () {
    var base = punchBase_(store), d = dayData_(store, day, base);
    if (!d.lastClose) throw new AppError('この日はまだ締めていません。先に「この日を締める」を押してください。', 'bad');
    var nippo = tryWriteNippo_(store, day, d.people, ROUTE_ADMIN_, !!req.force, only);
    addEvents_(base, [makeEvent_(store, day, '', 'close', { mode: nippo.ok ? 'ok' : 'ng', text: '入れ直し：' + nippoSummary_(nippo), route: ROUTE_ADMIN_, by: by })]);
    return { nippo: nippo };
  });
}
