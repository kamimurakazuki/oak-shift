/*
 * 今のシフト表（池袋・三宮の別スプレッドシート）のタブを読む。
 * parseShiftTab は純粋な関数（シートに触らない）。node でもテストする。
 *
 * タブの形（両店で少し違う）：
 *  - 1 行目 A 列：その半月の最初の日付
 *  - 日の列：3 列で 1 日 [開始, '-', 終了]。1 行目の日付（Date か 1〜31 の数字）で見つける。
 *    池袋と三宮で最初の列が F／G と違うので、位置は決め打ちしない
 *  - 人の行：A 列に名前。時刻は小数の時間（14.5 = 14:30、29 = 翌5:00）
 */

var IMPORT_STORE_LABEL_ = { ikebukuro: '池袋のシフト表', sannomiya: '三宮のシフト表' };

function importIsNum_(v) { return typeof v === 'number' && isFinite(v); }

function importIsDate_(v) { return Object.prototype.toString.call(v) === '[object Date]'; }

function importPad_(n) { return (n < 10 ? '0' : '') + n; }

// 1 行目 A 列から年と月。表示の文字（2026/12/16）を先に見る（時差に左右されない）。だめなら Date から
function importYearMonth_(values, display) {
  var d = display && display[0] ? String(display[0][0] || '') : '';
  var m = d.match(/(\d{4})\s*[\/\-.年]\s*(\d{1,2})/);
  if (m) return { y: +m[1], m: +m[2] };
  var v = values && values[0] ? values[0][0] : null;
  if (importIsDate_(v)) return { y: v.getFullYear(), m: v.getMonth() + 1 };
  return null;
}

// 1 行目 A 列の「日」（その半月の最初の日）
function importFirstDay_(values, display) {
  var d = display && display[0] ? String(display[0][0] || '') : '';
  var m = d.match(/\d{4}\s*[\/\-.年]\s*\d{1,2}\s*[\/\-.月]\s*(\d{1,2})/);
  if (m) return +m[1];
  var v = values && values[0] ? values[0][0] : null;
  return importIsDate_(v) ? v.getDate() : null;
}

function importIsCurrency_(text) { return /[¥￥円,]/.test(text); }

var IMPORT_CROSS_ = ['×', '✕', '✖', '✗', 'x', 'X', 'ｘ', 'Ｘ'];

function parseShiftTab(values, displayValues) {
  var out = { days: [], people: {} };
  if (!values || !values.length) return out;
  var display = displayValues && displayValues.length ? displayValues : values.map(function (r) { return r.map(function (c) { return c === null || c === undefined ? '' : String(c); }); });
  var ym = importYearMonth_(values, display);
  if (!ym) return out;

  // 日の列：A 列は除く。1 行目で Date か 1〜31 の数字の列を拾い、最初の列から 3 列ごとだけ残す
  var row1 = values[0], cand = [];
  for (var c = 1; c < row1.length; c++) {
    var disp = String(display[0] && display[0][c] !== undefined ? display[0][c] : '').trim();
    var day = null;
    if (/^\d{1,2}$/.test(disp) && +disp >= 1 && +disp <= 31) day = +disp;
    else if (importIsDate_(row1[c])) day = row1[c].getDate();
    if (day !== null) cand.push({ col: c, day: day });
  }
  if (!cand.length) return out;
  // 3 列ごとの最初の列：A1 と同じ日の列を基準にする。無ければ 3 列ごとに最も多く並ぶ並びを使う
  var firstDay = importFirstDay_(values, display), first = null;
  cand.forEach(function (x) { if (first === null && x.day === firstDay) first = x.col; });
  if (first === null) {
    var count = {}, best = -1;
    cand.forEach(function (x) { var k = x.col % 3; count[k] = (count[k] || 0) + 1; });
    cand.forEach(function (x) { var k = x.col % 3; if (best < 0 || count[k] > count[best]) best = k; });
    first = cand.filter(function (x) { return x.col % 3 === best; })[0].col;
  }
  var cols = cand.filter(function (x) { return x.col >= first && (x.col - first) % 3 === 0; });
  var dayCols = cols.map(function (x) {
    return { col: x.col, date: ym.y + '-' + importPad_(ym.m) + '-' + importPad_(x.day) };
  });
  out.days = dayCols.map(function (x) { return x.date; });

  for (var r = 1; r < values.length; r++) {
    var rawName = values[r][0];
    if (typeof rawName !== 'string') continue;
    var name = rawName.trim();
    if (!name || name === '人件費合計') continue;
    var cText = String(display[r] && display[r][2] !== undefined ? display[r][2] : values[r][2] || '');
    if (cText.indexOf('合計勤務時間') >= 0 || cText.indexOf('金額') >= 0) continue;
    var person = out.people[name] || (out.people[name] = {});
    dayCols.forEach(function (dc) {
      if (person[dc.date] !== undefined) return;
      var cell = importParseDay_(values[r], display[r] || [], dc.col);
      if (cell !== null) person[dc.date] = cell;
    });
  }
  return out;
}

