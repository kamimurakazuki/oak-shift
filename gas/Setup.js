/*
 * スプレッドシートのメニュー（持ち主が使う）。
 *  ・はじめの設定：タブを作り、鍵を作ってスクリプトのプロパティに入れ、鍵つきのリンクを画面に出す
 *  ・鍵つきのリンクを見る：同じリンクをもう一度出す
 * 鍵はログに出さず、関数の返り値にも入れない。リンクはメニューを押した人の画面にだけ出る。
 * リンクは「#k=鍵」の形（# のあとはブラウザの外へ送られないので、GitHub のサーバーに鍵が届かない）。
 */

var APP_PAGE_URL = 'https://kamimurakazuki.github.io/oak-shift/';

function onOpen() {
  SpreadsheetApp.getUi().createMenu('シフト管理')
    .addItem('はじめの設定（タブと鍵を作る）', 'setupOakShift')
    .addItem('鍵つきのリンクを見る', 'showOakShiftLink')
    .addToUi();
}

function setupOakShift() {
  [TAB.settings, TAB.staff, TAB.shift, TAB.period, TAB.hope, TAB.log].forEach(function (n) { ensureSheet_(n); });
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
