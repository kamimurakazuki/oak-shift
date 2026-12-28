/*
 * 保存先：このスプレッドシートのタブ。無ければ見出しつきで作る。
 * 日付・期間・ID などは Sheets が日付や数字に変えないよう、書く前に書式を '@'（文字列）にする。
 * 読むときは必ず型をそろえる（String / Number / 真偽）。
 */

var TAB = { settings: '設定', staff: 'スタッフ', shift: 'シフト', period: '期間', hope: '希望', log: '履歴', punch: '打刻', nippoLog: '日報の書き込み' };

// text：文字列にする列（1 始まり）
var SCHEMA = {
  '設定': { headers: ['項目', '値'], text: [1, 2] },
  'スタッフ': { headers: ['id', '店舗', '名前', 'シフト表の名前', '区分', '8時間超OK', '並び順', '在籍'], text: [1, 2, 3, 4, 5] },
  'シフト': { headers: ['層', '店舗', '期間', '日付', 'staffId', '開始', '終了', '休憩開始', '休憩分', '休憩を手で動かした', 'メモ'], text: [1, 2, 3, 4, 5, 11] },
  // 作成中2（別の案）の番号と理由は、作成中1のものと混ざらないように別の列に持つ
  '期間': { headers: ['店舗', '期間', '状態', 'rev', '確定日時', '理由JSON', '希望タブ', '作成中2のrev', '作成中2の理由JSON'], text: [1, 2, 3, 5, 6, 7, 9] },
  '希望': { headers: ['店舗', '期間', 'staffId', '日付', '値JSON'], text: [1, 2, 3, 4, 5] },
  '履歴': { headers: ['日時', '操作', '店舗', '期間', '内容'], text: [1, 2, 3, 4, 5] },
  // 打刻：足すだけ（消さない・書き換えない）。取り消し・直しも新しい行
  '打刻': { headers: ['記録ID', '記録日時', '店舗', '営業日', 'staffId', '種類', '時刻', '終わり', '方法', '経路', '入力者', '内容', '参照'], text: [1, 2, 3, 4, 5, 6, 9, 10, 11, 12, 13] },
  // 日報に書いた値の控え（次に書くとき、手で直された所を上書きしないために見る）
  '日報の書き込み': { headers: ['日時', '店舗', '営業日', 'staffId', '行', '列', '書いた値', '前の値', '経路'], text: [1, 2, 3, 4, 6, 7, 8, 9] }
};

var SETTING_ROWS_ = [['鍵', ''], ['池袋のシフト表', ''], ['三宮のシフト表', ''], ['設定の上書き', ''], ['池袋の日報', ''], ['三宮の日報', '']];

// 設定タブに無い行だけを下に足す（今ある行の場所と中身は変えない）
function ensureSettingRows_() {
  var sh = ensureSheet_(TAB.settings);
  var add = SETTING_ROWS_.filter(function (r) { return !findSettingRow_(sh, r[0]); });
  if (add.length) writeBlock_(sh, TAB.settings, Math.max(sh.getLastRow(), 1) + 1, add);
  return add.length;
}

/* ---------- タブの読み書き ---------- */

function ensureSheet_(name) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (sh) return sh;
  var def = SCHEMA[name];
  sh = ss.insertSheet(name);
  var maxRows = sh.getMaxRows();
  def.text.forEach(function (c) { sh.getRange(1, c, maxRows, 1).setNumberFormat('@'); });
  sh.getRange(1, 1, 1, def.headers.length).setValues([def.headers]);
  if (name === TAB.settings) writeBlock_(sh, name, 2, SETTING_ROWS_);
  return sh;
}

// 前からあるタブに、あとから足した列の見出しを入れる（見出しが空の所だけ。中身は変えない）
function ensureHeaders_(name) {
  var sh = ensureSheet_(name), heads = SCHEMA[name].headers;
  var cur = sh.getRange(1, 1, 1, heads.length).getValues()[0];
  heads.forEach(function (h, i) { if (cur[i] === '' || cur[i] === null) sh.getRange(1, i + 1, 1, 1).setValues([[h]]); });
}