// 1 日分（3 列）を読む。何も無ければ null
function importParseDay_(rowVals, rowDisp, col) {
  var sV = rowVals[col], eV = rowVals[col + 2];
  var sD = String(rowDisp[col] === undefined ? '' : rowDisp[col]).trim();
  var eD = String(rowDisp[col + 2] === undefined ? '' : rowDisp[col + 2]).trim();
  if (importIsNum_(sV) && importIsNum_(eV) && !importIsCurrency_(sD) && !importIsCurrency_(eD) && sV >= 0 && sV <= 48 && eV >= 0 && eV <= 48) {
    return { start: Math.round(sV * 60), end: Math.round(eV * 60) };
  }
  var texts = [];
  for (var i = 0; i < 3; i++) {
    var v = rowVals[col + i];
    if (typeof v !== 'string') continue;       // 数字（金額など）は文字として扱わない
    var t = v.trim();
    if (!t || /^[-−ー–—～〜~]$/.test(t)) continue;  // 真ん中の '-' は自由な文字ではない
    if (t.charAt(0) === '#') continue;          // #REF! など
    if (importIsCurrency_(String(rowDisp[col + i] === undefined ? t : rowDisp[col + i]).trim()) && /\d/.test(t)) continue;
    if (texts.indexOf(t) < 0) texts.push(t);
  }
  if (!texts.length) return null;
  if (texts.length === 1 && IMPORT_CROSS_.indexOf(texts[0]) >= 0) return 'x';
  return { note: texts.join(' ') };
}

/* ---------- アクション ---------- */

function openShiftBook_(store) {
  var id = getSetting_(IMPORT_STORE_LABEL_[store]);
  if (!id) throw new AppError('設定タブに「' + IMPORT_STORE_LABEL_[store] + '」のIDが入っていません。', 'bad');
  try {
    return SpreadsheetApp.openById(id);
  } catch (err) {
    // 例外の文面にはシートIDが入ることがあるので、そのままは返さない
    throw new AppError('今のシフト表を開けませんでした。設定タブのIDと共有を確認してください。', 'bad');
  }
}

function actionHopeTabs_(req) {
  var store = reqStore_(req);
  var book = openShiftBook_(store);
  // シートの並びのまま（新しいタブが先に並んでいる前提）
  return { tabs: book.getSheets().map(function (s) { return s.getName(); }) };
}

function importNormName_(s) { return String(s === undefined || s === null ? '' : s).replace(/[\s　]+/g, ''); }

function actionImportTab_(req) {
  var store = reqStore_(req), period = reqPeriod_(req);
  var tab = typeof req.tab === 'string' ? req.tab : '';
  if (!tab || tab.length > 100) throw new AppError('タブ名が正しくありません。', 'bad');
  if (['hope', 'draft', 'draft2'].indexOf(req.as) < 0) throw new AppError('取り込み先（hope か draft か draft2）が正しくありません。', 'bad');

  var book = openShiftBook_(store);
  var sheet = book.getSheetByName(tab);
  if (!sheet) throw new AppError('「' + tab.slice(0, 30) + '」というタブが見つかりません。', 'bad');
  var range = sheet.getDataRange();
  var parsed = parseShiftTab(range.getValues(), range.getDisplayValues());
  var periodDays = {};
  OakRules.periodDates(period).forEach(function (d) { periodDays[d] = true; });
  var usable = parsed.days.filter(function (d) { return periodDays[d]; });
  if (!usable.length) throw new AppError('このタブには、この期間の日付が見つかりませんでした。', 'bad');

  return withLock_(function () {
    var staff = readStaff_().filter(function (p) { return p.store === store && p.active; });
    var bySheet = {}, byName = {};
    staff.forEach(function (p) {
      if (p.sheetName) bySheet[importNormName_(p.sheetName)] = p;
      byName[importNormName_(p.name)] = p;
    });
    var unknown = [], matched = [];
    Object.keys(parsed.people).forEach(function (n) {
      var key = importNormName_(n);
      var p = bySheet[key] || byName[key];
      if (p) matched.push({ staff: p, days: parsed.people[n] });
      else unknown.push(n);
    });

    var info = readPeriod_(store, period);
    if (req.as === 'hope') {
      var rows = [];
      matched.forEach(function (m) {
        usable.forEach(function (d) {
          var v = m.days[d];
          if (v !== undefined) rows.push([store, period, m.staff.id, d, JSON.stringify(v)]);
        });
      });
      var other = readRows_(TAB.hope).filter(function (r) { return !(str_(r[0]) === store && normPeriod_(r[1]) === period); });
      replaceRows_(TAB.hope, other.concat(rows));
      info.hopeTab = tab;
      writePeriod_(info);
      appendLog_('希望の取り込み', store, period, tab + '・' + rows.length + '件');
      return { hopes: readHopes_(store, period), unknownNames: unknown, rev: info.rev };
    }

    // 作成中に入れる：すでにその人のその日があれば触らない。休憩は画面が置く
    var recs = readShiftRecs_(), have = {};
    recs.forEach(function (x) {
      if (isOwnRec_(x, req.as, store, period)) have[x.shift.staffId + '|' + x.shift.date] = true;
    });
    var added = [];
    matched.forEach(function (m) {
      usable.forEach(function (d) {
        var v = m.days[d];
        if (!v || typeof v !== 'object' || v.note !== undefined || !importIsNum_(v.start) || !(v.end > v.start)) return;
        if (have[m.staff.id + '|' + d]) return;
        have[m.staff.id + '|' + d] = true;
        added.push({ layer: req.as, store: store, period: period, shift: { staffId: m.staff.id, date: d, start: v.start, end: v.end, brk: null, brkManual: false, note: '' } });
      });
    });
    if (added.length) replaceRows_(TAB.shift, recsToRows_(recs.concat(added)));
    if (req.as === 'draft2') { info.rev2 += 1; ensureHeaders_(TAB.period); }   // 作成中1と確定の状態はそのまま
    else { info.rev += 1; info.status = 'draft'; }
    writePeriod_(info);
    appendLog_(req.as === 'draft2' ? '作成中2へ取り込み' : '作成中へ取り込み', store, period, tab + '・' + added.length + '件');
    return { added: added.length, unknownNames: unknown, rev: info.rev, rev2: info.rev2 };
  });
}
