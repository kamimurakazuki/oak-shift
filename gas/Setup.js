/*
 * スプレッドシートのメニュー（持ち主が使う）。
 *  ・はじめの設定：タブを作り、鍵を作ってスクリプトのプロパティに入れ、鍵つきのリンクを画面に出す
 *  ・鍵つきのリンクを見る：同じリンクをもう一度出す
 *  ・打刻用のリンクを見る（池袋／三宮）：店に置く端末で開くリンク。店ごとの打刻の鍵（できるのは打刻と今日の予定を見ることだけ）
 * 鍵はログに出さず、関数の返り値にも入れない。リンクはメニューを押した人の画面にだけ出る。
 * リンクは「#k=鍵」の形（# のあとはブラウザの外へ送られないので、GitHub のサーバーに鍵が届かない）。
 */

var APP_PAGE_URL = 'https://kamimurakazuki.github.io/oak-shift/';
var PUNCH_PAGE_URL = APP_PAGE_URL + 'web/punch.html';

function onOpen() {
  SpreadsheetApp.getUi().createMenu('シフト管理')
    .addItem('はじめの設定（タブと鍵を作る）', 'setupOakShift')
    .addItem('鍵つきのリンクを見る', 'showOakShiftLink')
    .addSeparator()
    .addItem('打刻用のリンクを見る（池袋）', 'showPunchLinkIkebukuro')
    .addItem('打刻用のリンクを見る（三宮）', 'showPunchLinkSannomiya')
    .addToUi();
}

function setupOakShift() {
  [TAB.settings, TAB.staff, TAB.shift, TAB.period, TAB.hope, TAB.log, TAB.punch, TAB.nippoLog].forEach(function (n) { ensureSheet_(n); });
  ensureSettingRows_();
  ensureAppKey_();
  appendLog_('はじめの設定', '', '', 'タブと鍵');
  showOakShiftLink();
}

// 鍵が無ければ作る。設定タブの「鍵」の行に手で書いた鍵があれば、それを使う（getAppKey_ と同じ決まり）
function ensureAppKey_() {
  if (getAppKey_()) return;
  withLock_(function () {
    var props = PropertiesService.getScriptProperties();
    if (props.getProperty(APP_KEY_PROP)) return;
    props.setProperty(APP_KEY_PROP, (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
    var sh = ensureSheet_(TAB.settings), f = findSettingRow_(sh, '鍵');
    if (f) sh.getRange(f.row, 2).setValue(KEY_SAVED_MARK);
  });
}

function appLink_() {
  var k = PropertiesService.getScriptProperties().getProperty(APP_KEY_PROP);
  return k ? APP_PAGE_URL + '#k=' + encodeURIComponent(k) : '';
}

function escapeHtml_(s) {
  return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; });
}

function showOakShiftLink() {
  var ui = SpreadsheetApp.getUi(), link = appLink_();
  if (!link) { ui.alert('鍵がまだありません。メニューの「はじめの設定」を先に押してください。'); return; }
  var html = HtmlService.createHtmlOutput(
    '<div style="font:14px sans-serif;line-height:1.6">' +
    '<p>シフトを組む人に、このリンクを送ってください。鍵が入っているので、ほかの人には渡さないでください。</p>' +
    '<textarea readonly style="width:100%;height:72px" onclick="this.select()">' + escapeHtml_(link) + '</textarea>' +
    '<p><a href="' + escapeHtml_(link) + '" target="_blank" rel="noopener">この端末で開く</a></p></div>'
  ).setWidth(480).setHeight(240);
  ui.showModalDialog(html, '鍵つきのリンク');
}

/* ---------- 打刻用のリンク（店ごと） ---------- */

// 打刻の鍵が無ければ作る。シフト作成画面の鍵とは別（打刻の鍵では、シフトの保存・確定・スタッフの変更・設定の読み出しはできない）
function ensurePunchKey_(store) {
  if (getPunchKey_(store)) return;
  withLock_(function () {
    var props = PropertiesService.getScriptProperties();
    if (props.getProperty(PUNCH_KEY_PROP_[store])) return;
    props.setProperty(PUNCH_KEY_PROP_[store], (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
  });
}

function punchLink_(store) {
  var k = getPunchKey_(store);
  return k ? PUNCH_PAGE_URL + '#s=' + store + '&p=' + encodeURIComponent(k) : '';
}

function showPunchLink_(store) {
  [TAB.punch, TAB.nippoLog].forEach(function (n) { ensureSheet_(n); });
  ensureSettingRows_();
  ensurePunchKey_(store);
  var ui = SpreadsheetApp.getUi(), link = punchLink_(store), label = STORE_LABEL_[store];
  var html = HtmlService.createHtmlOutput(
    '<div style="font:14px sans-serif;line-height:1.6">' +
    '<p>' + escapeHtml_(label) + 'のお店に置く端末（タブレットやレジ横のスマホ）で、このリンクを1回だけ開いてください。次からはホーム画面に置いたアイコンから開けます。</p>' +
    '<p>このリンクでできるのは、今日の予定を見ることと、出勤・退勤・メモ・締めだけです。スタッフの個人のスマホには送らないでください。</p>' +
    '<textarea readonly style="width:100%;height:72px" onclick="this.select()">' + escapeHtml_(link) + '</textarea>' +
    '<p><a href="' + escapeHtml_(link) + '" target="_blank" rel="noopener">この端末で開く</a></p></div>'
  ).setWidth(480).setHeight(300);
  ui.showModalDialog(html, '打刻用のリンク（' + label + '）');
}

function showPunchLinkIkebukuro() { showPunchLink_('ikebukuro'); }
function showPunchLinkSannomiya() { showPunchLink_('sannomiya'); }