function writeBlock_(sh, name, startRow, rows) {
  if (!rows.length) return;
  var def = SCHEMA[name], need = startRow + rows.length - 1, max = sh.getMaxRows();
  if (need > max) sh.insertRowsAfter(max, need - max);
  def.text.forEach(function (c) { sh.getRange(startRow, c, rows.length, 1).setNumberFormat('@'); });
  sh.getRange(startRow, 1, rows.length, def.headers.length).setValues(rows);
}

function readRows_(name) {
  var sh = ensureSheet_(name), last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 1, last - 1, SCHEMA[name].headers.length).getValues();
}

// 見出しの下を rows で置き換える（先に新しい中身を書き、余った古い行だけ消す）
function replaceRows_(name, rows) {
  var sh = ensureSheet_(name), n = SCHEMA[name].headers.length, last = sh.getLastRow();
  writeBlock_(sh, name, 2, rows);
  var tail = last - (1 + rows.length);
  if (tail > 0) sh.getRange(2 + rows.length, 1, tail, n).clearContent();
}

function appendRows_(name, rows) {
  var sh = ensureSheet_(name);
  writeBlock_(sh, name, Math.max(sh.getLastRow(), 1) + 1, rows);
}

function appendLog_(op, store, period, text) {
  appendRows_(TAB.log, [[new Date().toISOString(), op, store || '', period || '', String(text || '')]]);
}

/* ---------- 値の型そろえ ---------- */

function isDate_(v) { return Object.prototype.toString.call(v) === '[object Date]'; }

function str_(v) {
  if (v === null || v === undefined) return '';
  if (isDate_(v)) return Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM-dd');
  return String(v);
}

function normDate_(v) {
  if (isDate_(v)) return Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM-dd');
  var s = String(v === null || v === undefined ? '' : v).trim();
  var m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : s;
}

// 期間 '2026-12-1' が日付に化けていたときの救済（'yyyy-MM-d' に戻す）
function normPeriod_(v) {
  if (isDate_(v)) return Utilities.formatDate(v, 'Asia/Tokyo', 'yyyy-MM-d');
  return String(v === null || v === undefined ? '' : v).trim();
}

function toBool_(v) { return v === true || String(v).toUpperCase() === 'TRUE'; }

function toNum_(v) { var n = Number(v); return isFinite(n) ? n : 0; }

function parseJson_(s, fallback) {
  if (s === null || s === undefined || s === '') return fallback;
  try { return JSON.parse(String(s)); } catch (e) { return fallback; }
}

/* ---------- 設定 ---------- */

function findSettingRow_(sh, label) {
  var last = sh.getLastRow();
  if (last < 1) return null;
  var vals = sh.getRange(1, 1, last, 2).getValues();   // 手で作ったタブは 1 行目から書かれていることがあるので 1 行目から見る
  for (var i = 0; i < vals.length; i++) {
    if (String(vals[i][0]).trim() === label) return { row: i + 1, value: vals[i][1] };
  }
  return null;
}

function getSetting_(label) {
  var f = findSettingRow_(ensureSheet_(TAB.settings), label);
  return f ? String(f.value === null || f.value === undefined ? '' : f.value).trim() : '';
}

function settingsOverride_() {
  var o = parseJson_(getSetting_('設定の上書き'), {});
  return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
}

function deepMerge_(base, over) {
  Object.keys(over).forEach(function (k) {
    var a = base[k], b = over[k];
    if (a && b && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) deepMerge_(a, b);
    else base[k] = b;
  });
  return base;
}

// check には「規定値に上書きを重ねた完全な設定」を渡す（check は足りない項目を補わない）
function mergedSettings_() {
  var base = JSON.parse(JSON.stringify(OakRules.DEFAULT_SETTINGS));
  return deepMerge_(base, settingsOverride_());
}

/* ---------- スタッフ ---------- */

function rowToStaff_(r) {
  return {
    id: str_(r[0]), store: str_(r[1]), name: str_(r[2]), sheetName: str_(r[3]),
    kind: str_(r[4]) === 'monthly' ? 'monthly' : 'part',
    allowOvertime: toBool_(r[5]), order: toNum_(r[6]), active: toBool_(r[7])
  };
}

function staffToRow_(p) {
  return [p.id, p.store, p.name, p.sheetName || '', p.kind, !!p.allowOvertime, p.order, !!p.active];
}

