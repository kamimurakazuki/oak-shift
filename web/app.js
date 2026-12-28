/*
 * OAK シフト 管理画面
 * 構成：1 道具 / 2 状態 / 3 起動 / 4 読み込み・判定 / 5 画面の描画（上の帯・表・チェック欄）
 *       6 入力ポップアップ / 7 保存・確定・コピー / 8 ダイアログ（8c 打刻・実績） / 9 イベント
 */
(function () {
  'use strict';
  var R = window.OakRules, A = window.OakApi;

  /* ================= 1 道具 ================= */
  var TYPE_LABEL = { early: '早', mid: '中', late: '遅', through: '通' };
  var WD = ['日', '月', '火', '水', '木', '金', '土'];
  var STORE_NAME = { ikebukuro: '池袋', sannomiya: '三宮' };
  var RANK = { block: 3, reason: 2, warn: 1 };
  var LV_CLASS = { block: 'ob', reason: 'or', warn: 'ow' };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function fmt(m) { return R.fmtTime(m); }
  function hoursText(min) { return String(R.minToHours(min)); }
  function wdOf(date) { return WD[R.dow(date)]; }
  function dayLabel(date) { return R.md(date) + '(' + wdOf(date) + ')'; }
  function periodLabel(p) { return p.slice(0, 4) + '年' + (+p.slice(5, 7)) + '月 ' + (p.slice(8) === '1' ? '前半' : '後半'); }
  function shiftPeriod(p, dir) {
    var ym = p.slice(0, 7), h = p.slice(8);
    if (dir > 0) {
      if (h === '1') return ym + '-2';
      var y = +ym.slice(0, 4), m = +ym.slice(5, 7) + 1;
      if (m > 12) { m = 1; y++; }
      return y + '-' + pad2(m) + '-1';
    }
    if (h === '2') return ym + '-1';
    return R.prevMonth(ym) + '-2';
  }
  function fmtJst(iso) {
    var d = new Date(iso); if (isNaN(d.getTime())) return '';
    var j = new Date(d.getTime() + 9 * 3600 * 1000);
    return (j.getUTCMonth() + 1) + '/' + j.getUTCDate() + ' ' + j.getUTCHours() + ':' + pad2(j.getUTCMinutes());
  }
  function fmtJstTime(iso) { var s = fmtJst(iso); return s ? s.split(' ')[1] : ''; }

  var toastTimer = null;
  function toast(text, kind, ms) {
    var el = $('toast');
    el.textContent = text; el.className = 'toast ' + (kind || ''); el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, ms || 3500);
  }

  /* ================= 2 状態 ================= */
  var S = {
    api: null, local: false,
    store: 'ikebukuro', period: '', view: 'draft',   // 'draft'＝作成中1 ／ 'draft2'＝作成中2（別の案） ／ 'final'＝確定
    // S.shifts・S.overrides・S.baseRev には、いま画面で触っている方（draftNo）だけを入れ、もう片方は alt に置く
    draftNo: 1, alt: null, has2: false, busy: false,
    staff: [], allStaff: [], shifts: [], final: [], hopes: [],
    info: { rev: 0, status: 'draft', overrides: {}, confirmedAt: '' },
    prevMonthMin: {}, settings: null, overrides: {}, baseRev: 0,
    dates: [], idx: {}, hopeIdx: {}, cells: {},
    check: { issues: [], canConfirm: false, blockingCount: 0 },
    loading: false, loadSeq: 0, loadError: '',
    sel: null, ed: null, hl: '',
    dirty: false, saveTimer: null, saveChain: null, saveState: '', conflict: false,
    panelOpen: true,
    dayView: null,  // 日ごとの図を開いている日（'YYYY-MM-DD'）
    punchOpen: false // 打刻・実績の一覧を開いている
  };

  /* ================= 3 起動 ================= */
  function showMessage(text) {
    var m = $('message'); m.textContent = text; m.hidden = false; $('app').hidden = true;
  }

  function boot() {
    var qs = new URLSearchParams(location.search);
    var cfg = window.OAK_SHIFT_CONFIG || {};
    if (window.OakFixDemo) {                     // 「打刻・実績」の見本（tools/build-fix-demo.py で作る1枚のページだけ）
      S.api = window.OakFixDemo.api; S.local = true;
    } else if (qs.get('local') === '1') {
      S.api = new A.LocalApi(); S.local = true;
    } else {
      // 鍵はリンクの「#k=」で受け取る（# のあとはサーバーに送られない）。前の形の「?k=」も読む
      var hs = new URLSearchParams(String(location.hash || '').replace(/^#/, ''));
      var key = hs.get('k') || qs.get('k');
      // 打刻を直す人のリンクには「f=」も付いている（その人の端末だけに残る）
      var fk = hs.get('f');
      if (fk) { try { localStorage.setItem('oakFixKey', fk); } catch (e0) { /* 続ける */ } S.fixKey = fk; hs.delete('f'); }
      else { try { S.fixKey = localStorage.getItem('oakFixKey') || ''; } catch (e3) { S.fixKey = ''; } }
      if (key) {
        try { localStorage.setItem('oakShiftKey', key); } catch (e) { /* 保存できなくても続ける */ }
        qs.delete('k'); hs.delete('k');
        var rest = qs.toString(), hrest = hs.toString();
        history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + (hrest ? '#' + hrest : ''));
      } else {
        try { key = localStorage.getItem('oakShiftKey'); } catch (e2) { key = ''; }
      }
      if (!key) { showMessage('このページを開くための鍵がありません。管理者から届いたリンクをもう一度開いてください。'); return; }
      if (!cfg.apiUrl) { showMessage('保存先がまだ設定されていません。設定が済むまでお待ちください。'); return; }
      S.api = new A.RemoteApi(cfg.apiUrl, key);
    }
    $('app').hidden = false;
    S.period = window.OakFixDemo ? window.OakFixDemo.period : A.defaultPeriod();
    S.dates = R.periodDates(S.period);
    bindEvents();
    if (window.OakFixDemo) S.view = 'final';
    load().then(function () { if (window.OakFixDemo) openPunchDialog(); });
  }

  /* ================= 4 読み込み・判定 ================= */
  function storeIds() {
    var m = {}; S.staff.forEach(function (p) { if (p.store === S.store) m[p.id] = true; }); return m;
  }
  function staffById(id) {
    for (var i = 0; i < S.staff.length; i++) if (S.staff[i].id === id) return S.staff[i];
    return null;
  }
  function rows() {
    return S.staff.filter(function (p) { return p.store === S.store && p.active !== false; })
      .sort(function (a, b) { return (a.order - b.order) || String(a.name).localeCompare(String(b.name), 'ja'); });
  }
  function reindex() {
    S.idx = {}; S.shifts.forEach(function (s) { S.idx[s.staffId + '|' + s.date] = s; });
    S.hopeIdx = {}; S.hopes.forEach(function (h) { S.hopeIdx[h.staffId + '|' + h.date] = h.value; });
  }
  function getShift(id, date) { return S.idx[id + '|' + date] || null; }
  function periodStoreShifts(list) {
    var ids = storeIds();
    return list.filter(function (s) { return ids[s.staffId] && S.dates.indexOf(s.date) >= 0; });
  }
  function shiftsForView() {
    if (isDraft()) return S.shifts;
    var ids = storeIds(), dates = S.dates;
    return S.shifts.filter(function (s) { return !(ids[s.staffId] && dates.indexOf(s.date) >= 0); }).concat(S.final);
  }
  function recheck() {
    S.check = R.check({
      store: S.store, period: S.period, staff: S.staff, shifts: S.shifts, overrides: S.overrides,
      prevMonthMin: S.prevMonthMin, settings: S.settings, hopes: S.hopes
    });
  }
  function shiftSig(s) { return s.staffId + '|' + s.date + '|' + s.start + '|' + s.end + '|' + (s.brk ? s.brk.start + '-' + s.brk.len : ''); }
  function isDraft() { return S.view !== 'final'; }
  // 作成中1の中身（作成中2を開いているときも作成中1を返す）
  function draft1Own() { return S.draftNo === 1 ? periodStoreShifts(S.shifts) : S.alt.shifts; }
  // 確定と比べるのはいつも作成中1（確定は作成中1からしか行わないため）
  function draftDiffersFromFinal() {
    if (S.info.status !== 'final' && !S.final.length) return false;
    var a = periodStoreShifts(draft1Own()).map(shiftSig).sort().join(';');
    var b = periodStoreShifts(S.final).map(shiftSig).sort().join(';');
    return a !== b;
  }
  function canEdit() { return isDraft() && !S.conflict && !S.loading && !S.loadError && !S.busy; }

  /* ---- 作成中1と作成中2 ---- */
  function normShift(s) {
    return { staffId: s.staffId, date: s.date, start: s.start, end: s.end, brk: s.brk || null, brkManual: !!s.brkManual, note: s.note || '' };
  }
  // 触っている方と、しまってある方を入れ替えて画面に出す（前後の期間のシフトはどちらでも同じものを使う）
  function swapActive() {
    var other = {}, own = [], others = [], cur;
    S.staff.forEach(function (p) { if (p.store !== S.store) other[p.id] = true; });
    S.shifts.forEach(function (s) { (!other[s.staffId] && S.dates.indexOf(s.date) >= 0 ? own : others).push(s); });
    cur = { shifts: own, rev: S.baseRev, overrides: S.overrides };
    S.shifts = others.concat(S.alt.shifts); S.baseRev = S.alt.rev; S.overrides = S.alt.overrides;
    S.alt = cur; S.draftNo = S.draftNo === 1 ? 2 : 1;
  }
  // 取り込んだばかりのシフトなど、休憩がまだ入っていない日は休憩を入れる（入れたら true）
  function fillBreaks() {
    var need = {};
    periodStoreShifts(S.shifts).forEach(function (s) {
      if (!s.brk && R.breakFor(s, S.store, S.settings) > 0) need[s.date] = true;
    });
    Object.keys(need).forEach(placeDay);
    return Object.keys(need).length > 0;
  }
  // 表示を切り替える。作成中1と2をまたぐときは、先に保存し終えてから中身を入れ替える
  function setView(v) {
    if (S.busy || v === S.view) return;
    var no = v === 'draft2' ? 2 : 1;
    closeEditor(false);
    // 読み込みの途中や失敗のときは表示だけ変える（読み込みが終わったところで中身をそろえる）
    if (S.loading || S.loadError || no === S.draftNo || !S.alt) { S.view = v; S.hl = ''; renderAll(); return; }
    if (S.conflict) { toast('先に読み込み直してください。', 'err'); return; }
    var seq = S.loadSeq;
    flushSave().then(function (ok) {
      if (seq !== S.loadSeq) return;                 // 待つ間に店や期間が変わった
      if (!ok) { toast(S.conflict ? '先に読み込み直してください。' : '保存できていないため、切り替えられません。', 'err'); return; }
      if (S.dirty || S.saveChain) { setView(v); return; } // 待つ間に直した分も保存してから
      if (no === S.draftNo) return;
      swapActive(); S.view = v; S.hl = '';
      var filled = fillBreaks();
      reindex(); recheck(); setStatus(''); renderAll();
      if (filled && canEdit()) scheduleSave();
    });
  }
  // コピーと入れ替えの共通：保存し終えてから Google 側で行い、読み込み直す
  function runDraft2(call, after) {
    if (S.busy || !canEdit()) return;
    S.busy = true; closeEditor(false); renderAll();
    var seq = S.loadSeq;
    flushSave().then(function (ok) {
      if (!ok) throw new Error(S.conflict ? '先に読み込み直してください。' : '保存できていないため、できませんでした。');
      if (seq !== S.loadSeq) throw new Error('店や期間が変わったため、やめました。');
      return call();
    }).then(function (res) {
      S.busy = false;
      var msg = after(res);
      return load().then(function () { if (!S.loadError) toast(msg, 'ok', 5000); });
    }).catch(function (e) {
      S.busy = false;
      if (e.code === 'conflict') S.conflict = true;
      toast(e.message || 'うまくいきませんでした。', 'err', 5000);
      renderAll();
    });
  }
  function copyDraft1() {
    if (S.view !== 'draft2' || !canEdit()) return;
    var n1 = periodStoreShifts(draft1Own()).length, n2 = periodStoreShifts(S.shifts).length;
    if (!n1) { toast('作成中1にシフトがまだ入っていません。', 'err'); return; }
    if (n2 && !window.confirm('作成中2に今入っている' + n2 + '件は消えて、作成中1（' + n1 + '件）と同じ内容になります。よろしいですか？')) return;
    runDraft2(function () { return S.api.draft2Copy({ store: S.store, period: S.period, baseRev2: S.baseRev }); },
      function (res) { return '作成中1をコピーしました（' + res.count + '件）'; });
  }
  function swapDrafts() {
    if (S.view !== 'draft2' || !canEdit()) return;
    if (!periodStoreShifts(S.shifts).length) { toast('作成中2にシフトがまだ入っていません。', 'err'); return; }
    if (!window.confirm('作成中1と作成中2の中身を入れ替えます。どちらの内容も消えません。もう一度入れ替えると元に戻ります。よろしいですか？')) return;
    runDraft2(function () { return S.api.draft2Swap({ store: S.store, period: S.period, baseRev: S.alt.rev, baseRev2: S.baseRev }); },
      function () { S.view = 'draft'; return '入れ替えました。作成中1が、さっきまでの作成中2の内容です'; });
  }

  function load() {
    var seq = ++S.loadSeq;
    S.loading = true; S.loadError = '';
    closeEditor(false);
    renderAll();
    return S.api.load({ store: S.store, period: S.period }).then(function (res) {
      if (seq !== S.loadSeq) return;
      var known = {};
      (res.staff || []).forEach(function (p) { known[p.id] = true; });
      var keepInactive = S.allStaff.filter(function (p) { return !known[p.id] && p.active === false; });
      S.staff = res.staff || [];
      S.allStaff = S.staff.concat(keepInactive);
      S.shifts = (res.shifts || []).map(normShift);
      var fin = res.final;
      if (fin && !Array.isArray(fin)) fin = fin.shifts;
      S.final = fin || [];
      S.hopes = res.hopes || [];
      S.info = res.periodInfo || { rev: 0, status: 'draft', overrides: {}, confirmedAt: '' };
      S.prevMonthMin = res.prevMonthMin || {};
      S.settings = A.mergeSettings(R.DEFAULT_SETTINGS, res.settings || {});
      S.baseRev = S.info.rev || 0;
      S.overrides = Object.assign({}, S.info.overrides || {});
      S.dates = R.periodDates(S.period);
      S.conflict = false; S.dirty = false; S.saveState = '';
      S.loading = false;
      // 作成中2。Google 側がまだ古い版なら shifts2 が無いので、作成中2のタブを出さない
      S.has2 = Array.isArray(res.shifts2);
      S.draftNo = 1;
      S.alt = { shifts: (res.shifts2 || []).map(normShift), rev: S.info.rev2 || 0, overrides: Object.assign({}, S.info.overrides2 || {}) };
      if (S.view === 'draft2') { if (S.has2) swapActive(); else S.view = 'draft'; }
      var filled = fillBreaks();
      reindex(); recheck(); renderAll();
      if (filled && canEdit()) scheduleSave();
    }, function (e) {
      if (seq !== S.loadSeq) return;
      S.loading = false;
      S.loadError = e.code === 'auth' ? '鍵が正しくありません。届いたリンクをもう一度開いてください。' : (e.message || '読み込めませんでした。');
      renderAll();
    });
  }

  /* ================= 5 画面の描画 ================= */
  function renderAll() {
    renderTop(); renderBanner(); renderGrid(); renderPanel();
    if (S.ed) positionEditor();
    if (S.dayView) renderDayView();
  }

  function renderTop() {
    Array.prototype.forEach.call($('storeSeg').children, function (b) { b.classList.toggle('on', b.dataset.store === S.store); });
    Array.prototype.forEach.call($('viewSeg').children, function (b) {
      b.classList.toggle('on', b.dataset.view === S.view);
      if (b.dataset.view === 'draft2') b.hidden = !S.has2;
    });
    $('periodLabel').textContent = periodLabel(S.period);
    var ready = !S.loading && !S.loadError && S.settings;
    var btn = $('btnConfirm');
    var n = S.check.blockingCount;
    var equalFinal = S.info.status === 'final' && !draftDiffersFromFinal();
    if (S.view === 'draft2') { btn.textContent = '確定は作成中1から'; btn.disabled = true; }
    else if (equalFinal && n === 0) { btn.textContent = '確定済み'; btn.disabled = true; }
    else if (n > 0) { btn.textContent = '確定する（あと' + n + '件）'; btn.disabled = true; }
    else { btn.textContent = '確定する'; btn.disabled = !ready || S.conflict; }
    if (!ready || S.busy) btn.disabled = true;
    $('btnHope').disabled = !ready || !isDraft() || S.conflict || S.busy;
    $('btnStaff').disabled = !ready;
    $('btnCopy').disabled = !ready;
    $('btnImage').disabled = !ready;
    var chip = $('confirmedChip');
    if (S.info.status === 'final' && S.info.confirmedAt) { chip.textContent = '確定済み ' + fmtJst(S.info.confirmedAt); chip.hidden = false; }
    else chip.hidden = true;
    renderStatus();
  }

  function renderStatus() {
    var el = $('saveStatus'), t = '';
    el.classList.toggle('error', S.saveState === 'error');
    if (S.saveState === 'pending') t = '保存待ち';
    else if (S.saveState === 'saving') t = '保存中';
    else if (S.saveState === 'saved') t = '保存しました';
    else if (S.saveState === 'error') t = '保存できませんでした（押すともう一度保存します）';
    el.textContent = t;
  }
  function setStatus(s) { S.saveState = s; renderStatus(); }

  function renderBanner() {
    var b = $('banner'), html = '', cls = 'banner';
    if (S.conflict) {
      cls += ' danger';
      html = '<span>ほかの画面で先に保存されました。読み込み直してください</span><button type="button" data-act="reload">読み込み直す</button>';
    } else if (S.loadError) {
      cls += ' danger';
      html = '<span>' + esc(S.loadError) + '</span><button type="button" data-act="reload">もう一度読み込む</button>';
    } else if (!S.loading && S.view === 'draft' && draftDiffersFromFinal()) {
      html = '<span>作成中1の内容が、確定と違っています。確定し直すまで、確定の内容は前のままです。</span>';
    } else if (!S.loading && S.view === 'draft2') {
      cls += ' info';
      var n2 = periodStoreShifts(S.shifts).length, off = S.busy ? ' disabled' : '';
      html = '<span>' + (n2 ? '別の案です。直しても作成中1は変わりません。確定するときは、作成中1と入れ替えます。'
        : '作成中2はまだ空です。作成中1をコピーすると、同じ内容から別の案を作れます。') + '</span>' +
        '<button type="button" data-act="copy1"' + off + '>作成中1をコピー</button>' +
        (n2 ? '<button type="button" data-act="swap12"' + off + '>作成中1と入れ替える</button>' : '');
    }
    b.className = cls; b.innerHTML = html; b.hidden = !html;
  }

  function upd(map, key, level) { if (!map[key] || RANK[level] > RANK[map[key]]) map[key] = level; }

  function hopeText(v) {
    if (v === 'x') return null;
    if (v && typeof v.start === 'number') return '希望 ' + fmt(v.start) + '-' + fmt(v.end);
    return '希望 ' + (v && v.note ? v.note : '');
  }

  function cellHtml(s) {
    var st = S.settings, ty = R.classify(s, S.store, s.date, st);
    var lab = ty ? (TYPE_LABEL[ty.key] || ty.label.charAt(0)) : '';
    var h = '<div class="t">' + fmt(s.start) + '-' + fmt(s.end) + '</div>';
    var b = s.brk && s.brk.len > 0 ? s.brk : null;
    if (lab || s.note) h += '<div>' + (lab ? '<span class="ty">' + esc(lab) + '</span>' : '') + (s.note ? '<span class="nt" title="' + esc(s.note) + '">メモ</span>' : '') + '</div>';
    if (b) h += '<div class="br">休 ' + fmt(b.start) + '〜' + fmt(b.start + b.len) + '</div>';
    return h;
  }

  function renderGrid() {
    var wrap = $('gridWrap');
    if (S.loading) { wrap.innerHTML = '<div class="grid-note">読み込み中です…</div>'; S.cells = {}; return; }
    if (S.loadError) { wrap.innerHTML = '<div class="grid-note">読み込めませんでした。</div>'; S.cells = {}; return; }
    if (S.view === 'final' && !S.final.length) {
      wrap.innerHTML = '<div class="grid-note">この期間はまだ確定していません。</div>'; S.cells = {}; return;
    }
    var sl = wrap.scrollLeft, stp = wrap.scrollTop, hadFocus = wrap.contains(document.activeElement);
    var st = S.settings, store = S.store, staff = rows(), shifts = shiftsForView(), dates = S.dates;
    var sIdx = {}, count = {};
    shifts.forEach(function (s) { sIdx[s.staffId + '|' + s.date] = s; });
    var ids = storeIds();
    shifts.forEach(function (s) { if (ids[s.staffId]) count[s.date] = (count[s.date] || 0) + 1; });

    var cellLv = {}, rowLv = {}, coverDays = {};
    if (isDraft()) {
      S.check.issues.forEach(function (is) {
        if (is.level === 'reason' && is.overridden) return;
        if (is.staffId === 'store') { dates.forEach(function (d) { if (is.dates.indexOf(d) >= 0) coverDays[d] = true; }); return; }
        if (!is.dates.length) { upd(rowLv, is.staffId, is.level); return; }
        is.dates.forEach(function (d) { upd(cellLv, is.staffId + '|' + d, is.level); });
      });
    }

    var h = '<table class="grid"><thead><tr><th class="c-name">名前</th><th class="c-h1">この<br>半月</th><th class="c-h2">この月</th>';
    dates.forEach(function (d) {
      var w = R.dow(d), cls = w === 6 ? 'sat' : (w === 0 ? 'sun' : '');
      h += '<th class="dayh ' + cls + '" data-date="' + d + '" title="押すと、この日の図（時間ごとの人数と休憩）が開きます"><div class="dn">' + (+d.slice(8)) + '<span class="dw"> ' + WD[w] + '</span></div>' +
        '<div class="cnt">' + (count[d] || 0) + '人' + (coverDays[d] ? '<span class="cover-mark" title="人がいない時間があります">空き</span>' : '') + '</div></th>';
    });
    h += '</tr></thead><tbody>';
    staff.forEach(function (p) {
      var sm = R.summarize(p, shifts, S.period, st);
      var rl = rowLv[p.id] ? ' ' + LV_CLASS[rowLv[p.id]] : '';
      var over1 = p.kind !== 'monthly' && !!st.partHalfMin && sm.periodMin > st.partHalfMin;
      var mc = p.kind === 'monthly' ? R.monthlyContract(p, st) : null;   // 人ごとの契約があればそれ（無ければ共通の契約）
      var over2 = p.kind === 'monthly' ? !!(mc && mc.maxMonthMin) && sm.monthMin > mc.maxMonthMin : !!st.partMonthMin && sm.monthMin > st.partMonthMin;
      h += '<tr data-staff="' + esc(p.id) + '"><td class="c-name' + rl + '" data-staff="' + esc(p.id) + '"><div class="name">' + esc(p.name) +
        (p.kind === 'monthly' ? '<span class="badge">月給</span>' : '') + '</div>';
      if (mc && mc.maxMonthMin) h += '<div class="sumline' + (over2 ? ' over' : '') + '">月 ' + hoursText(sm.monthMin) + '時間／' + (mc.maxMonthMin / 60) + '時間</div>';
      // 割増の金額は、契約に金額を入れた人だけ（時間だけの契約の人は出さない）
      if (mc && sm.premium) {
        var overP = sm.premium.premiumYen > mc.fixedPremiumYen;
        h += '<div class="sumline' + (overP ? ' over' : '') + '">割増 ' + sm.premium.premiumYen.toLocaleString('ja-JP') + '円／' + mc.fixedPremiumYen.toLocaleString('ja-JP') + '円</div>';
      }
      h += '</td><td class="c-h1' + rl + '"><span class="hours' + (over1 ? ' over' : '') + '">' + hoursText(sm.periodMin) + '</span></td>' +
        '<td class="c-h2' + rl + '"><span class="hours' + (over2 ? ' over' : '') + '">' + hoursText(sm.monthMin) + '</span></td>';
      dates.forEach(function (d) {
        var key = p.id + '|' + d, s = sIdx[key], we = R.isWeekend(d);
        var cls = 'cell' + (we ? ' we' : '') + (cellLv[key] ? ' ' + LV_CLASS[cellLv[key]] : '');
        var inner = '';
        if (s) inner = cellHtml(s);
        else if (isDraft() && S.hopeIdx[key] !== undefined) {
          var hv = S.hopeIdx[key];
          if (hv === 'x') { cls += ' nohope'; inner = '×'; }
          else {
            cls += ' hope';
            var tx = hopeText(hv);
            if (hv && typeof hv.start === 'number') inner = '<div class="t">希望</div><div class="t">' + fmt(hv.start) + '-' + fmt(hv.end) + '</div>';
            else inner = '<div class="t" title="' + esc(tx) + '">' + esc(tx.length > 9 ? tx.slice(0, 9) + '…' : tx) + '</div>';
          }
        }
        h += '<td class="' + cls + '" tabindex="-1" data-s="' + esc(p.id) + '" data-d="' + d + '">' + inner + '</td>';
      });
      h += '</tr>';
    });
    h += '</tbody></table>';
    if (!staff.length) h = '<div class="grid-note">この店のスタッフがいません。「スタッフ」から追加してください。</div>';
    wrap.innerHTML = h;
    wrap.scrollLeft = sl; wrap.scrollTop = stp;

    S.cells = {};
    var first = null;
    Array.prototype.forEach.call(wrap.querySelectorAll('td.cell'), function (td) {
      S.cells[td.dataset.s + '|' + td.dataset.d] = td; if (!first) first = td;
    });
    var selTd = S.sel ? S.cells[S.sel.staffId + '|' + S.sel.date] : null;
    var tabTd = selTd || first;
    if (tabTd) tabTd.tabIndex = 0;
    if (selTd) selTd.classList.add('sel');
    if (hadFocus && selTd) selTd.focus({ preventScroll: true });
    applyHighlight(false);
  }

  /* ---- チェック欄 ---- */
  var GROUPS = [
    { level: 'block', title: '直すまで確定できないこと' },
    { level: 'reason', title: '理由を書けば確定できること' },
    { level: 'warn', title: '確認だけ' }
  ];
  function renderPanel() {
    var body = $('panelBody'), panel = $('panel');
    panel.classList.toggle('closed', !S.panelOpen);
    $('panelToggle').textContent = S.panelOpen ? 'チェック結果を閉じる' : 'チェック結果を開く（あと' + S.check.blockingCount + '件）';
    $('panelToggle').setAttribute('aria-expanded', S.panelOpen ? 'true' : 'false');
    if (S.loading || S.loadError || !S.settings) { body.innerHTML = ''; return; }
    var by = { block: [], reason: [], warn: [] };
    S.check.issues.forEach(function (is) { by[is.level].push(is); });
    var h = '';
    var empty2 = S.view === 'draft2' && !periodStoreShifts(S.shifts).length;
    h += '<div class="ok-msg" id="okMsg"' + (S.check.canConfirm && !empty2 ? '' : ' hidden') + '>' + (S.view === 'draft2' ? 'ルールに合っています' : '確定できます') + '</div>';
    GROUPS.forEach(function (g) {
      var list = by[g.level];
      if (!list.length) return;
      h += '<div class="group-' + g.level + '"><h3><span>' + g.title + '</span><span class="count" data-count="' + g.level + '">' + groupCountText(g.level) + '</span></h3>';
      list.forEach(function (is) {
        var res = g.level === 'reason' && is.overridden;
        h += '<div class="issue ' + g.level + (res ? ' resolved' : '') + (S.hl === is.key ? ' active' : '') + '" data-key="' + esc(is.key) + '">' + esc(is.message);
        if (g.level === 'reason') {
          h += '<input type="text" class="reason-in" data-key="' + esc(is.key) + '" placeholder="理由を書いてください" value="' + esc(S.overrides[is.key] || '') + '">';
        }
        h += '</div>';
      });
      h += '</div>';
    });
    body.innerHTML = h;
  }
  function groupCountText(level) {
    var list = S.check.issues.filter(function (i) { return i.level === level; });
    if (level === 'reason') return '残り ' + list.filter(function (i) { return !i.overridden; }).length + ' 件／' + list.length + ' 件';
    return list.length + ' 件';
  }
  // 理由を入力している間は、入力欄を作り直さずに数や色だけ更新する
  function updatePanelLight() {
    ['block', 'reason', 'warn'].forEach(function (lv) {
      var c = document.querySelector('[data-count="' + lv + '"]'); if (c) c.textContent = groupCountText(lv);
    });
    S.check.issues.forEach(function (is) {
      if (is.level !== 'reason') return;
      Array.prototype.forEach.call(document.querySelectorAll('.issue.reason'), function (el) {
        if (el.getAttribute('data-key') === is.key) el.classList.toggle('resolved', is.overridden);
      });
    });
    $('panelToggle').textContent = S.panelOpen ? 'チェック結果を閉じる' : 'チェック結果を開く（あと' + S.check.blockingCount + '件）';
    var ok = $('okMsg'); if (ok) ok.hidden = !S.check.canConfirm;
  }

  /* ---- 指摘の強調 ---- */
  function applyHighlight(scroll) {
    Array.prototype.forEach.call(document.querySelectorAll('.hl'), function (el) { el.classList.remove('hl'); });
    Array.prototype.forEach.call(document.querySelectorAll('.issue.active'), function (el) { el.classList.remove('active'); });
    if (!S.hl) return;
    var is = null;
    S.check.issues.forEach(function (i) { if (i.key === S.hl) is = i; });
    if (!is) { S.hl = ''; return; }
    Array.prototype.forEach.call(document.querySelectorAll('.issue'), function (el) { if (el.getAttribute('data-key') === S.hl) el.classList.add('active'); });
    var targets = [];
    if (is.staffId === 'store') {
      Array.prototype.forEach.call(document.querySelectorAll('th.dayh'), function (th) { if (is.dates.indexOf(th.dataset.date) >= 0) targets.push(th); });
    } else if (!is.dates.length) {
      Array.prototype.forEach.call(document.querySelectorAll('td.c-name'), function (td) { if (td.dataset.staff === is.staffId) targets.push(td); });
    } else {
      is.dates.forEach(function (d) { var td = S.cells[is.staffId + '|' + d]; if (td) targets.push(td); });
    }
    targets.forEach(function (t) { t.classList.add('hl'); });
    if (scroll && targets[0]) targets[0].scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }

  /* ================= 6 入力ポップアップ ================= */
  function openEditor(staffId, date) {
    if (!canEdit()) return;
    S.ed = { staffId: staffId, date: date };
    renderEditor();
    var ed = $('editor'); ed.hidden = false;
    positionEditor();
    var b = ed.querySelector('.types button'); if (b) b.focus();
  }
  // メモは入力欄を離れる前に必ず取り込む（外をクリック・Escape で閉じても消えないように）
  function commitNote() {
    var ed = S.ed, inp = $('edNote');
    if (!ed || !inp || $('editor').hidden) return;
    var s = getShift(ed.staffId, ed.date);
    if (s && (s.note || '') !== inp.value) { s.note = inp.value; reindex(); renderGrid(); scheduleSave(); }
  }
  function closeEditor(refocus) {
    if (!S.ed) { $('editor').hidden = true; return; }
    commitNote();
    var ed = S.ed; S.ed = null;
    $('editor').hidden = true;
    if (refocus) focusCell(ed.staffId, ed.date);
  }
  function breakOptions(s) {
    var bs = R.breakSlots(s, S.store, S.settings), len = bs.len, out = bs.slots.slice();
    if (!len) return { len: 0, options: out };
    if (s.brk && s.brk.len > 0 && out.indexOf(s.brk.start) < 0) { out.push(s.brk.start); out.sort(function (a, b) { return a - b; }); }
    return { len: len, options: out };
  }
  function renderEditor() {
    var ed = S.ed, ep = $('editor'); if (!ed) return;
    var p = staffById(ed.staffId), s = getShift(ed.staffId, ed.date), st = S.settings;
    var curTy = s ? R.classify(s, S.store, ed.date, st) : null;
    var h = '<h4>' + esc(p ? p.name : '') + '　' + dayLabel(ed.date) + '</h4>';
    var hv = S.hopeIdx[ed.staffId + '|' + ed.date];
    if (hv !== undefined) {
      if (hv === 'x') h += '<div class="hint">希望：出られません</div>';
      else if (hv && typeof hv.start === 'number') h += '<div class="hint">希望：' + fmt(hv.start) + '-' + fmt(hv.end) + ' <button type="button" data-act="hope">希望どおりに入れる</button></div>';
      else h += '<div class="hint">希望：' + esc(hv && hv.note ? hv.note : '') + '</div>';
    }
    h += '<div class="row types">';
    st.types.forEach(function (ty) {
      var tt = R.typeTimes(ty, S.store, ed.date);
      h += '<button type="button" data-act="type" data-key="' + esc(ty.key) + '"' + (curTy && curTy.key === ty.key ? ' class="cur"' : '') + '>' +
        esc(ty.label) + '<br><small>' + fmt(tt.start) + '-' + fmt(tt.end) + '</small></button>';
    });
    h += '</div>';
    h += '<div class="row"><label for="edRange">時間を自分で入れる（例　14:30-23:00　14.5-23　23:30-5:00）</label>' +
      '<input type="text" id="edRange" value="' + (s ? fmt(s.start) + '-' + fmt(s.end) : '') + '" autocomplete="off">' +
      '<button type="button" data-act="range">入れる</button><div class="err" id="edErr"></div></div>';
    if (s) {
      var bo = breakOptions(s);
      h += '<div class="row"><label for="edBrk">休憩の始まり</label><select id="edBrk"' + (bo.len ? '' : ' disabled') + '>';
      if (!bo.len) h += '<option>休憩はありません</option>';
      bo.options.forEach(function (t) {
        h += '<option value="' + t + '"' + (s.brk && s.brk.start === t ? ' selected' : '') + '>' + fmt(t) + '〜' + fmt(t + bo.len) + '</option>';
      });
      h += '</select><button type="button" data-act="brkauto"' + (bo.len && s.brkManual ? '' : ' disabled') + '>自動に戻す</button></div>';
      h += '<div class="row"><label for="edNote">メモ</label><input type="text" id="edNote" value="' + esc(s.note || '') + '" autocomplete="off"></div>';
    }
    h += '<div class="row"><button type="button" data-act="dayview">この日の図（時間ごとの人数と休憩）</button></div>';
    h += '<div class="row">' + (s ? '<button type="button" class="danger" data-act="off">休み（消す）</button>' : '') +
      '<button type="button" class="close" data-act="close">閉じる</button></div>';
    ep.innerHTML = h;
  }
  function positionEditor() {
    var ep = $('editor'), ed = S.ed;
    if (!ed || ep.hidden) return;
    if (window.innerWidth <= 700) { ep.style.left = ep.style.top = ''; return; }
    var td = S.cells[ed.staffId + '|' + ed.date]; if (!td) return;
    var r = td.getBoundingClientRect(), w = ep.offsetWidth || 300, hgt = ep.offsetHeight || 300;
    var left = Math.min(Math.max(8, r.left), window.innerWidth - w - 8);
    var top = r.bottom + 4;
    if (top + hgt > window.innerHeight - 8) top = Math.max(8, r.top - hgt - 4);
    ep.style.left = left + 'px'; ep.style.top = top + 'px';
  }

  function placeDay(date) {
    var ids = storeIds();
    var day = S.shifts.filter(function (s) { return s.date === date && ids[s.staffId]; });
    R.placeBreaks(day, S.settings, S.store);
  }
  function afterChange(date) {
    placeDay(date); reindex(); recheck(); renderAll(); scheduleSave();
  }
  function setTimes(staffId, date, start, end) {
    var s = getShift(staffId, date);
    if (!s) { S.shifts.push({ staffId: staffId, date: date, start: start, end: end, brk: null, brkManual: false, note: '' }); }
    else {
      if (s.start !== start || s.end !== end) { s.brk = null; s.brkManual = false; }
      s.start = start; s.end = end;
    }
    afterChange(date);
  }
  function clearShift(staffId, date) {
    var s = getShift(staffId, date); if (!s) return;
    S.shifts.splice(S.shifts.indexOf(s), 1);
    afterChange(date);
  }
  function setBreak(staffId, date, startMin) {
    var s = getShift(staffId, date); if (!s) return;
    var len = R.breakFor(s, S.store, S.settings);
    if (!len) return;
    s.brk = { start: startMin, len: len }; s.brkManual = true;
    afterChange(date);
  }
  function resetBreak(staffId, date) {
    var s = getShift(staffId, date); if (!s) return;
    s.brk = null; s.brkManual = false;
    afterChange(date);
  }

  function editorClick(e) {
    var b = e.target.closest ? e.target.closest('button[data-act]') : null; if (!b || !S.ed) return;
    var ed = S.ed, act = b.dataset.act;
    if (act === 'close') { closeEditor(true); return; }
    if (act === 'type') {
      var ty = S.settings.types.filter(function (t) { return t.key === b.dataset.key; })[0]; if (!ty) return;
      var tt = R.typeTimes(ty, S.store, ed.date);
      closeEditor(true); setTimes(ed.staffId, ed.date, tt.start, tt.end); return;
    }
    if (act === 'hope') {
      var hv = S.hopeIdx[ed.staffId + '|' + ed.date];
      if (hv && typeof hv.start === 'number') { closeEditor(true); setTimes(ed.staffId, ed.date, hv.start, hv.end); }
      return;
    }
    if (act === 'range') { applyRange(); return; }
    if (act === 'off') { closeEditor(true); clearShift(ed.staffId, ed.date); return; }
    if (act === 'brkauto') { resetBreak(ed.staffId, ed.date); renderEditor(); positionEditor(); return; }
    if (act === 'dayview') { var dd = ed.date; closeEditor(false); openDayView(dd); return; }
  }
  function applyRange() {
    var ed = S.ed; if (!ed) return;
    var v = $('edRange').value, r = R.parseRange(v);
    if (!r) { $('edErr').textContent = '読み取れませんでした。「14:30-23:00」のように入れてください。'; return; }
    closeEditor(true); setTimes(ed.staffId, ed.date, r.start, r.end);
  }
  function editorChange(e) {
    var ed = S.ed; if (!ed) return;
    if (e.target.id === 'edBrk') { setBreak(ed.staffId, ed.date, +e.target.value); renderEditor(); positionEditor(); }
    else if (e.target.id === 'edNote') {
      var s = getShift(ed.staffId, ed.date); if (!s) return;
      s.note = e.target.value; reindex(); renderGrid(); scheduleSave();
    }
  }
  function editorKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeEditor(true); }
    else if (e.key === 'Enter' && e.target.id === 'edRange') { e.preventDefault(); applyRange(); }
    else if (e.key === 'Enter' && e.target.id === 'edNote') { e.preventDefault(); editorChange(e); closeEditor(true); }
  }

  /* ---- 表の中の移動 ---- */
  function focusCell(staffId, date) {
    var td = S.cells[staffId + '|' + date]; if (!td) return;
    S.sel = { staffId: staffId, date: date };
    td.focus();
  }
  function selectCell(td) {
    var prev = S.sel ? S.cells[S.sel.staffId + '|' + S.sel.date] : null;
    if (prev) { prev.classList.remove('sel'); prev.tabIndex = -1; }
    S.sel = { staffId: td.dataset.s, date: td.dataset.d };
    td.classList.add('sel'); td.tabIndex = 0;
  }
  function gridKey(e) {
    var td = e.target.closest ? e.target.closest('td.cell') : null; if (!td) return;
    var staff = rows(), si = -1, di = S.dates.indexOf(td.dataset.d);
    staff.forEach(function (p, i) { if (p.id === td.dataset.s) si = i; });
    var k = e.key, ns = si, nd = di;
    if (k === 'ArrowLeft') nd--; else if (k === 'ArrowRight') nd++; else if (k === 'ArrowUp') ns--; else if (k === 'ArrowDown') ns++;
    else if (k === 'Enter') { e.preventDefault(); openEditor(td.dataset.s, td.dataset.d); return; }
    else if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); if (canEdit()) clearShift(td.dataset.s, td.dataset.d); return; }
    else if (k === 'Escape') { closeEditor(false); return; }
    else return;
    e.preventDefault();
    if (ns < 0 || ns >= staff.length || nd < 0 || nd >= S.dates.length) return;
    var nt = S.cells[staff[ns].id + '|' + S.dates[nd]];
    if (nt) { nt.focus(); nt.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  }

  /* ================= 7 保存・確定・コピー ================= */
  function scheduleSave() {
    if (S.conflict) return;
    S.dirty = true; setStatus('pending');
    clearTimeout(S.saveTimer);
    S.saveTimer = setTimeout(function () { flushSave(); }, 1500);
  }
  // 保存が終わったら true（保存するものが無いときも true）
  function flushSave() {
    clearTimeout(S.saveTimer);
    if (S.conflict) return Promise.resolve(false);
    if (S.saveChain) return S.saveChain.then(function () { return S.dirty ? flushSave() : !S.conflict && S.saveState !== 'error'; });
    if (!S.dirty) return Promise.resolve(true);
    S.dirty = false; setStatus('saving');
    var two = S.draftNo === 2;
    var payload = {
      store: S.store, period: S.period,
      shifts: periodStoreShifts(S.shifts).map(normShift),
      overrides: Object.assign({}, S.overrides)
    };
    payload[two ? 'baseRev2' : 'baseRev'] = S.baseRev;
    var p = (two ? S.api.draft2Save(payload) : S.api.save(payload)).then(function (res) {
      if (two) S.baseRev = S.info.rev2 = res.rev2;
      else S.baseRev = S.info.rev = res.rev;
      setStatus(S.dirty ? 'pending' : 'saved');
      return true;
    }, function (e) {
      if (e.code === 'conflict') { S.conflict = true; S.dirty = false; setStatus(''); renderBanner(); renderTop(); }
      else { S.dirty = true; setStatus('error'); }
      return false;
    }).then(function (ok) { S.saveChain = null; return ok; });
    S.saveChain = p;
    return p;
  }

  function doConfirm() {
    if (S.draftNo !== 1 || !S.check.canConfirm || S.conflict || S.busy) return;   // 確定は作成中1からだけ
    $('btnConfirm').disabled = true;
    flushSave().then(function (ok) {
      if (!ok) { toast(S.conflict ? '先に読み込み直してください。' : '保存できなかったため、確定できませんでした。', 'err'); renderTop(); return; }
      return S.api.confirm({ store: S.store, period: S.period, baseRev: S.baseRev }).then(function (res) {
        var t = res.confirmedAt ? fmtJstTime(res.confirmedAt) : '';
        toast('確定しました' + (t ? '（' + t + '）' : ''), 'ok', 5000);
        return load();
      }, function (e) {
        if (e.code === 'conflict') { S.conflict = true; renderBanner(); renderTop(); }
        else toast(e.code === 'blocked' ? '確定できませんでした。' + (e.message || '') : (e.message || '確定できませんでした。'), 'err', 6000);
        renderTop();
      });
    });
  }

  function lineText() {
    var useFinal = S.view === 'final' || S.final.length > 0;
    var list = useFinal ? S.final : periodStoreShifts(S.shifts);
    var byDate = {};
    list.forEach(function (s) { (byDate[s.date] = byDate[s.date] || []).push(s); });
    var order = {}; S.staff.forEach(function (p) { order[p.id] = p.order; });
    var lines = [STORE_NAME[S.store] + ' ' + periodLabel(S.period) + (useFinal ? '' : S.draftNo === 2 ? '（作成中2）' : '（作成中）'), ''];
    S.dates.forEach(function (d) {
      var day = byDate[d]; if (!day || !day.length) return;
      day.sort(function (a, b) { return a.start - b.start || (order[a.staffId] - order[b.staffId]); });
      lines.push(dayLabel(d));
      day.forEach(function (s) {
        var p = staffById(s.staffId), b = s.brk && s.brk.len > 0 ? s.brk : null;
        lines.push((p ? p.name : '') + ' ' + fmt(s.start) + '-' + fmt(s.end) + (b ? '（休 ' + fmt(b.start) + '-' + fmt(b.start + b.len) + '）' : ''));
      });
      lines.push('');
    });
    return lines.join('\n').replace(/\n+$/, '\n');
  }
  function copyFallback(text) {
    var ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    if (!ok) throw new Error('copy');
  }
  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () { copyFallback(text); });
    }
    try { copyFallback(text); return Promise.resolve(); } catch (e) { return Promise.reject(e); }
  }
  function doCopy() {
    var text = lineText();
    copyText(text).then(function () {
      var two = S.view === 'draft2' && S.final.length > 0;
      var warn = two || (S.view === 'draft' && S.final.length && draftDiffersFromFinal());
      toast(two ? '確定の内容をコピーしました（作成中2ではありません）' : warn ? 'コピーしました（確定のあとに直した分は入っていません）' : 'コピーしました', warn ? '' : 'ok', 4500);
    }, function () { toast('コピーできませんでした。', 'err'); });
  }

  /* ================= 7b スタッフ用の画像 ================= */
  // 確定したシフトだけを、名前・時刻・型・休憩の1枚の画像にする（時間の合計・金額・月給の印・メモ・人数は載せない）。
  // 外のライブラリは使わず canvas に直接描く。送るのは小窓のボタンで（iOS は押した直後でないと共有の画面が開かないため、
  // 先に画像を作っておき、押されたら作ってある画像をそのまま渡す）。
  var IMG_TYPE_COLOR = { early: ['#fff1d6', '#8a5a00'], mid: ['#e2f3e6', '#2c6e40'], late: ['#e5eafa', '#34509b'], through: ['#f0e5f8', '#6e3a91'] };
  var IMG_OTHER_COLOR = ['#eceff3', '#4f5a68'];
  var IMG_FONT = '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", Meiryo, sans-serif';
  var imgState = null; // { url, file, name }

  function finalInPeriod() {
    return S.final.filter(function (s) { return S.dates.indexOf(s.date) >= 0; });
  }
  function personById(id) {
    for (var i = 0; i < S.allStaff.length; i++) if (S.allStaff[i].id === id) return S.allStaff[i];
    return staffById(id);
  }
  // 画像に載せる人と、人×日のシフト。黙って落とす行が出ないよう、合わないときは理由を返して止める
  function staffImageData() {
    var list = finalInPeriod();
    if (!list.length) return { error: 'この期間はまだ確定していません。確定してから作ってください。' };
    var people = rows().slice(), inRows = {}, idx = {}, extra = [];
    people.forEach(function (p) { inRows[p.id] = true; });
    for (var i = 0; i < list.length; i++) {
      var s = list[i], k = s.staffId + '|' + s.date;
      if (idx[k]) return { error: '確定の中で、同じ人が同じ日に2回入っています（' + dayLabel(s.date) + '）。作成中1で直して確定し直してください。' };
      idx[k] = s;
      if (!inRows[s.staffId]) {
        var p = personById(s.staffId);
        if (!p) return { error: '確定の中に、在籍を外した人のシフトがあるため作れません（' + dayLabel(s.date) + '）。スプレッドシートの「スタッフ」タブでその人の在籍を TRUE に戻すと作れます。' };
        inRows[p.id] = true; extra.push(p);
      }
    }
    extra.sort(function (a, b) { return (a.order - b.order) || String(a.name).localeCompare(String(b.name), 'ja'); });
    return { people: people.concat(extra), idx: idx, count: list.length };
  }

  function drawStaffImage(data) {
    var dates = S.dates, people = data.people, st = S.settings;
    var PAD = 24, NAME_W = 140, COL_W = 124, TITLE_H = 70, HEAD_H = 52, ROW_H = 70, FOOT = 10;
    var W = PAD * 2 + NAME_W + COL_W * dates.length;
    var H = PAD * 2 + TITLE_H + HEAD_H + ROW_H * Math.max(people.length, 1) + FOOT;
    var scale = Math.min(2, Math.sqrt(16000000 / (W * H))); // iOS の canvas の上限（約1,670万画素）に収める
    var cv = document.createElement('canvas');
    cv.width = Math.round(W * scale); cv.height = Math.round(H * scale);
    var c = cv.getContext('2d');
    c.scale(scale, scale);
    function font(size, weight) { c.font = (weight || 400) + ' ' + size + 'px ' + IMG_FONT; }
    function text(t, x, y, align) { c.textAlign = align || 'left'; c.fillText(t, x, y); }
    // 入りきらないときは字を小さくし（minSize まで）、それでも入らなければ末尾を「…」にする
    function fitText(t, maxW, size, weight, minSize) {
      font(size, weight);
      while (size > minSize && c.measureText(t).width > maxW) { size--; font(size, weight); }
      return fit(t, maxW);
    }
    function fit(t, maxW) {
      if (c.measureText(t).width <= maxW) return t;
      while (t.length > 1 && c.measureText(t + '…').width > maxW) t = t.slice(0, -1);
      return t + '…';
    }
    function roundRect(x, y, w, h, r) {
      c.beginPath();
      c.moveTo(x + r, y); c.lineTo(x + w - r, y); c.quadraticCurveTo(x + w, y, x + w, y + r);
      c.lineTo(x + w, y + h - r); c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      c.lineTo(x + r, y + h); c.quadraticCurveTo(x, y + h, x, y + h - r);
      c.lineTo(x, y + r); c.quadraticCurveTo(x, y, x + r, y);
      c.closePath();
    }
    c.textBaseline = 'alphabetic';
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, W, H);

    // 見出し：店・期間・確定の日時（確定し直したときに、どれが新しいか分かるように）
    font(30, 800); c.fillStyle = '#1d2430';
    text('OAK ' + STORE_NAME[S.store] + '　' + periodLabel(S.period) + '　シフト', PAD, PAD + 32);
    font(16, 500); c.fillStyle = '#556070';
    text((S.info.confirmedAt ? '確定 ' + fmtJst(S.info.confirmedAt) : '確定') + '　　休＝休憩の時間', PAD, PAD + 60);

    var gx = PAD, gy = PAD + TITLE_H, gw = NAME_W + COL_W * dates.length, rowsN = Math.max(people.length, 1);
    var gh = HEAD_H + ROW_H * rowsN;

    // 日付の見出しと土日の色
    c.fillStyle = '#f3f5f8'; c.fillRect(gx, gy, gw, HEAD_H);
    dates.forEach(function (d, i) {
      var x = gx + NAME_W + COL_W * i, w = R.dow(d);
      if (w === 6 || w === 0) { c.fillStyle = w === 6 ? '#f4f8fe' : '#fdf4f4'; c.fillRect(x, gy + HEAD_H, COL_W, ROW_H * rowsN); }
      c.fillStyle = w === 6 ? '#2f6fb5' : (w === 0 ? '#c0392b' : '#1d2430');
      font(21, 800); text(String(+d.slice(8)), x + COL_W / 2 - 10, gy + 34, 'center');
      font(15, 600); text(WD[w], x + COL_W / 2 + 16, gy + 34, 'center');
    });
    font(15, 600); c.fillStyle = '#556070'; text('名前', gx + 12, gy + 33);

    // 人ごとの行
    var drawn = 0;
    people.forEach(function (p, r) {
      var y = gy + HEAD_H + ROW_H * r;
      c.fillStyle = '#fafbfc'; c.fillRect(gx, y, NAME_W, ROW_H);
      c.fillStyle = '#1d2430';
      text(fitText(String(p.name), NAME_W - 20, 17, 700, 11), gx + 12, y + ROW_H / 2 + 6);
      dates.forEach(function (d, i) {
        var s = data.idx[p.id + '|' + d]; if (!s) return;
        drawn++;
        var x = gx + NAME_W + COL_W * i, cx = x + COL_W / 2;
        var ty = R.classify(s, S.store, d, st), col = ty && IMG_TYPE_COLOR[ty.key] ? IMG_TYPE_COLOR[ty.key] : IMG_OTHER_COLOR;
        c.fillStyle = col[0]; roundRect(x + 4, y + 4, COL_W - 8, ROW_H - 8, 7); c.fill();
        c.fillStyle = '#1d2430'; text(fitText(fmt(s.start) + '-' + fmt(s.end), COL_W - 12, 16, 700, 11), cx, y + 24, 'center');
        if (ty) { c.fillStyle = col[1]; font(13, 700); text(ty.label, cx, y + 43, 'center'); }
        var b = s.brk && s.brk.len > 0 ? s.brk : null;
        if (b) { c.fillStyle = '#3d4754'; text(fitText('休 ' + fmt(b.start) + '-' + fmt(b.start + b.len), COL_W - 12, 13, 500, 10), cx, y + 61, 'center'); }
      });
    });
    if (!people.length) { font(15, 500); c.fillStyle = '#556070'; text('スタッフがいません', gx + 12, gy + HEAD_H + 40); }

    // 罫線
    c.strokeStyle = '#d5dbe3'; c.lineWidth = 1;
    c.beginPath();
    for (var r = 0; r <= rowsN; r++) { var yy = gy + HEAD_H + ROW_H * r + 0.5; c.moveTo(gx, yy); c.lineTo(gx + gw, yy); }
    for (var i = 1; i <= dates.length; i++) { var xx = gx + NAME_W + COL_W * i + 0.5; c.moveTo(xx, gy); c.lineTo(xx, gy + gh); }
    c.stroke();
    c.strokeStyle = '#9aa5b3'; c.lineWidth = 1.5;
    c.strokeRect(gx + 0.5, gy + 0.5, gw - 1, gh - 1);
    c.beginPath(); c.moveTo(gx + NAME_W + 0.5, gy); c.lineTo(gx + NAME_W + 0.5, gy + gh); c.stroke();

    if (drawn !== data.count) return { error: '画像に載せた数（' + drawn + '件）が確定の数（' + data.count + '件）と合わないため、止めました。' };
    return { canvas: cv };
  }

  function canvasToBlob(cv) {
    return new Promise(function (resolve, reject) {
      if (cv.toBlob) { cv.toBlob(function (b) { if (b) resolve(b); else reject(new Error('blob')); }, 'image/png'); return; }
      try {
        var bin = atob(cv.toDataURL('image/png').split(',')[1]), arr = new Uint8Array(bin.length);
        for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        resolve(new Blob([arr], { type: 'image/png' }));
      } catch (e) { reject(e); }
    });
  }
  function dropStaffImage() {
    if (imgState && imgState.url) { try { URL.revokeObjectURL(imgState.url); } catch (e) { /* 何もしない */ } }
    imgState = null;
  }
  function openStaffImage() {
    closeEditor(false);
    var data = staffImageData();
    if (data.error) { toast(data.error, 'err', 7000); return; }
    var out;
    try { out = drawStaffImage(data); } catch (e) { toast('画像を作れませんでした。', 'err'); return; }
    if (out.error) { toast(out.error, 'err', 7000); return; }
    var store = S.store, period = S.period;
    canvasToBlob(out.canvas).then(function (blob) {
      if (store !== S.store || period !== S.period) return; // 作っている間に店や期間を変えた
      dropStaffImage();
      var name = 'OAK_' + STORE_NAME[store] + '_' + period.slice(0, 4) + '年' + (+period.slice(5, 7)) + '月' + (period.slice(8) === '1' ? '前半' : '後半') + '_シフト.png';
      var file = null;
      try { file = new File([blob], name, { type: 'image/png' }); } catch (e) { file = null; }
      imgState = { url: URL.createObjectURL(blob), file: file, name: name };
      var share = false;
      try { share = !!(file && navigator.share && navigator.canShare && navigator.canShare({ files: [file] })); } catch (e2) { share = false; }
      var warn = S.final.length && draftDiffersFromFinal()
        ? '<p class="note img-warn">確定のあとに作成中1で直した分は入っていません。入れるときは確定し直してください。</p>' : '';
      openModal('<div class="modal-box wide img-box"><h2>スタッフ用の画像（' + esc(STORE_NAME[store] + ' ' + periodLabel(period)) + '）</h2>' + warn +
        '<p class="note">確定したシフトの名前・時間・休憩だけを載せています（時間の合計や金額は載せません）。' +
        'うまく送れないときは、画像を長押し（Mac は右クリック）して保存してください。</p>' +
        '<div class="img-prev"><img src="' + imgState.url + '" alt="' + esc(STORE_NAME[store] + ' ' + periodLabel(period)) + 'のシフト"></div>' +
        '<div class="modal-actions">' +
        (share ? '<button type="button" data-act="imgShare" class="primary">LINE などに送る</button>' : '') +
        '<button type="button" data-act="imgSave"' + (share ? '' : ' class="primary"') + '>画像を保存</button>' +
        '<button type="button" data-act="mclose">閉じる</button></div></div>');
    }, function () { toast('画像を作れませんでした。', 'err'); });
  }
  function shareStaffImage() {
    if (!imgState || !imgState.file) return;
    navigator.share({ files: [imgState.file] }).catch(function (e) {
      if (e && e.name === 'AbortError') return; // 自分でやめたとき
      toast('送れませんでした。「画像を保存」か、画像の長押しで保存してください。', 'err', 6000);
    });
  }
  function saveStaffImage() {
    if (!imgState) return;
    var a = document.createElement('a');
    a.href = imgState.url; a.download = imgState.name;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
  }

  /* ================= 8 ダイアログ ================= */
  function openModal(html) {
    var m = $('modal'); m.innerHTML = html; m.hidden = false;
  }
  function closeModal() { var m = $('modal'); m.hidden = true; m.innerHTML = ''; S.dayView = null; dayDrag = null; S.punchOpen = false; dropStaffImage(); }

  function openHopeDialog() {
    if (!canEdit()) return;
    closeEditor(false);
    var name = '作成中' + S.draftNo;
    openModal('<div class="modal-box"><h2>希望を読み込む</h2><p class="note" id="hpMsg">今のシフト表のタブを調べています…</p>' +
      '<div class="tab-list" id="hpList"></div>' +
      '<p class="note">どちらのボタンでも、もう入っているシフトは消えません。<br>' +
      '・希望として読み込む：空いている日に希望が薄く出ます。前に読み込んだ希望は、選んだタブの希望に入れ替わります。<br>' +
      '・' + name + 'に入れる：空いている日だけに、シフトとして入れます。</p><div id="hpRes"></div>' +
      '<div class="modal-actions"><button type="button" data-act="hpHope" disabled>希望として読み込む</button>' +
      '<button type="button" data-act="hpDraft" disabled>' + name + 'に入れる</button>' +
      '<button type="button" data-act="mclose">閉じる</button></div></div>');
    flushSave().then(function () { return S.api.hopeTabs({ store: S.store }); }).then(function (res) {
      var tabs = res.tabs || [];
      if (!tabs.length) { $('hpMsg').textContent = '読み込めるタブが見つかりませんでした。'; return; }
      $('hpMsg').textContent = STORE_NAME[S.store] + '（' + periodLabel(S.period) + '）に読み込むタブを選んでください。';
      $('hpList').innerHTML = tabs.map(function (t, i) {
        return '<label><input type="radio" name="hpTab" value="' + esc(t) + '"' + (i === 0 ? ' checked' : '') + '> ' + esc(t) + '</label>';
      }).join('');
      Array.prototype.forEach.call(document.querySelectorAll('#modal button[data-act^="hp"]'), function (b) { b.disabled = false; });
    }, function (e) { $('hpMsg').textContent = e.message || 'タブの一覧を読み込めませんでした。'; });
  }
  function runImport(as) {
    var r = document.querySelector('#modal input[name="hpTab"]:checked'); if (!r) return;
    var name = '作成中' + S.draftNo;
    if (as === 'draft' && !window.confirm(name + 'に入れます。すでにシフトが入っている日は上書きしません。よろしいですか？')) return;
    var res = $('hpRes'); res.className = 'result'; res.textContent = '読み込み中です…';
    Array.prototype.forEach.call(document.querySelectorAll('#modal button[data-act^="hp"]'), function (b) { b.disabled = true; });
    flushSave().then(function (ok) {
      if (!ok) throw new Error('先に保存できていないため、読み込めませんでした。');
      return S.api.importTab({ store: S.store, period: S.period, tab: r.value, as: as === 'draft' && S.draftNo === 2 ? 'draft2' : as });
    }).then(function (out) {
      var msg = as === 'hope' ? '希望として読み込みました（' + (out.hopes ? out.hopes.length : 0) + '件）。' : name + 'に入れました' + (out.added !== undefined ? '（' + out.added + '件）' : '') + '。';
      if (out.unknownNames && out.unknownNames.length) msg += ' スタッフに無い名前があります：' + out.unknownNames.join('、');
      res.className = 'result'; res.textContent = msg;
      Array.prototype.forEach.call(document.querySelectorAll('#modal button[data-act^="hp"]'), function (b) { b.disabled = false; });
      return load();
    }).catch(function (e) {
      res.className = 'result err'; res.textContent = e.message || '読み込めませんでした。';
      Array.prototype.forEach.call(document.querySelectorAll('#modal button[data-act^="hp"]'), function (b) { b.disabled = false; });
    });
  }

  var staffDraft = [];
  function staffRowHtml(p, i) {
    return '<tr data-i="' + i + '" data-id="' + esc(p.id || '') + '">' +
      '<td><input type="text" data-f="name" value="' + esc(p.name) + '" aria-label="名前"></td>' +
      '<td><input type="text" data-f="sheetName" value="' + esc(p.sheetName) + '" aria-label="シフト表での名前"></td>' +
      '<td><select data-f="store" aria-label="店"><option value="ikebukuro"' + (p.store === 'ikebukuro' ? ' selected' : '') + '>池袋</option><option value="sannomiya"' + (p.store === 'sannomiya' ? ' selected' : '') + '>三宮</option></select></td>' +
      '<td><select data-f="kind" aria-label="区分"><option value="part"' + (p.kind !== 'monthly' ? ' selected' : '') + '>アルバイト</option><option value="monthly"' + (p.kind === 'monthly' ? ' selected' : '') + '>月給</option></select></td>' +
      '<td><label class="ot"><input type="checkbox" data-f="allowOvertime"' + (p.allowOvertime ? ' checked' : '') + '>1日8時間・週40時間を超えてもよい</label></td>' +
      '<td><input type="number" data-f="order" value="' + esc(p.order) + '" aria-label="並び順"></td>' +
      '<td><label><input type="checkbox" data-f="active"' + (p.active !== false ? ' checked' : '') + '> 在籍</label></td></tr>';
  }
  function openStaffDialog() {
    closeEditor(false);
    staffDraft = S.allStaff.slice().sort(function (a, b) {
      return (a.store === b.store ? 0 : (a.store === 'ikebukuro' ? -1 : 1)) || (a.order - b.order);
    }).map(function (p) { return Object.assign({}, p); });
    openModal('<div class="modal-box wide"><h2>スタッフ</h2>' +
      '<p class="note">「シフト表での名前」は、今のシフト表に書いてある名前です。希望や確定の読み込みで使います。</p>' +
      '<div class="staff-wrap"><table class="staff"><thead><tr><th>名前</th><th>シフト表での名前</th><th>店</th><th>区分</th><th>超過</th><th>並び順</th><th>在籍</th></tr></thead>' +
      '<tbody id="staffBody">' + staffDraft.map(staffRowHtml).join('') + '</tbody></table></div>' +
      '<div id="stRes"></div>' +
      '<div class="modal-actions"><button type="button" data-act="stAdd" style="margin-right:auto">スタッフを追加</button>' +
      '<button type="button" data-act="stSave" class="primary">保存する</button><button type="button" data-act="mclose">閉じる</button></div></div>');
  }
  function readStaffRows() {
    var out = [];
    Array.prototype.forEach.call(document.querySelectorAll('#staffBody tr'), function (tr) {
      var o = { id: tr.dataset.id || '' };
      Array.prototype.forEach.call(tr.querySelectorAll('[data-f]'), function (el) {
        var f = el.dataset.f;
        o[f] = el.type === 'checkbox' ? el.checked : (f === 'order' ? Number(el.value) || 0 : el.value);
      });
      out.push(o);
    });
    return out;
  }
  function saveStaff() {
    var list = readStaffRows(), res = $('stRes');
    for (var i = 0; i < list.length; i++) {
      list[i].name = String(list[i].name).trim(); list[i].sheetName = String(list[i].sheetName).trim() || list[i].name;
      if (!list[i].name) { res.className = 'result err'; res.textContent = '名前が空のところがあります。'; return; }
    }
    res.className = 'result'; res.textContent = '保存中です…';
    flushSave().then(function () { return S.api.staffSave({ staff: list }); }).then(function (out) {
      S.allStaff = out.staff || list;
      res.className = 'result'; res.textContent = '保存しました。';
      return load();
    }).then(function () { closeModal(); toast('スタッフを保存しました', 'ok'); },
      function (e) { res.className = 'result err'; res.textContent = e.message || '保存できませんでした。'; });
  }

  /* ================= 9 イベント ================= */
  /* ================= 8b 日ごとの図・ルール一覧 ================= */
  var dayDrag = null;   // 休憩を引っ張っている間の状態
  function dayShiftsOf(date) {
    var ids = storeIds();
    return shiftsForView().filter(function (s) { return s.date === date && ids[s.staffId]; });
  }
  function openDayView(date) {
    closeEditor(false);
    S.dayView = date;
    renderDayView();
  }
  // 横軸：その日の営業時間と、勤務・希望の最初と最後から決める（1時間単位で切りのよい所まで）
  function dayAxis(date, spans) {
    var oh = R.openHours(S.store, date, S.settings) || [870, 1740], lo = oh[0], hi = oh[1];
    spans.forEach(function (x) { lo = Math.min(lo, x.start); hi = Math.max(hi, x.end); });
    lo = Math.floor(lo / 60) * 60; hi = Math.ceil(hi / 60) * 60;
    return { from: lo, to: hi, open: oh };
  }
  function dvPos(ax, a, b) {
    var span = ax.to - ax.from, x1 = Math.max(a, ax.from), x2 = Math.min(b, ax.to);
    return 'left:' + ((x1 - ax.from) / span * 100).toFixed(3) + '%;width:' + (Math.max(0, x2 - x1) / span * 100).toFixed(3) + '%';
  }
  function dvBack(ax) {
    var st = S.settings, w = st.breakWindow, h = '';
    if (ax.open[0] > ax.from) h += '<div class="dv-closed" style="' + dvPos(ax, ax.from, ax.open[0]) + '"></div>';
    if (ax.open[1] < ax.to) h += '<div class="dv-closed" style="' + dvPos(ax, ax.open[1], ax.to) + '"></div>';
    if (w) h += '<div class="dv-want" style="' + dvPos(ax, w[0], w[1]) + '"></div>';
    return h;
  }
  function renderDayView() {
    var date = S.dayView; if (!date) return;
    if (S.loading) return;
    if (S.loadError || S.dates.indexOf(date) < 0 || !S.settings) { closeModal(); return; }
    var st = S.settings, edit = canEdit(), list = dayShiftsOf(date), byId = {};
    list.forEach(function (s) { byId[s.staffId] = s; });
    var people = rows().filter(function (p) { return byId[p.id]; });
    var hopeOnly = isDraft() ? rows().filter(function (p) {
      var hv = S.hopeIdx[p.id + '|' + date]; return !byId[p.id] && hv && typeof hv.start === 'number';
    }) : [];
    // 図の幅は勤務と、12時〜30時に収まる希望で決める（「23-39」のような書き間違いで図が伸びないように）
    var spans = list.slice();
    hopeOnly.forEach(function (p) { var hv = S.hopeIdx[p.id + '|' + date]; if (hv.start >= 720 && hv.end <= 1800 && hv.end > hv.start) spans.push(hv); });
    var ax = dayAxis(date, spans), i = S.dates.indexOf(date);

    var h = '<div class="modal-box wide dayview"><div class="dv-head">' +
      '<button type="button" data-act="dvDay" data-dir="-1"' + (i > 0 ? '' : ' disabled') + '>◀ 前の日</button>' +
      '<h2>' + esc(STORE_NAME[S.store]) + '　' + dayLabel(date) + (S.view === 'final' ? '（確定）' : S.view === 'draft2' ? '（作成中2）' : '') + '</h2>' +
      '<button type="button" data-act="dvDay" data-dir="1"' + (i < S.dates.length - 1 ? '' : ' disabled') + '>次の日 ▶</button></div>';
    h += '<p class="note">' + (edit
      ? '休憩（濃い灰色）は横に引っ張るか、◀ ▶ で15分ずつ動かせます。点線の枠が、その人が休憩を置ける範囲です。'
      : (S.view === 'final' ? '確定の内容です（見るだけ）。直すときは「作成中1」で開いてください。' : '見るだけです。')) + '</p>';

    h += '<div class="dv">';
    // 時刻の目盛り
    h += '<div class="dv-row dv-axis"><div class="dv-label"></div><div class="dv-track">';
    for (var t = ax.from; t <= ax.to; t += 60) {
      h += '<div class="dv-tick" style="left:' + ((t - ax.from) / (ax.to - ax.from) * 100).toFixed(3) + '%">' + (t / 60) + '</div>';
    }
    h += '</div></div>';
    // 人数の帯（営業時間の中だけ。休憩中の人は数えない）
    var cnt = R.dayCount(list, ax.open[0], ax.open[1], 15), segs = [];
    cnt.forEach(function (x) {
      var last = segs[segs.length - 1];
      if (last && last.n === x.n) last.end = x.t + 15; else segs.push({ start: x.t, end: x.t + 15, n: x.n });
    });
    h += '<div class="dv-row dv-count"><div class="dv-label"><div class="nm">人数</div><div class="sub">休憩中は数えない</div></div><div class="dv-track">' + dvBack(ax);
    segs.forEach(function (g) {
      var cls = g.n === 0 ? 'n0' : (g.n === 1 ? 'n1' : 'n2');
      h += '<div class="dv-seg ' + cls + '" style="' + dvPos(ax, g.start, g.end) + '" title="' + fmt(g.start) + '〜' + fmt(g.end) + '　' + g.n + '人">' +
        (g.end - g.start >= 60 ? g.n + '人' : (g.end - g.start >= 30 ? g.n : '')) + '</div>';
    });
    h += '</div></div>';
    // 1人1本
    if (!people.length && !hopeOnly.length) h += '<div class="dv-empty">この日はまだ誰も入っていません。</div>';
    people.forEach(function (p) {
      var s = byId[p.id], b = s.brk && s.brk.len > 0 ? s.brk : null, bs = R.breakSlots(s, S.store, st);
      var ty = R.classify(s, S.store, date, st);
      h += '<div class="dv-row"><div class="dv-label"><div class="nm">' + esc(p.name) + '</div>' +
        '<div class="sub">' + fmt(s.start) + '-' + fmt(s.end) + (ty ? '（' + esc(ty.label) + '）' : '') + '</div>' +
        '<div class="sub dv-brktext">' + (b ? '休 ' + fmt(b.start) + '-' + fmt(b.start + b.len) + (s.brkManual ? '（手で動かした）' : '') : (bs.len ? '休憩が入っていません' : '休憩なし（6時間以内）')) + '</div>';
      if (edit && bs.len && bs.slots.length) {
        h += '<div class="btns"><button type="button" data-act="dvMove" data-s="' + esc(p.id) + '" data-dir="-1" aria-label="' + esc(p.name) + 'の休憩を15分早く">◀ 15分</button>' +
          '<button type="button" data-act="dvMove" data-s="' + esc(p.id) + '" data-dir="1" aria-label="' + esc(p.name) + 'の休憩を15分遅く">15分 ▶</button>' +
          '<button type="button" data-act="dvAuto" data-s="' + esc(p.id) + '"' + (s.brkManual ? '' : ' disabled') + '>自動</button></div>';
      }
      h += '</div><div class="dv-track" data-from="' + ax.from + '" data-to="' + ax.to + '">' + dvBack(ax);
      h += '<div class="dv-work" style="' + dvPos(ax, s.start, s.end) + '"></div>';
      if (bs.len && bs.slots.length) {
        h += '<div class="dv-slot" style="' + dvPos(ax, bs.slots[0], bs.slots[bs.slots.length - 1] + bs.len) + '" title="休憩を置ける範囲 ' +
          fmt(bs.slots[0]) + '〜' + fmt(bs.slots[bs.slots.length - 1] + bs.len) + '"></div>';
      }
      if (b) {
        h += '<div class="dv-brk' + (edit && bs.slots.length ? ' can' : '') + (s.brkManual ? ' manual' : '') + '" data-s="' + esc(p.id) + '" style="' + dvPos(ax, b.start, b.start + b.len) + '" title="休憩 ' +
          fmt(b.start) + '〜' + fmt(b.start + b.len) + '">休</div>';
      }
      h += '</div></div>';
    });
    hopeOnly.forEach(function (p) {
      var hv = S.hopeIdx[p.id + '|' + date];
      h += '<div class="dv-row dv-hoperow"><div class="dv-label"><div class="nm">' + esc(p.name) + '</div><div class="sub">希望 ' + fmt(hv.start) + '-' + fmt(hv.end) + '（まだ入っていない）</div>' +
        (edit ? '<div class="btns"><button type="button" data-act="dvHope" data-s="' + esc(p.id) + '">希望どおりに入れる</button></div>' : '') +
        '</div><div class="dv-track">' + dvBack(ax) + '<div class="dv-hope" style="' + dvPos(ax, hv.start, hv.end) + '"></div></div></div>';
    });
    h += '</div>';
    h += '<div class="dv-legend"><span><i class="lg-n0"></i>誰もいない</span><span><i class="lg-n1"></i>1人</span><span><i class="lg-n2"></i>2人以上</span>' +
      '<span><i class="lg-work"></i>勤務</span><span><i class="lg-brk"></i>休憩</span><span><i class="lg-slot"></i>休憩を置ける範囲</span>' +
      (st.breakWindow ? '<span><i class="lg-want"></i>休憩を取りたい時間（' + fmt(st.breakWindow[0]) + '〜' + fmt(st.breakWindow[1]) + '）</span>' : '') +
      '<span><i class="lg-closed"></i>営業時間の外</span>' + (hopeOnly.length ? '<span><i class="lg-hope"></i>希望（まだ入っていない）</span>' : '') + '</div>';
    // この日のチェック結果
    if (isDraft()) {
      var iss = S.check.issues.filter(function (x) { return x.dates.indexOf(date) >= 0 && !(x.level === 'reason' && x.overridden); });
      if (iss.length) {
        h += '<div class="dv-issues"><h3>この日のチェック結果</h3>';
        iss.sort(function (a, b) { return RANK[b.level] - RANK[a.level]; }).forEach(function (x) {
          h += '<div class="issue ' + x.level + '">' + esc(x.message) + '</div>';
        });
        h += '</div>';
      }
    }
    h += '<div class="modal-actions"><button type="button" data-act="mclose">閉じる</button></div></div>';
    var m = $('modal'), keep = m.hidden ? 0 : m.scrollTop;
    openModal(h);
    m.scrollTop = keep;
  }
  function dvMove(staffId, dir) {
    var date = S.dayView, s = getShift(staffId, date); if (!s || !canEdit()) return;
    var bs = R.breakSlots(s, S.store, S.settings); if (!bs.len || !bs.slots.length) return;
    var cur = s.brk ? s.brk.start : bs.slots[0], next = null;
    bs.slots.forEach(function (t) {
      if (dir < 0 && t < cur && (next === null || t > next)) next = t;
      if (dir > 0 && t > cur && (next === null || t < next)) next = t;
    });
    if (next !== null) setBreak(staffId, date, next);
  }
  function dvDragStart(e) {
    var el = e.target.closest ? e.target.closest('.dv-brk.can') : null;
    if (!el || !S.dayView || !canEdit()) return;
    var s = getShift(el.dataset.s, S.dayView); if (!s || !s.brk) return;
    var track = el.parentNode, bs = R.breakSlots(s, S.store, S.settings); if (!bs.slots.length) return;
    dayDrag = { el: el, staffId: s.staffId, x0: e.clientX, orig: s.brk.start, cur: s.brk.start, slots: bs.slots, len: bs.len,
      from: +track.dataset.from, span: +track.dataset.to - +track.dataset.from, width: track.getBoundingClientRect().width };
    try { el.setPointerCapture(e.pointerId); } catch (err) { /* 古いブラウザ */ }
    el.classList.add('drag');
    e.preventDefault();
  }
  function dvDragMove(e) {
    var d = dayDrag; if (!d || !d.width) return;
    var want = d.orig + (e.clientX - d.x0) / d.width * d.span, best = d.slots[0];
    d.slots.forEach(function (t) { if (Math.abs(t - want) < Math.abs(best - want)) best = t; });
    if (best === d.cur) return;
    d.cur = best;
    d.el.style.left = ((best - d.from) / d.span * 100).toFixed(3) + '%';
    var tx = d.el.closest('.dv-row').querySelector('.dv-brktext');
    if (tx) tx.textContent = '休 ' + fmt(best) + '-' + fmt(best + d.len) + '（離すと決まります）';
  }
  function dvDragEnd(cancel) {
    var d = dayDrag; if (!d) return;
    dayDrag = null;
    if (!cancel && d.cur !== d.orig) setBreak(d.staffId, S.dayView, d.cur);   // 図・表・チェックはここで全部描き直す
    else renderDayView();
  }

  function openRulesDialog() {
    var st = S.settings || R.DEFAULT_SETTINGS, list = R.ruleList(st);
    var h = '<div class="modal-box wide rules"><h2>シフトのルール</h2>' +
      '<p class="note">数字はスプレッドシートの設定タブから読んでいます。1週間は日曜〜土曜で数えます。</p>';
    GROUPS.forEach(function (g) {
      var items = list.filter(function (x) { return x.level === g.level; });
      if (!items.length) return;
      h += '<div class="group-' + g.level + '"><h3>' + esc(g.title) + '</h3>';
      items.forEach(function (x) { h += '<div class="issue ' + x.level + '">' + esc(x.text) + '</div>'; });
      h += '</div>';
    });
    var bt = st.types.filter(function (ty) { return ty.breakMin; }).map(function (ty) { return ty.label; });
    h += '<h3>休憩の決まり</h3><ul class="rule-ul">' +
      '<li>長さ：働く時間が6時間を超えたら45分、8時間を超えたら60分（6時間ちょうどはいりません）' + (bt.length ? '。' + esc(bt.join('・')) + 'は60分' : '') + '</li>' +
      '<li>置けない時間：出勤してすぐと、退勤の前の' + st.breakEdgeMin + '分</li>' +
      (st.breakWindow ? '<li>取りたい時間：' + fmt(st.breakWindow[0]) + '〜' + fmt(st.breakWindow[1]) + '（2人いる時間）</li>' : '') +
      '<li>自動で置くときは、この時間の中で、ほかに人がいて、ほかの人の休憩と重ならない所を選びます。動かすのは' + (st.breakStepMin || 15) + '分刻みです</li>' +
      '<li>シフトに入れた休憩は、その日の休憩として給与の計算に使います</li></ul>';
    h += '<h3>型（' + esc(STORE_NAME[S.store]) + '）</h3><ul class="rule-ul">';
    st.types.forEach(function (ty) {
      var we = ty.weekendStores && ty.weekendStores.indexOf(S.store) >= 0;
      h += '<li>' + esc(ty.label) + '：' + fmt(ty.start) + '〜' + fmt(ty.end) +
        (we ? '（土日は ' + fmt(ty.weekendStart) + '〜' + fmt(ty.weekendEnd) + '）' : '') +
        (ty.breakMin ? '・休憩' + ty.breakMin + '分' : '') + (ty.maxPerWeek ? '・1週間に' + ty.maxPerWeek + '回まで（アルバイトだけ）' : '') + '</li>';
    });
    h += '</ul>';
    var o = st.open && st.open[S.store];
    if (o) h += '<h3>営業時間（' + esc(STORE_NAME[S.store]) + '）</h3><ul class="rule-ul"><li>平日 ' + fmt(o.weekday[0]) + '〜' + fmt(o.weekday[1]) +
      '・土日 ' + fmt(o.weekend[0]) + '〜' + fmt(o.weekend[1]) + '（人がいない時間の印に使います）</li></ul>';
    h += '<div class="modal-actions"><button type="button" data-act="mclose">閉じる</button></div></div>';
    openModal(h);
  }


  /* ---- 8c 打刻・実績（店の端末で押した打刻を見て、理由つきで直す） ---- */
  var PF = { data: null, only: true, edit: null, conflict: null, busy: false, ask: null };
  var PF_MODE = [['punch', '打刻どおり'], ['plan', '予定どおり'], ['manual', '時刻を入れる'], ['absent', '休み']];
  var PF_COL = { K: '名前', Q: '出勤予定の始め', T: '出勤予定の終わり', V: '実績の始め', Y: '実績の終わり' };

  // 直せるのは「打刻を直す人のリンク」で開いた端末だけ（決めるのはサーバー。ここはボタンを出すかどうか）
  function pfCan() { return !!(PF.data && PF.data.fixer && PF.data.fixer.can); }
  function pfParams(o) { return Object.assign({ store: S.store }, S.fixKey ? { f: S.fixKey } : {}, o); }

  function openPunchDialog() {
    closeEditor(false);
    PF.data = null; PF.edit = null; PF.conflict = null; PF.ask = null;
    S.punchOpen = true;
    openModal('<div class="modal-box wide punch"><h2>打刻・実績</h2><p class="note">読み込んでいます…</p></div>');
    loadPunch();
  }
  function loadPunch() {
    var store = S.store, period = S.period;
    return S.api.punchList(pfParams({ store: store, period: period })).then(function (d) {
      if (!S.punchOpen || store !== S.store || period !== S.period) return;
      PF.data = d; renderPunch();
    }, function (e) {
      if (!S.punchOpen) return;
      openModal('<div class="modal-box wide punch"><h2>打刻・実績</h2><p class="err">' + esc(e.message) + '</p>' +
        '<div class="modal-actions"><button type="button" data-act="mclose">閉じる</button></div></div>');
    });
  }

  function pfPunchText(p) {
    var a = p.in ? '出 ' + fmt(p.in.min) : '出 —';
    var b = p.out ? '退 ' + fmt(p.out.min) : (p.closeout ? '退 ' + fmt(p.closeout.min) + '（自動）' : '退 —');
    if (p.attend && !p.in && !p.out) a = p.attend.kind === 'present' ? '打刻なし（来た）' : '打刻なし（休み）';
    var br = (p.breaks || []).map(function (x) { return '休 ' + fmt(x.start) + '〜' + (x.end === null ? '—' : fmt(x.end)); }).join('、');
    return p.attend && !p.in && !p.out ? a : a + (br ? ' ／ ' + br : '') + ' ／ ' + b;
  }
  function pfActText(p) {
    var a = p.act;
    if (a.state === 'absent') return '休み';
    if (a.state === 'pending') return '入らない';
    if (a.state === 'none') return '—';
    return (a.start === null ? '—' : fmt(a.start)) + '〜' + (a.end === null ? '—' : fmt(a.end));
  }
  // 今日のまだ何も押していない人は、これから来る人（押し忘れの印にしない）
  function pfYet(day, p) { return day === PF.data.today && p.act.state === 'pending' && !p.in && !p.out && !p.fix; }
  function pfNeedsLook(p) { return p.act.flags.length || p.memos.length || p.fix || p.act.state !== 'work'; }
  function pfCloseChip(d) {
    var c = d.close;
    if (!c && d.day === PF.data.today) return '<span class="chip">今日・まだ締めていません</span>';
    if (!c) return '<span class="chip pf-ng">まだ締めていません</span>';
    if (!c.ok) return '<span class="chip pf-ng">日報に入れられませんでした</span>';
    if (c.afterClose) return '<span class="chip pf-warn">締めたあとに押した記録あり</span>';
    return '<span class="chip pf-ok">締め ' + esc(fmtJst(c.at)) + '（' + esc(c.route) + '）</span>';
  }

  function renderPunch() {
    var d = PF.data, keep = $('modal').scrollTop;
    var h = '<div class="modal-box wide punch"><h2>打刻・実績（' + esc(STORE_NAME[S.store]) + ' ' + esc(periodLabel(S.period)) + '）</h2>' +
      '<p class="note">お店の端末で押した打刻です。' + (pfCan() ? '本当の時刻と違う所を「直す」から直します。直した人の名前と理由が残り、締めたあとの日は日報も一緒に直ります。' : '') + '休憩は押した時刻の記録で、給与から引くのはシフトの予定の休憩です。</p>' +
      '<div class="pf-top"><span class="pf-who">' + (pfCan() ? '直す人：<b>' + esc(d.fixer.name) + '</b> さん' : '見るだけの画面です。' + (d.fixer && d.fixer.name ? '直せるのは ' + esc(d.fixer.name) + ' さんだけです' : '直す人はまだ決まっていません')) + '</span>' +
      '<label class="pf-only"><input type="checkbox" id="pfOnly"' + (PF.only ? ' checked' : '') + '> 印・メモ・直しのある人だけ</label>' +
      '<button type="button" data-act="pfReload">読み込み直す</button></div>';
    var days = d.days.slice().reverse().filter(function (x) { return x.people.length || x.close; });
    if (!days.length) h += '<p class="note">この期間の今日までに、確定シフトも打刻もありません。</p>';
    days.forEach(function (day) {
      var ppl = PF.only ? day.people.filter(function (p) { return pfYet(day.day, p) ? p.memos.length : pfNeedsLook(p); }) : day.people;
      h += '<div class="pf-day"><div class="pf-dayh"><b>' + esc(dayLabel(day.day)) + '</b> ' + pfCloseChip(day) +
        (day.confirmed ? '' : ' <span class="chip pf-warn">シフト未確定</span>') + '<span class="spacer"></span>' +
        (pfCan() && (!day.close || !day.close.ok || day.close.afterClose) ? '<button type="button" data-act="pfClose" data-day="' + day.day + '">この日を締める</button>' : '') +
        (pfCan() && day.close ? '<button type="button" data-act="pfNippo" data-day="' + day.day + '">日報に入れ直す</button>' : '') + '</div>';
      if (PF.ask === day.day && pfCan()) h += '<div class="pf-msg pf-ask">' + (day.day === d.today ? '<b>今日はまだ営業中かもしれません。</b>' : '') + 'この日を締めて、日報に入れます。退勤を押していない人は、予定の終わりの時刻で退勤になります。' +
        '<div><button type="button" class="primary" data-act="pfCloseYes" data-day="' + day.day + '">締める</button> <button type="button" data-act="pfCloseNo">やめる</button></div></div>';
      if (day.close && !day.close.ok) h += '<div class="pf-msg bad">' + esc(day.close.text) + '</div>';
      if (!ppl.length) { h += '<div class="pf-msg">' + (day.people.length ? '印のある人はいません（' + day.people.length + '人）' : '予定も打刻もありません') + '</div></div>'; return; }
      h += '<table class="pf-table"><thead><tr><th>名前</th><th>予定</th><th>打刻</th><th>日報に入る時刻</th><th>印・メモ・直し</th><th></th></tr></thead><tbody>';
      ppl.forEach(function (p) {
        var yet = pfYet(day.day, p), notes = (yet ? [] : p.act.flags).map(function (f) { return '<div class="pf-flag">' + esc(f) + '</div>'; }).join('') +
          p.memos.map(function (m) { return '<div class="pf-memo">メモ（' + esc(fmtJst(m.at)) + '）：' + esc(m.text) + '</div>'; }).join('') +
          (p.fix ? '<div class="pf-fix">直し：' + esc((PF_MODE.filter(function (x) { return x[0] === p.fix.mode; })[0] || ['', ''])[1]) +
            (p.fix.mode === 'manual' ? ' ' + fmt(p.fix.start) + '〜' + fmt(p.fix.end) : '') + '（' + esc(p.fix.by) + (p.fix.by === p.name ? '・本人の分' : '') + '・' + esc(fmtJst(p.fix.at)) + '：' + esc(p.fix.reason) + '）</div>' : '');
        var plan = p.plan ? fmt(p.plan.start) + '〜' + fmt(p.plan.end) : '予定なし';
        h += '<tr' + (p.act.state === 'pending' && !yet ? ' class="pf-pend"' : '') + '><td class="pf-name">' + esc(p.name) + '</td><td data-l="予定">' + esc(plan) + '</td><td data-l="打刻">' + (yet ? 'まだ' : esc(pfPunchText(p))) + '</td>' +
          '<td data-l="日報に入る時刻"><b>' + (yet ? '—' : esc(pfActText(p))) + '</b></td><td>' + notes + '</td>' +
          '<td>' + (pfCan() ? '<button type="button" data-act="pfEdit" data-day="' + day.day + '" data-s="' + esc(p.staffId) + '">直す</button>' : '') + '</td></tr>';
        if (PF.edit && PF.edit.day === day.day && PF.edit.staffId === p.staffId) h += '<tr class="pf-edit"><td colspan="6">' + pfEditForm(p) + '</td></tr>';
      });
      h += '</tbody></table></div>';
    });
    h += '<div class="modal-actions"><button type="button" data-act="mclose">閉じる</button></div></div>';
    openModal(h);
    $('modal').scrollTop = keep;
  }

  function pfEditForm(p) {
    var e = PF.edit, h = '<div class="pf-form"><div class="pf-modes">';
    PF_MODE.forEach(function (m) {
      var dis = m[0] === 'plan' && !p.plan;
      var sub = m[0] === 'plan' && p.plan ? '（' + fmt(p.plan.start) + '〜' + fmt(p.plan.end) + '）' : m[0] === 'punch' && (p.in || p.out) ? '（' + (p.in ? fmt(p.in.min) : '予定') + '〜' + (p.out ? fmt(p.out.min) : '予定') + '）' : '';
      if (m[0] === 'punch' && !p.in && !p.out) dis = true;
      h += '<label><input type="radio" name="pfMode" value="' + m[0] + '"' + (e.mode === m[0] ? ' checked' : '') + (dis ? ' disabled' : '') + '> ' + m[1] + sub + '</label>';
    });
    h += '</div><div class="pf-row pf-times" id="pfTimes"' + (e.mode === 'manual' ? '' : ' hidden') + '><label>始め <input id="pfStart" type="text" placeholder="20:30" value="' + esc(e.start || '') + '"></label>' +
      '<label>終わり <input id="pfEnd" type="text" placeholder="29:40" value="' + esc(e.end || '') + '"></label><span class="note">夜中の0時から先は 24:00、朝5時は 29:00 と書きます</span></div>' +
      '<div class="pf-row"><label class="pf-why">理由（必ず） <input id="pfReason" type="text" maxlength="200" value="' + esc(e.reason || '') + '" placeholder="例：お客さんが残っていて 29:40 まで締め作業"></label></div>';
    if (PF.conflict) {
      h += '<div class="pf-msg bad">日報に手で書いてある値と違うため、次の所は変えていません。<ul>' +
        PF.conflict.map(function (c) { return '<li>' + esc(c.col) + '：日報は ' + esc(c.cur) + '、打刻からは ' + esc(c.want) + '</li>'; }).join('') +
        '</ul>直しは保存してあります。<button type="button" data-act="pfForce" class="primary">日報の手書きの値も上書きする</button> <button type="button" data-act="pfCancel">日報はこのままにする</button></div></div>';
      return h;
    }
    h += '<div class="pf-row"><button type="button" class="primary" data-act="pfSave">保存する</button> <button type="button" data-act="pfCancel">やめる</button></div></div>';
    return h;
  }

  function pfFind(day, staffId) {
    var d = PF.data.days.filter(function (x) { return x.day === day; })[0];
    return d ? d.people.filter(function (p) { return p.staffId === staffId; })[0] : null;
  }

  function pfSave() {
    if (PF.busy) return;
    var e = PF.edit; if (!e) return;
    var sel = document.querySelector('input[name="pfMode"]:checked');
    var reason = ($('pfReason') || {}).value || '';
    e.start = ($('pfStart') || {}).value || ''; e.end = ($('pfEnd') || {}).value || '';
    e.reason = reason; e.mode = sel ? sel.value : '';
    if (!e.mode) { toast('直し方を選んでください。', 'bad'); return; }
    if (!reason.trim()) { toast('理由を書いてください。', 'bad'); return; }
    var params = pfParams({ day: e.day, staffId: e.staffId, mode: e.mode, reason: reason });
    if (e.mode === 'manual') {
      var r = e.start.trim() && e.end.trim() ? R.parseRange(e.start.trim() + '-' + e.end.trim()) : null;
      if (!r) { toast('始めと終わりを「20:30」「29:40」の形で書いてください。', 'bad'); return; }
      params.start = r.start; params.end = r.end;
    }
    PF.busy = true;
    S.api.punchFix(params).then(function (res) {
      if (res.nippo && res.nippo.ok && res.nippo.conflicts.length) {
        PF.conflict = res.nippo.conflicts; toast('直しました。日報に手書きの値と違う所があります。', 'bad', 6000);
      } else {
        PF.edit = null; PF.conflict = null;
        toast(res.nippo ? (res.nippo.ok ? '直して、日報も直しました。' : '直しました。日報には入れられませんでした：' + res.nippo.error) : '直しました（まだ締めていない日なので、締めるときに日報に入ります）。', res.nippo && !res.nippo.ok ? 'bad' : 'ok', 6000);
      }
      return loadPunch();
    }, function (err) { toast(err.message, 'bad', 7000); })
      .then(function () { PF.busy = false; });
  }

  function pfNippo(day, staffId, force) {
    if (PF.busy) return;
    PF.busy = true;
    var params = pfParams({ day: day, force: !!force });
    if (staffId) params.staffId = staffId;
    S.api.punchNippo(params).then(function (res) {
      var n = res.nippo;
      if (!n.ok) toast('日報に入れられませんでした：' + n.error, 'bad', 8000);
      else if (n.badName && n.badName.length) toast('日報の名前の選択肢に無いので入れていません：' + n.badName.join('、') + '。選択肢に足してから、もう一度「日報に入れ直す」を押してください。', 'bad', 10000);
      else if (n.conflicts.length && !force) toast('入れ直しました。手書きの値と違う所が ' + n.conflicts.length + '件あります（「直す」から上書きできます）。', 'bad', 8000);
      else toast('日報に入れ直しました。', 'ok');
      if (force) { PF.edit = null; PF.conflict = null; }
      return loadPunch();
    }, function (err) { toast(err.message, 'bad', 7000); })
      .then(function () { PF.busy = false; });
  }

  function pfCloseDay(day) {
    if (PF.busy) return;
    PF.ask = null;
    PF.busy = true;
    S.api.punchClose(pfParams({ day: day })).then(function (res) {
      var n = res.nippo;
      var bad = n.ok && n.badName && n.badName.length ? '・日報の名前の選択肢に無い ' + n.badName.join('、') + '（選択肢に足してから「日報に入れ直す」）' : '';
      toast(n.ok ? '締めて、日報に入れました（' + n.people + '人' + (n.conflicts.length ? '・手書きと違う所 ' + n.conflicts.length + '件' : '') + bad + '）。' : '締めました。日報には入れられませんでした：' + n.error, n.ok && !bad ? 'ok' : 'bad', 10000);
      return loadPunch();
    }, function (err) {
      if (err.code === 'blocked') toast(err.message + '。その人の「直す」で「予定どおり」か「休み」を選んでから締めてください。', 'bad', 10000);
      else toast(err.message, 'bad', 7000);
    }).then(function () { PF.busy = false; });
  }

  function pfAct(a, b) {
    if (a === 'pfReload') loadPunch();
    else if (a === 'pfEdit') {
      var p = pfFind(b.dataset.day, b.dataset.s);
      PF.conflict = null;
      // 「時刻を入れる」には、いま日報に入る時刻を先に入れておく（上限で切った人の終わりは、押した時刻）
      var a = p && p.act.state === 'work' ? p.act : null, pl = p && p.plan;
      var s0 = a && a.start !== null ? a.start : pl ? pl.start : null, e0 = a && a.end !== null ? a.end : pl ? pl.end : null;
      if (p && !p.fix && p.out && (e0 === null || p.out.min > e0)) e0 = p.out.min;
      PF.edit = { day: b.dataset.day, staffId: b.dataset.s, mode: p && p.fix ? p.fix.mode : (a || !pl ? 'manual' : 'plan'), reason: '', start: s0 === null ? '' : fmt(s0), end: e0 === null ? '' : fmt(e0) };
      renderPunch();
    }
    else if (a === 'pfCancel') { PF.edit = null; PF.conflict = null; renderPunch(); }
    else if (a === 'pfSave') pfSave();
    else if (a === 'pfForce') { if (PF.edit) pfNippo(PF.edit.day, PF.edit.staffId, true); }
    else if (a === 'pfNippo') pfNippo(b.dataset.day, null, false);
    else if (a === 'pfClose') { PF.ask = b.dataset.day; renderPunch(); }
    else if (a === 'pfCloseNo') { PF.ask = null; renderPunch(); }
    else if (a === 'pfCloseYes') pfCloseDay(b.dataset.day);
  }

  function navigate(fn) {
    closeEditor(false);
    flushSave().then(function (ok) {
      if (!ok && !S.conflict && !window.confirm('直した内容がまだ保存できていません。このまま移ると、その内容は消えます。移りますか？')) return;
      fn(); S.sel = null; S.hl = ''; load();
    });
  }

  function bindEvents() {
    $('storeSeg').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-store]'); if (!b || b.dataset.store === S.store) return;
      navigate(function () { S.store = b.dataset.store; });
    });
    $('viewSeg').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-view]'); if (!b || b.dataset.view === S.view) return;
      setView(b.dataset.view);
    });
    $('prevPeriod').addEventListener('click', function () { navigate(function () { S.period = shiftPeriod(S.period, -1); }); });
    $('nextPeriod').addEventListener('click', function () { navigate(function () { S.period = shiftPeriod(S.period, 1); }); });
    $('btnConfirm').addEventListener('click', doConfirm);
    $('btnCopy').addEventListener('click', doCopy);
    $('btnImage').addEventListener('click', openStaffImage);
    $('btnHope').addEventListener('click', openHopeDialog);
    $('btnStaff').addEventListener('click', openStaffDialog);
    $('btnRules').addEventListener('click', function () { closeEditor(false); openRulesDialog(); });
    $('btnPunch').addEventListener('click', openPunchDialog);
    $('saveStatus').addEventListener('click', function () { if (S.saveState === 'error') flushSave(); });
    $('banner').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-act]'); if (!b) return;
      if (b.dataset.act === 'reload') load();
      else if (b.dataset.act === 'copy1') copyDraft1();
      else if (b.dataset.act === 'swap12') swapDrafts();
    });
    $('panelToggle').addEventListener('click', function () { S.panelOpen = !S.panelOpen; renderPanel(); });

    var wrap = $('gridWrap');
    wrap.addEventListener('click', function (e) {
      var th = e.target.closest('th.dayh');
      if (th && th.dataset.date && !S.loading && !S.loadError) { openDayView(th.dataset.date); return; }
      var td = e.target.closest('td.cell'); if (!td) return;
      selectCell(td);
      if (isDraft()) openEditor(td.dataset.s, td.dataset.d);
    });
    wrap.addEventListener('focusin', function (e) {
      var td = e.target.closest && e.target.closest('td.cell');
      if (td && !(S.sel && S.sel.staffId === td.dataset.s && S.sel.date === td.dataset.d && td.classList.contains('sel'))) selectCell(td);
    });
    wrap.addEventListener('keydown', gridKey);

    var ep = $('editor');
    ep.addEventListener('click', editorClick);
    ep.addEventListener('change', editorChange);
    ep.addEventListener('keydown', editorKey);
    document.addEventListener('mousedown', function (e) {
      if (!S.ed) return;
      if (ep.contains(e.target) || (e.target.closest && e.target.closest('td.cell'))) return;
      closeEditor(false);
    });
    window.addEventListener('resize', positionEditor);
    wrap.addEventListener('scroll', function () { if (S.ed) positionEditor(); });

    var pb = $('panelBody');
    pb.addEventListener('click', function (e) {
      if (e.target.closest('input')) return;
      var it = e.target.closest('.issue'); if (!it) return;
      var key = it.getAttribute('data-key');
      S.hl = S.hl === key ? '' : key;
      applyHighlight(true);
    });
    pb.addEventListener('input', function (e) {
      var el = e.target; if (!el.classList.contains('reason-in')) return;
      var key = el.getAttribute('data-key');
      if (el.value.trim()) S.overrides[key] = el.value; else delete S.overrides[key];
      recheck(); renderTop(); renderGrid(); updatePanelLight(); scheduleSave();
    });
    pb.addEventListener('focusin', function (e) {
      if (e.target.classList.contains('reason-in')) {
        S.hl = e.target.getAttribute('data-key'); applyHighlight(true);
      }
    });

    var md = $('modal');
    md.addEventListener('click', function (e) {
      var b = e.target.closest('button[data-act]'); if (!b) return;
      var a = b.dataset.act;
      if (a === 'mclose') closeModal();
      else if (a.indexOf('pf') === 0) pfAct(a, b);
      else if (a === 'imgShare') shareStaffImage();
      else if (a === 'imgSave') saveStaffImage();
      else if (a === 'hpHope') runImport('hope');
      else if (a === 'hpDraft') runImport('draft');
      else if (a === 'dvDay') { var di = S.dates.indexOf(S.dayView) + (+b.dataset.dir); if (di >= 0 && di < S.dates.length) { S.dayView = S.dates[di]; renderDayView(); $('modal').scrollTop = 0; } }
      else if (a === 'dvMove') dvMove(b.dataset.s, +b.dataset.dir);
      else if (a === 'dvAuto') { if (canEdit()) resetBreak(b.dataset.s, S.dayView); }
      else if (a === 'dvHope') {
        var hv = S.hopeIdx[b.dataset.s + '|' + S.dayView];
        if (canEdit() && hv && typeof hv.start === 'number') setTimes(b.dataset.s, S.dayView, hv.start, hv.end);
      }
      else if (a === 'stAdd') {
        var p = { id: '', name: '', sheetName: '', store: S.store, kind: 'part', allowOvertime: false, order: 99, active: true };
        var tb = $('staffBody'); tb.insertAdjacentHTML('beforeend', staffRowHtml(p, tb.children.length));
        var last = tb.lastElementChild.querySelector('input'); if (last) last.focus();
      } else if (a === 'stSave') saveStaff();
    });

    md.addEventListener('change', function (e) {
      if (e.target && e.target.id === 'pfOnly') { PF.only = e.target.checked; renderPunch(); }
    });
    md.addEventListener('input', function (e) {
      if (e.target && PF.edit && e.target.id === 'pfReason') PF.edit.reason = e.target.value;
      if (e.target && PF.edit && e.target.id === 'pfStart') PF.edit.start = e.target.value;
      if (e.target && PF.edit && e.target.id === 'pfEnd') PF.edit.end = e.target.value;
      if (e.target && PF.edit && e.target.name === 'pfMode') { PF.edit.mode = e.target.value; $('pfTimes').hidden = PF.edit.mode !== 'manual'; }
    });
    md.addEventListener('pointerdown', dvDragStart);
    md.addEventListener('pointermove', dvDragMove);
    md.addEventListener('pointerup', function () { dvDragEnd(false); });
    md.addEventListener('pointercancel', function () { dvDragEnd(true); });

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (!$('modal').hidden) closeModal(); else if (S.ed) closeEditor(true);
    });
    window.addEventListener('beforeunload', function (e) {
      if (S.dirty || S.saveChain) { e.preventDefault(); e.returnValue = ''; }
    });
  }

  boot();
})();
