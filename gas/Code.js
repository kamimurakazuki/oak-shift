/*
 * OAK シフト Web アプリの受け口。
 * すべて POST（本文は text/plain の JSON）。返事は JSON。
 * 共通：本文に k（鍵）と action。{ ok: true, ... } か { ok: false, error: '日本語', code }。
 * code: auth / conflict / blocked / bad
 * 店の打刻の端末は k の代わりに pk（店ごとの打刻の鍵）と store を送る（Punch.js）。
 *
 * 注意：Apps Script では gas/ の全ファイルが同じ場所に読み込まれる。
 * ファイルをまたぐ名前（関数・var）はぶつからないようにし、OakRules は関数の中でだけ参照する。
 * 版：2026-12-28（作成中2）
 */

var APP_KEY_PROP = 'APP_KEY';
var KEY_SAVED_MARK = '（保存済み）';

/* 画面に返してよいエラー。これ以外の例外は固定の文言にする（スタックやシートIDを漏らさない） */
function AppError(message, code, extra) {
  this.isAppError = true;
  this.message = message;
  this.code = code || 'bad';
  this.extra = extra || null;
}

function doGet() {
  return jsonOut_({ ok: true, name: 'oak-shift' });
}

function doPost(e) {
  var out;
  try {
    out = handleRequest_(e);
  } catch (err) {
    if (err && err.isAppError) {
      out = { ok: false, error: err.message, code: err.code };
      if (err.extra) Object.keys(err.extra).forEach(function (k) { out[k] = err.extra[k]; });
    } else {
      try { console.error('oak-shift error: ' + (err && err.stack ? err.stack : err)); } catch (ignore) {}
      out = { ok: false, error: 'サーバーでエラーが起きました。もう一度試してください。続くときは管理者に連絡してください。', code: 'bad' };
    }
  }
  return jsonOut_(out);
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function handleRequest_(e) {
  var req;
  try {
    req = JSON.parse(e && e.postData && e.postData.contents);
  } catch (err) {
    throw new AppError('リクエストの形が正しくありません。', 'bad');
  }
  if (!req || typeof req !== 'object' || Array.isArray(req)) throw new AppError('リクエストの形が正しくありません。', 'bad');

  // 店の打刻の端末は「打刻の鍵」（pk）で来る。できることは Punch.js の p で始まる操作だけ
  if (Object.prototype.hasOwnProperty.call(req, 'pk')) return handlePunchRequest_(req);

  // 鍵の確認が先。通らなければ何も読み書きしない
  var key = getAppKey_();
  if (!key) throw new AppError('鍵がまだ設定されていません。管理者に連絡してください。', 'auth');
  if (typeof req.k !== 'string' || !safeEqual_(req.k, key)) throw new AppError('鍵が違います。', 'auth');

  var action = String(req.action || '');
  var body;
  switch (action) {
    case 'load': body = actionLoad_(req); break;
    case 'save': body = actionSave_(req); break;
    case 'confirm': body = actionConfirm_(req); break;
    case 'draft2Save': body = actionDraft2Save_(req); break;
    case 'draft2Copy': body = actionDraft2Copy_(req); break;
    case 'draft2Swap': body = actionDraft2Swap_(req); break;
    case 'hopeTabs': body = actionHopeTabs_(req); break;
    case 'importTab': body = actionImportTab_(req); break;
    case 'staffSave': body = actionStaffSave_(req); break;
    case 'punchList': body = actionPunchList_(req); break;
    case 'punchFix': body = actionPunchFix_(req); break;
    case 'punchClose': body = actionPunchCloseAdmin_(req); break;
    case 'punchNippo': body = actionPunchNippo_(req); break;
    default: throw new AppError('知らない操作です。', 'bad');
  }
  var res = { ok: true };
  Object.keys(body).forEach(function (k) { res[k] = body[k]; });
  return res;
}

/* ---------- 鍵 ---------- */

// スクリプトプロパティ APP_KEY が空のときだけ、設定タブの「鍵」の行から一度だけ移す。
// 移したら設定タブのセルは「（保存済み）」に書き換える。鍵を変えたいときはプロパティを消して、設定タブに新しい鍵を書く。
function getAppKey_() {
  var props = PropertiesService.getScriptProperties();
  var v = props.getProperty(APP_KEY_PROP);
  if (v) return String(v);
  return withLock_(function () {
    var again = props.getProperty(APP_KEY_PROP);
    if (again) return String(again);
    var sh = ensureSheet_(TAB.settings);
    var found = findSettingRow_(sh, '鍵');
    if (!found) return '';
    var val = String(found.value === null || found.value === undefined ? '' : found.value).trim();
    if (!val || val === KEY_SAVED_MARK) return '';
    props.setProperty(APP_KEY_PROP, val);
    sh.getRange(found.row, 2).setValue(KEY_SAVED_MARK);
    return val;
  });
}

// 長さを見てから、全文字を最後まで比べる（途中で止めない）
function safeEqual_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/* ---------- 入力の確認 ---------- */

var STORES_ = ['ikebukuro', 'sannomiya'];

function reqStore_(req) {
  if (STORES_.indexOf(req.store) < 0) throw new AppError('店舗が正しくありません。', 'bad');
  return req.store;
}

function reqPeriod_(req) {
  var p = req.period;
  var m = typeof p === 'string' ? p.match(/^(\d{4})-(0[1-9]|1[0-2])-([12])$/) : null;
  if (!m) throw new AppError('期間が正しくありません。', 'bad');
  return p;
}

function reqRev_(req) {
  var n = req.baseRev;
  if (typeof n !== 'number' || n !== Math.floor(n) || n < 0) throw new AppError('baseRev が正しくありません。', 'bad');
  return n;
}

function isNum_(v) { return typeof v === 'number' && isFinite(v); }

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (err) {
    throw new AppError('ほかの保存と重なっています。少し待ってからもう一度試してください。', 'bad');
  }
  try {
    var r = fn();
    SpreadsheetApp.flush();
    return r;
  } finally {
    lock.releaseLock();
  }
}