function sortStaff_(list) {
  return list.slice().sort(function (a, b) { return a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); });
}

function readStaff_() { return sortStaff_(readRows_(TAB.staff).map(rowToStaff_)); }

function actionStaffSave_(req) {
  if (!Array.isArray(req.staff)) throw new AppError('スタッフの一覧がありません。', 'bad');
  if (req.staff.length > 300) throw new AppError('スタッフの数が多すぎます。', 'bad');
  return withLock_(function () {
    var seen = {}, out = [];
    req.staff.forEach(function (p, i) {
      if (!p || typeof p !== 'object') throw new AppError('スタッフの形が正しくありません。', 'bad');
      var name = String(p.name === undefined || p.name === null ? '' : p.name).trim();
      if (!name) throw new AppError((i + 1) + '人目の名前が空です。', 'bad');
      if (STORES_.indexOf(p.store) < 0) throw new AppError(name + 'さんの店舗が正しくありません。', 'bad');
      var id = p.id === undefined || p.id === null ? '' : String(p.id).trim();
      if (!id) id = 's' + Utilities.getUuid().replace(/-/g, '').slice(0, 8);
      if (seen[id]) throw new AppError('スタッフの id が重なっています。', 'bad');
      seen[id] = true;
      out.push({
        id: id, store: p.store, name: name, sheetName: String(p.sheetName || '').trim(),
        kind: p.kind === 'monthly' ? 'monthly' : 'part', allowOvertime: !!p.allowOvertime,
        order: isNum_(p.order) ? p.order : i + 1, active: p.active === undefined ? true : !!p.active
      });
    });
    // 画面は在籍の人だけを持っているので、送られてこなかった人（在籍を外した人など）は消さずに残す
    readStaff_().forEach(function (p) { if (!seen[p.id]) out.push(p); });
    out = sortStaff_(out);
    replaceRows_(TAB.staff, out.map(staffToRow_));
    appendLog_('スタッフ保存', '', '', out.length + '人');
    return { staff: out };
  });
}

/* ---------- シフト行 ---------- */

// シフト 1 行 ⇄ オブジェクト。load・confirm・前月の合計はすべてここを通す
function rowToShiftRec_(r) {
  var hasBrk = r[7] !== '' && r[7] !== null && r[8] !== '' && r[8] !== null && toNum_(r[8]) > 0;
  return {
    layer: str_(r[0]), store: str_(r[1]), period: normPeriod_(r[2]),
    shift: {
      staffId: str_(r[4]), date: normDate_(r[3]), start: toNum_(r[5]), end: toNum_(r[6]),
      brk: hasBrk ? { start: toNum_(r[7]), len: toNum_(r[8]) } : null,
      brkManual: toBool_(r[9]), note: str_(r[10])
    }
  };
}

function shiftToRow_(layer, store, period, s) {
  return [layer, store, period, s.date, s.staffId, s.start, s.end,
    s.brk ? s.brk.start : '', s.brk ? s.brk.len : '', !!s.brkManual, s.note || ''];
}

function readShiftRecs_() { return readRows_(TAB.shift).map(rowToShiftRec_); }

function recsToRows_(recs) {
  return recs.map(function (x) { return shiftToRow_(x.layer, x.store, x.period, x.shift); });
}

function validateShifts_(list, period) {
  if (!Array.isArray(list)) throw new AppError('シフトの一覧がありません。', 'bad');
  if (list.length > 3000) throw new AppError('シフトの数が多すぎます。', 'bad');
  var dates = {};
  OakRules.periodDates(period).forEach(function (d) { dates[d] = true; });
  var seen = {};
  return list.map(function (s) {
    if (!s || typeof s !== 'object') throw new AppError('シフトの形が正しくありません。', 'bad');
    var staffId = s.staffId === undefined || s.staffId === null ? '' : String(s.staffId);
    if (!staffId) throw new AppError('シフトに staffId がありません。', 'bad');
    if (typeof s.date !== 'string' || !dates[s.date]) throw new AppError('この期間に無い日付のシフトがあります（' + String(s.date).slice(0, 12) + '）。', 'bad');
    if (!isNum_(s.start) || !isNum_(s.end)) throw new AppError('シフトの時刻が数字ではありません（' + s.date + '）。', 'bad');
    var k = staffId + '|' + s.date;
    if (seen[k]) throw new AppError('同じ人の同じ日のシフトが2つあります（' + s.date + '）。', 'bad');
    seen[k] = true;
    var brk = null;
    if (s.brk !== null && s.brk !== undefined) {
      if (typeof s.brk !== 'object' || !isNum_(s.brk.start) || !isNum_(s.brk.len)) throw new AppError('休憩の形が正しくありません（' + s.date + '）。', 'bad');
      if (s.brk.len > 0) brk = { start: s.brk.start, len: s.brk.len };
    }
    return { staffId: staffId, date: s.date, start: s.start, end: s.end, brk: brk, brkManual: !!s.brkManual, note: String(s.note || '').slice(0, 200) };
  });
}

function cleanOverrides_(o) {
  var out = {};
  if (o && typeof o === 'object' && !Array.isArray(o)) {
    Object.keys(o).slice(0, 500).forEach(function (k) {
      var v = o[k];
      if (typeof v === 'string' && v.trim()) out[String(k).slice(0, 100)] = v.slice(0, 200);
    });
  }
  return out;
}

/* ---------- 期間 ---------- */

function rowToPeriod_(r) {
  var at = r[4];
  return {
    store: str_(r[0]), period: normPeriod_(r[1]), status: str_(r[2]) === 'final' ? 'final' : 'draft',
    rev: toNum_(r[3]), confirmedAt: isDate_(at) ? at.toISOString() : str_(at),
    overrides: parseJson_(r[5], {}), hopeTab: str_(r[6]),
    rev2: toNum_(r[7]), overrides2: parseJson_(r[8], {})
  };
}

function periodToRow_(p) {
  return [p.store, p.period, p.status, p.rev, p.confirmedAt || '', JSON.stringify(p.overrides || {}), p.hopeTab || '',
    p.rev2 || 0, JSON.stringify(p.overrides2 || {})];
}

function defaultPeriod_(store, period) {
  return { store: store, period: period, status: 'draft', rev: 0, confirmedAt: '', overrides: {}, hopeTab: '', rev2: 0, overrides2: {} };
}

function readPeriod_(store, period) {
  var rows = readRows_(TAB.period);
  for (var i = 0; i < rows.length; i++) {
    var p = rowToPeriod_(rows[i]);
    if (p.store === store && p.period === period) return p;
  }
  return defaultPeriod_(store, period);
}

// 見つかれば置き換え、無ければ足す
function writePeriod_(info) {
  var rows = readRows_(TAB.period), done = false;
  var out = rows.map(function (r) {
    var p = rowToPeriod_(r);
    if (p.store === info.store && p.period === info.period) { done = true; return periodToRow_(info); }
    return periodToRow_(p);
  });
  if (!done) out.push(periodToRow_(info));
  replaceRows_(TAB.period, out);
}

/* ---------- 希望 ---------- */

function readHopes_(store, period) {
  return readRows_(TAB.hope).filter(function (r) {
    return str_(r[0]) === store && normPeriod_(r[1]) === period;
  }).map(function (r) {
    return { staffId: str_(r[2]), date: normDate_(r[3]), value: parseJson_(r[4], null) };
  }).filter(function (h) { return h.value !== null; });
}

/* ---------- load / confirm の共通の材料 ---------- */

// 層：'draft'＝作成中1、'draft2'＝作成中2（別の案）、'final'＝確定。
// 作成中2は画面で見比べるためだけのもの。確定・打刻・freee・前後の期間の時間の計算では使わない（どれも 'draft' か 'final' だけを読む）
function isOwnRec_(x, layer, store, period) { return x.layer === layer && x.store === store && x.period === period; }

function assemble_(store, period) {
  var ym = period.slice(0, 7), dates = OakRules.periodDates(period);
  var lo = OakRules.prevMonth(ym) + '-01', hi = OakRules.addDays(dates[dates.length - 1], 7);
  var allStaff = readStaff_();
  var staff = allStaff.filter(function (p) { return p.active; });
  var recs = readShiftRecs_();
  var drafts = recs.filter(function (x) { return x.layer === 'draft' && x.shift.date >= lo && x.shift.date <= hi; });
  var info = readPeriod_(store, period);
  return {
    staff: staff,
    recs: recs,
    shifts: drafts.map(function (x) { return x.shift; }),
    shifts2: recs.filter(function (x) { return isOwnRec_(x, 'draft2', store, period); }).map(function (x) { return x.shift; }),
    final: recs.filter(function (x) { return x.layer === 'final' && x.store === store && x.period === period; }).map(function (x) { return x.shift; }),
    info: info,
    prevMonthMin: prevMonthMin_(staff, recs, ym)
  };
}

// 前月の実働（分）。その店に前月の確定があれば確定、なければ作成中から数える
function prevMonthMin_(staff, recs, ym) {
  var pm = OakRules.prevMonth(ym), hasFinal = {}, byId = {}, sums = {};
  staff.forEach(function (p) { byId[p.id] = p; sums[p.id] = 0; });
  recs.forEach(function (x) {
    if (x.layer === 'final' && OakRules.monthKey(x.shift.date) === pm) hasFinal[x.store] = true;
  });
  recs.forEach(function (x) {
    var p = byId[x.shift.staffId];
    if (!p || OakRules.monthKey(x.shift.date) !== pm) return;
    if (x.layer !== (hasFinal[p.store] ? 'final' : 'draft')) return;
    sums[p.id] += OakRules.netMin(x.shift);
  });
  return sums;
}

function actionLoad_(req) {
  var store = reqStore_(req), period = reqPeriod_(req);
  var a = assemble_(store, period);
  return {
    staff: a.staff, shifts: a.shifts, shifts2: a.shifts2, final: a.final, hopes: readHopes_(store, period),
    periodInfo: a.info, prevMonthMin: a.prevMonthMin, settings: settingsOverride_()
  };
}

function actionSave_(req) {
  var store = reqStore_(req), period = reqPeriod_(req), baseRev = reqRev_(req);
  var shifts = validateShifts_(req.shifts, period);
  var overrides = cleanOverrides_(req.overrides);
  return withLock_(function () {
    var info = readPeriod_(store, period);
    if (info.rev !== baseRev) throw new AppError('ほかの画面で先に保存されました。読み込み直してください。', 'conflict');
    var keep = readShiftRecs_().filter(function (x) { return !(x.layer === 'draft' && x.store === store && x.period === period); });
    var added = shifts.map(function (s) { return { layer: 'draft', store: store, period: period, shift: s }; });
    replaceRows_(TAB.shift, recsToRows_(keep.concat(added)));
    info.rev += 1;
    info.status = 'draft';
    info.overrides = overrides;
    writePeriod_(info);
    return { rev: info.rev };
  });
}

/* ---------- 作成中2（別の案） ---------- */
// 操作の名前を作成中1と分けてある：前の版の Google 側に届いても「知らない操作」で止まり、作成中1が上書きされない

function reqRev2_(req) {
  var n = req.baseRev2;
  if (typeof n !== 'number' || n !== Math.floor(n) || n < 0) throw new AppError('baseRev2 が正しくありません。', 'bad');
  return n;
}

function checkRev_(have, base) {
  if (have !== base) throw new AppError('ほかの画面で先に保存されました。読み込み直してください。', 'conflict');
}

// 作成中2だけを保存する。状態・確定・作成中1の rev と理由には触らない
function actionDraft2Save_(req) {
  var store = reqStore_(req), period = reqPeriod_(req), baseRev2 = reqRev2_(req);
  var shifts = validateShifts_(req.shifts, period);
  var overrides = cleanOverrides_(req.overrides);
  return withLock_(function () {
    var info = readPeriod_(store, period);
    checkRev_(info.rev2, baseRev2);
    var keep = readShiftRecs_().filter(function (x) { return !isOwnRec_(x, 'draft2', store, period); });
    var added = shifts.map(function (s) { return { layer: 'draft2', store: store, period: period, shift: s }; });
    replaceRows_(TAB.shift, recsToRows_(keep.concat(added)));
    info.rev2 += 1;
    info.overrides2 = overrides;
    ensureHeaders_(TAB.period);
    writePeriod_(info);
    return { rev2: info.rev2 };
  });
}

// 作成中1を作成中2へ写す（作成中2の前の中身は入れ替わる。作成中1は変わらない）
function actionDraft2Copy_(req) {
  var store = reqStore_(req), period = reqPeriod_(req), baseRev2 = reqRev2_(req);
  return withLock_(function () {
    var info = readPeriod_(store, period);
    checkRev_(info.rev2, baseRev2);
    var recs = readShiftRecs_();
    var src = recs.filter(function (x) { return isOwnRec_(x, 'draft', store, period); });
    if (!src.length) throw new AppError('作成中1にシフトがまだ入っていません。', 'bad');
    var keep = recs.filter(function (x) { return !isOwnRec_(x, 'draft2', store, period); });
    var copies = src.map(function (x) { return { layer: 'draft2', store: store, period: period, shift: x.shift }; });
    replaceRows_(TAB.shift, recsToRows_(keep.concat(copies)));
    info.rev2 += 1;
    info.overrides2 = info.overrides;
    ensureHeaders_(TAB.period);
    writePeriod_(info);
    appendLog_('作成中2へコピー', store, period, copies.length + '件');
    return { rev2: info.rev2, count: copies.length };
  });
}

// 作成中1と作成中2の中身を入れ替える（どちらも消えない。もう一度やると元に戻る）。確定の内容は変わらない
function actionDraft2Swap_(req) {
  var store = reqStore_(req), period = reqPeriod_(req), baseRev = reqRev_(req), baseRev2 = reqRev2_(req);
  return withLock_(function () {
    var info = readPeriod_(store, period);
    checkRev_(info.rev, baseRev);
    checkRev_(info.rev2, baseRev2);
    var recs = readShiftRecs_(), n = 0;
    recs.forEach(function (x) {
      if (isOwnRec_(x, 'draft', store, period)) x.layer = 'draft2';
      else if (isOwnRec_(x, 'draft2', store, period)) { x.layer = 'draft'; n++; }
    });
    if (!n) throw new AppError('作成中2にシフトがまだ入っていません。', 'bad');
    replaceRows_(TAB.shift, recsToRows_(recs));
    var o = info.overrides;
    info.overrides = info.overrides2; info.overrides2 = o;
    info.rev += 1; info.rev2 += 1;
    info.status = 'draft';
    ensureHeaders_(TAB.period);
    writePeriod_(info);
    appendLog_('作成中1と2の入れ替え', store, period, '作成中1が' + n + '件に');
    return { rev: info.rev, rev2: info.rev2, count: n };
  });
}

function actionConfirm_(req) {
  var store = reqStore_(req), period = reqPeriod_(req), baseRev = reqRev_(req);
  return withLock_(function () {
    var a = assemble_(store, period), info = a.info;
    if (info.rev !== baseRev) throw new AppError('ほかの画面で先に保存されました。読み込み直してください。', 'conflict');
    var result = OakRules.check({
      store: store, period: period, staff: a.staff, shifts: a.shifts,
      overrides: info.overrides, prevMonthMin: a.prevMonthMin, settings: mergedSettings_()
    });
    if (!result.canConfirm) {
      var blocking = result.issues.filter(function (x) { return x.level === 'block' || (x.level === 'reason' && !x.overridden); });
      throw new AppError('ルールに合わない所が ' + blocking.length + ' 件あるため、確定できません。', 'blocked', { issues: blocking });
    }
    var keep = a.recs.filter(function (x) { return !(x.layer === 'final' && x.store === store && x.period === period); });
    var copies = a.recs.filter(function (x) { return x.layer === 'draft' && x.store === store && x.period === period; })
      .map(function (x) { return { layer: 'final', store: store, period: period, shift: x.shift }; });
    replaceRows_(TAB.shift, recsToRows_(keep.concat(copies)));
    info.status = 'final';
    info.rev += 1;
    info.confirmedAt = new Date().toISOString();
    writePeriod_(info);
    appendLog_('確定', store, period, 'rev ' + info.rev + '・' + copies.length + '件');
    return { rev: info.rev, confirmedAt: info.confirmedAt };
  });
}
