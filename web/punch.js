/*
 * OAK 打刻（店に置く端末の画面）
 *  ・リンク「punch.html#s=店&p=打刻の鍵」で開く。鍵はこの端末にだけ残す（ホーム画面に置けるよう、リンクの # はそのまま）
 *  ・時刻はサーバーの時計で記録する。この画面の時計は目安
 *  ・?demo=1 は見本（サーバーに送らない。この画面の中だけで動く）
 */
(function () {
  'use strict';
  var P = window.OakPunch, A = window.OakApi;
  var WD = ['日', '月', '火', '水', '木', '金', '土'];
  var STORE_NAME = { ikebukuro: '池袋', sannomiya: '三宮' };
  var STORAGE_KEY = 'oakPunch';

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmt(m) { return m === null || m === undefined ? '—' : P.fmtTime(m); }
  // 24時を過ぎた時刻は（朝の時刻）も添える
  function fmtB(m) { return m >= 1440 ? P.fmtTime(m) + '（朝' + P.fmtTime(m - 1440) + '）' : P.fmtTime(m); }
  function dayText(iso) {
    var p = iso.split('-'), d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    return (+p[1]) + '月' + (+p[2]) + '日（' + WD[d.getUTCDay()] + '）';
  }
  function planText(pl) {
    if (!pl) return '予定なし';
    var t = fmt(pl.start) + '〜' + fmt(pl.end);
    if (pl.brk && pl.brk.len) t += '・休憩 ' + fmt(pl.brk.start) + '〜' + fmt(pl.brk.start + pl.brk.len);
    return t;
  }
  function brkText(pl) { return pl && pl.brk && pl.brk.len ? '休憩は ' + fmt(pl.brk.start) + '〜' + fmt(pl.brk.start + pl.brk.len) + ' です。' : ''; }

  var toastTimer = null;
  function toast(text, kind, ms) {
    var el = $('toast');
    el.textContent = text; el.className = 'toast ' + (kind || ''); el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, ms || 4000);
  }

  var S = { api: null, store: '', data: null, busy: false, sheetOpen: false, closeDay: null, timer: null };

  /* ---------- 起動 ---------- */
  function showMessage(text) { var m = $('message'); m.textContent = text; m.hidden = false; $('app').hidden = true; }

  function boot() {
    var qs = new URLSearchParams(location.search);
    if (qs.get('demo') === '1') {
      S.api = new DemoApi(); S.store = 'ikebukuro';
    } else {
      var hs = new URLSearchParams(String(location.hash || '').replace(/^#/, ''));
      var store = hs.get('s'), key = hs.get('p'), saved = null;
      try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) { saved = null; }
      if (store && key) {
        try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ store: store, key: key })); } catch (e2) { /* 保存できなくても続ける */ }
      } else if (saved && saved.store && saved.key) {
        store = saved.store; key = saved.key;
      }
      var cfg = window.OAK_SHIFT_CONFIG || {};
      if (!store || !key || !STORE_NAME[store]) { showMessage('この端末で打刻するためのリンクがありません。管理者から届いた打刻用のリンクを開いてください。'); return; }
      if (!cfg.apiUrl) { showMessage('保存先がまだ設定されていません。設定が済むまでお待ちください。'); return; }
      S.api = new A.PunchApi(cfg.apiUrl, store, key); S.store = store;
    }
    $('app').hidden = false;
    bind();
    tick(); setInterval(tick, 10000);
    load();
    S.timer = setInterval(function () { if (!S.sheetOpen && !S.busy && !document.hidden) load(true); }, 60000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && !S.sheetOpen && !S.busy) load(true); });
  }

  function tick() {
    var j = P.jstParts(Date.now());
    $('clock').textContent = P.fmtTime(j.min);
  }

  function load(quiet) {
    if (!quiet) $('today').innerHTML = '<p class="hint">読み込んでいます…</p>';
    return S.api.pView().then(function (d) {
      S.data = d; render();
    }, function (e) {
      if (e.code === 'auth') showMessage(e.message);
      else if (!quiet) $('today').innerHTML = '<p class="err">' + esc(e.message) + '</p><button type="button" class="wide secondary" data-act="reload">もう一度読み込む</button>';
      else toast(e.message, 'bad');
    });
  }

  /* ---------- 描画 ---------- */
  function render() {
    var d = S.data;
    $('storeName').textContent = 'OAK ' + d.label;
    $('dayLabel').textContent = dayText(d.day) + 'の営業';
    renderBanners();
    var h = '';
    if (!d.today.people.length) h = '<p class="hint">今日の確定シフトはありません。働く人は「予定にない人が出勤する」から押してください。</p>';
    d.today.people.forEach(function (p) { h += card(p); });
    $('today').innerHTML = h;
    var tm = d.tomorrow, th = '';
    if (!tm.people.length) th = '<p class="hint">' + (tm.confirmed ? '明日の予定はありません。' : '明日のシフトはまだ確定していません。') + '</p>';
    else th = '<ul class="tlist">' + tm.people.map(function (p) { return '<li><b>' + esc(p.name) + '</b> ' + esc(planText(p.plan)) + '</li>'; }).join('') + '</ul>';
    $('tomorrow').innerHTML = '<p class="hint">' + esc(dayText(tm.day)) + '</p>' + th;
    $('btnOther').hidden = !d.others.length;
  }

  function renderBanners() {
    var d = S.data, h = '';
    if (!d.today.confirmed) h += '<div class="banner warn">今日のシフトはまだ確定していません。予定どおりの時刻にはならず、押した時刻で入ります。</div>';
    if (d.prev) {
      var c = d.prev.close;
      var why = !c ? 'まだ締めていません' : (!c.ok ? '日報に入れられませんでした（' + esc(c.text.replace(/^.*?：/, '')) + '）' : '締めたあとに押した記録があります');
      h += '<div class="banner bad">前の日（' + esc(dayText(d.prev.day)) + '）：' + why + '。<button type="button" data-act="closePrev">前の日を締める</button></div>';
    }
    var tc = d.today.close;
    if (tc && tc.afterClose) h += '<div class="banner warn">締めたあとに押した記録があります。帰る前に、もう一度「締める」を押してください。</div>';
    else if (tc && !tc.ok) h += '<div class="banner bad">日報に入れられませんでした（' + esc(tc.text.replace(/^.*?：/, '')) + '）。打刻は残っています。管理者に伝えてください。</div>';
    else if (tc) h += '<div class="banner ok">今日は締めました。</div>';
    $('banners').innerHTML = h;
  }

  function card(p) {
    var btn = '', parts = [];
    var done = p.out || p.closeout || (p.attend === 'present' && !p.in);
    if (p.act.state === 'absent') parts.push('<span class="chip gray">休み</span>');
    else if (p.attend === 'present' && !p.in && !p.out && !p.closeout) parts.push('<span class="chip blue">来た（締めで予定の時刻）</span>');
    else {
      if (p.in) parts.push('<span class="chip green">出勤 ' + fmt(p.in.min) + '</span>');
      if (p.out) parts.push('<span class="chip blue">退勤 ' + fmt(p.out.min) + '</span>');
      else if (p.closeout) parts.push('<span class="chip blue">退勤 ' + fmt(p.closeout.min) + '（締めで予定の時刻）</span>');
      if (!parts.length) parts.push('<span class="chip">まだ</span>');
    }
    var st = parts.join(' ');
    if (p.act.state !== 'absent') {
      if (!p.in && !done) btn = '<button type="button" class="big in" data-act="in" data-id="' + esc(p.staffId) + '">出勤</button>';
      else if (!done) btn = '<button type="button" class="big out" data-act="out" data-id="' + esc(p.staffId) + '">退勤</button>';
      else btn = '<div class="done">おつかれさまでした</div>';
    }
    var cancel = '';
    var last = p.out && p.out.cancelable ? p.out : (p.in && p.in.cancelable && !p.out ? p.in : null);
    if (last) cancel = '<button type="button" class="link" data-act="cancel" data-id="' + esc(p.staffId) + '" data-rec="' + esc(last.id) + '">押し間違いを取り消す</button>';
    var flags = p.act.flags.filter(function (f) { return f.key !== 'noOut' && f.key !== 'noPunch'; });
    var fl = flags.length ? '<ul class="flags">' + flags.map(function (f) { return '<li>' + esc(f.text) + '</li>'; }).join('') + '</ul>' : '';
    var memo = p.memos.length ? '<div class="memo">メモ：' + p.memos.map(esc).join(' ／ ') + '</div>' : '';
    return '<div class="card' + (done ? ' is-done' : '') + '">' +
      '<div class="card-main"><div class="who">' + esc(p.name) + (p.fixed ? ' <span class="chip gray">あとで直しました</span>' : '') + '</div>' +
      '<div class="plan">' + esc(planText(p.plan)) + '</div><div class="status">' + st + '</div>' + fl + memo + '</div>' +
      '<div class="card-side">' + btn + cancel +
      '<button type="button" class="link" data-act="memo" data-id="' + esc(p.staffId) + '">メモを書く</button></div></div>';
  }

  /* ---------- 下から出る小窓 ---------- */
  function openSheet(html) { var s = $('sheet'); s.innerHTML = '<div class="sheet-box">' + html + '</div>'; s.hidden = false; S.sheetOpen = true; }
  function closeSheet() { var s = $('sheet'); s.hidden = true; s.innerHTML = ''; S.sheetOpen = false; S.closeDay = null; }

  function person(id, day) {
    var list = day && S.data.prev && day === S.data.prev.day ? S.data.prev.people : S.data.today.people;
    return list.filter(function (p) { return p.staffId === id; })[0] || null;
  }
  function otherName(id) { var o = S.data.others.filter(function (x) { return x.id === id; })[0]; return o ? o.name : ''; }

  function askPunch(id, kind) {
    var p = person(id), name = p ? p.name : otherName(id);
    var j = P.businessNow(Date.now());
    openSheet('<div class="ask-name">' + esc(name) + ' さん</div>' +
      '<div class="ask-kind ' + kind + '">' + (kind === 'in' ? '出勤' : '退勤') + '</div>' +
      '<div class="ask-time">いま ' + esc(fmtB(j.min)) + '</div>' +
      (p && p.plan ? '<div class="ask-plan">予定 ' + esc(planText(p.plan)) + '</div>' : '<div class="ask-plan">確定シフトに無い出勤です（押した時刻で入ります）</div>') +
      '<div class="sheet-actions"><button type="button" class="big ' + kind + '" data-act="doPunch" data-id="' + esc(id) + '" data-kind="' + kind + '">' + (kind === 'in' ? '出勤する' : '退勤する') + '</button>' +
      '<button type="button" class="secondary" data-act="sclose">やめる</button></div>');
  }

  function doPunch(id, kind) {
    if (S.busy) return;
    S.busy = true; setBusy(true);
    S.api.pPunch({ staffId: id, kind: kind }).then(function (r) {
      var p = r.person, min = r.recorded.min;
      var plan = p.plan, diff = plan ? (kind === 'in' ? min - plan.start : min - plan.end) : 0;
      var h = '<div class="ask-name">' + esc(p.name) + ' さん</div><div class="ask-kind ' + kind + '">' + (kind === 'in' ? '出勤' : '退勤') + ' ' + esc(fmtB(min)) + '</div>' +
        '<p class="big-note">記録しました。</p>';
      if (kind === 'in' && plan) h += '<p class="big-note">' + esc(brkText(plan)) + '</p>';
      if (plan && Math.abs(diff) >= P.DIFF_MIN) {
        h += '<p class="note warn">予定（' + esc(fmt(kind === 'in' ? plan.start : plan.end)) + '）と' + esc(P.fmtDiff(Math.abs(diff))) + 'ちがいます。給与は予定の時刻で数えます。理由があるときはメモに書いてください。直す人が確かめると、押した時刻にできます。</p>' +
          '<div class="sheet-actions"><button type="button" data-act="memo" data-id="' + esc(p.staffId) + '">メモを書く</button><button type="button" class="secondary" data-act="sclose">閉じる</button></div>';
        openSheet(h);
      } else {
        h += '<div class="sheet-actions"><button type="button" class="secondary" data-act="sclose">閉じる</button></div>';
        openSheet(h);
        setTimeout(function () { if (S.sheetOpen && $('sheet').innerHTML.indexOf('記録しました') >= 0) closeSheet(); }, 5000);
      }
      return load(true);
    }, function (e) { toast(e.message, 'bad', 7000); closeSheet(); load(true); })
      .then(function () { S.busy = false; setBusy(false); });
  }

  function askCancel(id, rec) {
    var p = person(id); if (!p) return;
    var ev = p.out && p.out.id === rec ? p.out : p.in;
    openSheet('<div class="ask-name">' + esc(p.name) + ' さん</div><p class="big-note">' + esc(fmt(ev.min)) + ' の' + (ev === p.out ? '退勤' : '出勤') + 'を取り消しますか？</p>' +
      '<div class="sheet-actions"><button type="button" class="danger" data-act="doCancel" data-rec="' + esc(rec) + '">取り消す</button><button type="button" class="secondary" data-act="sclose">やめる</button></div>');
  }
  function doCancel(rec) {
    if (S.busy) return;
    S.busy = true; setBusy(true);
    S.api.pCancel({ recordId: rec }).then(function () { toast('取り消しました。', 'ok'); closeSheet(); return load(true); },
      function (e) { toast(e.message, 'bad', 7000); })
      .then(function () { S.busy = false; setBusy(false); });
  }

  function askMemo(id, day) {
    day = day || S.data.day;
    var p = person(id, day), name = p ? p.name : otherName(id);
    openSheet('<div class="ask-name">' + esc(name) + ' さん・' + esc(dayText(day)) + '</div>' +
      '<p class="hint">予定とちがう時間に働いた理由や、押し忘れなどを書いてください。直す人が見て直します。</p>' +
      '<textarea id="memoText" maxlength="200" rows="3" placeholder="例：お客さんが残っていて 29:40 まで締め作業をしました"></textarea>' +
      '<div class="sheet-actions"><button type="button" data-act="doMemo" data-id="' + esc(id) + '" data-day="' + esc(day) + '">保存する</button><button type="button" class="secondary" data-act="sclose">やめる</button></div>');
    setTimeout(function () { var t = $('memoText'); if (t) t.focus(); }, 50);
  }
  function doMemo(id, day) {
    var text = ($('memoText') || {}).value || '';
    if (!text.trim()) { toast('書く内容が空です。', 'bad'); return; }
    if (S.busy) return;
    S.busy = true; setBusy(true);
    S.api.pMemo({ staffId: id, day: day, text: text }).then(function () { toast('メモを保存しました。', 'ok'); closeSheet(); return load(true); },
      function (e) { toast(e.message, 'bad', 7000); })
      .then(function () { S.busy = false; setBusy(false); });
  }

  function askOther() {
    var h = '<div class="ask-name">予定にない人の出勤</div><p class="hint">自分の名前を押してください。</p><div class="name-grid">';
    S.data.others.forEach(function (o) { h += '<button type="button" data-act="otherIn" data-id="' + esc(o.id) + '">' + esc(o.name) + '</button>'; });
    h += '</div><div class="sheet-actions"><button type="button" class="secondary" data-act="sclose">やめる</button></div>';
    openSheet(h);
  }

  /* ---------- 締め ---------- */
  function openClose(which) {
    var dd = which === 'prev' ? S.data.prev : S.data.today;
    if (!dd) return;
    S.closeDay = dd.day;
    var h = '<div class="ask-name">' + esc(dayText(dd.day)) + 'を締める</div>' +
      '<p class="hint">日報のこの日の「名前・出勤予定・シフト実績」に、下の時刻を入れます。給与は予定の時刻で数えます。</p>';
    if (!dd.people.length) h += '<p class="hint">この日は予定も打刻もありません。</p>';
    h += '<div class="close-list">';
    dd.people.forEach(function (p) {
      var none = p.plan && !p.in && !p.out && !p.closeout && !p.attend && !p.fixed && p.act.state === 'pending';
      var line;
      if (p.act.state === 'absent') line = '<span class="gray">休み</span>';
      else if (none) {
        line = '<div class="attend"><span class="warn">出勤も退勤も押していません。</span>' +
          '<label><input type="radio" name="att_' + esc(p.staffId) + '" value="present"> 来た（予定の時刻）</label>' +
          '<label><input type="radio" name="att_' + esc(p.staffId) + '" value="absent"> 休み</label></div>';
      } else if (p.act.state === 'pending') line = '<span class="warn">入れません：' + esc((p.act.flags[0] || {}).text || '') + '</span>';
      else {
        line = '日報に入る時刻 <b>' + esc(fmt(p.act.start)) + '〜' + esc(fmt(p.act.end)) + '</b>';
        if (p.plan && !p.out && !p.closeout) line += '<div class="hint">退勤を押していないので、予定の終わり（' + esc(fmt(p.plan.end)) + '）で退勤にします。</div>';
        if (!p.plan && (p.act.start === null || p.act.end === null)) line += '<div class="warn">押していない時刻は、直す人があとで直します。</div>';
      }
      var punches = '打刻 ' + (p.in ? '出 ' + fmt(p.in.min) : '出 —') + ' ／ ' + (p.out ? '退 ' + fmt(p.out.min) : (p.closeout ? '退 ' + fmt(p.closeout.min) + '（締め）' : '退 —'));
      var flags = p.act.flags.filter(function (f) { return f.key !== 'noOut' && f.key !== 'noPunch'; });
      h += '<div class="crow"><div class="cname">' + esc(p.name) + '</div><div class="cplan">予定 ' + esc(planText(p.plan)) + '</div>' +
        '<div class="cpunch">' + esc(punches) + '</div><div class="cline">' + line + '</div>' +
        (flags.length ? '<ul class="flags">' + flags.map(function (f) { return '<li>' + esc(f.text) + '</li>'; }).join('') + '</ul>' : '') + '</div>';
    });
    h += '</div><p class="hint">予定とちがう時間に働いた人は、締めたあとでも「メモを書く」から理由を残せます。</p>' +
      '<div class="sheet-actions"><button type="button" class="close-btn" data-act="doClose"' + (dd.people.length ? '' : ' disabled') + '>日報に入れる</button>' +
      '<button type="button" class="secondary" data-act="sclose">やめる</button></div>';
    openSheet(h);
  }

  function doClose() {
    var day = S.closeDay; if (!day || S.busy) return;
    var dd = S.data.prev && S.data.prev.day === day ? S.data.prev : S.data.today;
    var attend = {}, missing = [];
    dd.people.forEach(function (p) {
      var none = p.plan && !p.in && !p.out && !p.closeout && !p.attend && !p.fixed && p.act.state === 'pending';
      if (!none) return;
      var sel = document.querySelector('input[name="att_' + p.staffId + '"]:checked');
      if (sel) attend[p.staffId] = sel.value; else missing.push(p.name);
    });
    if (missing.length) { toast('来たか休みかを選んでください：' + missing.join('、'), 'bad', 7000); return; }
    S.busy = true; setBusy(true);
    S.api.pClose({ day: day, attend: attend }).then(function (r) {
      var n = r.nippo, h = '<div class="ask-name">' + esc(dayText(day)) + 'を締めました</div>';
      if (n.ok) {
        h += '<p class="big-note">日報に入れました（' + n.people + '人）。</p>';
        if (n.conflicts.length) {
          h += '<p class="note warn">日報に手で書いてあって、打刻と違う所は変えていません。直す人が確かめます。</p><ul class="flags">' +
            n.conflicts.map(function (c) { return '<li>' + esc(c.name) + 'さんの' + esc(c.col) + '：日報は ' + esc(c.cur) + '、打刻からは ' + esc(c.want) + '</li>'; }).join('') + '</ul>';
        }
        if (n.noRoom.length) h += '<p class="note bad">日報のこの日の名前の欄（6行）が足りず、入れられなかった人：' + esc(n.noRoom.join('、')) + '</p>';
        if (n.badName && n.badName.length) h += '<p class="note bad">日報の名前の選択肢に無いので入れなかった人：' + esc(n.badName.join('、')) + '（管理者に伝えてください）</p>';
        if (n.partial.length) h += '<p class="note warn">片方の時刻だけ入れた人：' + esc(n.partial.join('、')) + '（直す人が直します）</p>';
        if (n.pending.length) h += '<p class="note warn">入れていない人：' + esc(n.pending.join('、')) + '（直す人が直します）</p>';
      } else {
        h += '<p class="note bad">日報に入れられませんでした：' + esc(n.error) + '</p><p class="hint">打刻と締めの記録は残っています。管理者に伝えてください。</p>';
      }
      h += '<div class="sheet-actions"><button type="button" class="secondary" data-act="sclose">閉じる</button></div>';
      openSheet(h);
      S.closeDay = null;
      return load(true);
    }, function (e) { toast(e.message, 'bad', 8000); })
      .then(function () { S.busy = false; setBusy(false); });
  }

  function setBusy(on) {
    Array.prototype.forEach.call(document.querySelectorAll('#sheet button, #app button'), function (b) {
      if (on) { b.dataset.wasDisabled = b.disabled ? '1' : ''; b.disabled = true; }
      else { b.disabled = b.dataset.wasDisabled === '1'; }
    });
  }

  /* ---------- 操作 ---------- */
  function bind() {
    document.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null;
      if (!b || b.disabled) return;
      if (b.id === 'btnReload') { load(); return; }
      if (b.id === 'btnOther') { askOther(); return; }
      if (b.id === 'btnClose') { openClose('today'); return; }
      var act = b.getAttribute('data-act'), id = b.getAttribute('data-id');
      if (act === 'in' || act === 'out') askPunch(id, act);
      else if (act === 'otherIn') askPunch(id, 'in');
      else if (act === 'doPunch') doPunch(id, b.getAttribute('data-kind'));
      else if (act === 'cancel') askCancel(id, b.getAttribute('data-rec'));
      else if (act === 'doCancel') doCancel(b.getAttribute('data-rec'));
      else if (act === 'memo') askMemo(id, S.closeDay || null);
      else if (act === 'doMemo') doMemo(id, b.getAttribute('data-day'));
      else if (act === 'closePrev') openClose('prev');
      else if (act === 'doClose') doClose();
      else if (act === 'reload') load();
      else if (act === 'sclose') { closeSheet(); }
    });
    $('sheet').addEventListener('click', function (e) { if (e.target === $('sheet')) closeSheet(); });
  }

  /* ---------- 見本（?demo=1）：この画面の中だけで動く ---------- */
  function DemoApi() {
    var now = P.businessNow(Date.now()), day = now.day;
    this.day = day;
    this.staff = [
      { id: 'd1', name: '見本 早番' }, { id: 'd2', name: '見本 中番' }, { id: 'd3', name: '見本 通し' }, { id: 'd4', name: '見本 予定外' }
    ];
    this.plans = {
      d1: { start: 870, end: 1380, brk: { start: 1140, len: 60 } },
      d2: { start: 1140, end: 1410, brk: null },
      d3: { start: 1230, end: 1740, brk: { start: 1380, len: 60 } }
    };
    this.events = [{ id: 'e1', at: new Date(Date.now() - 3600000 * 3).toISOString(), day: day, staffId: 'd1', kind: 'in', min: 866, route: '打刻端末' }];
    this.closed = null;
  }
  DemoApi.prototype._person = function (id) {
    var self = this, s = this.staff.filter(function (x) { return x.id === id; })[0];
    var evs = this.events.filter(function (e) { return e.staffId === id && e.day === self.day; });
    var sm = P.summarizeEvents(evs), plan = this.plans[id] || null, a = P.actual(plan, sm);
    function pt(e) { return e ? { id: e.id, min: e.min, cancelable: Date.now() - Date.parse(e.at) < P.CANCEL_MIN * 60000 } : null; }
    return { staffId: id, name: s.name, plan: plan, in: pt(sm.in), out: pt(sm.out), closeout: sm.closeout ? { min: sm.closeout.min } : null,
      attend: sm.attend ? sm.attend.kind : null, fixed: false, memos: sm.memos.map(function (m) { return m.text; }),
      act: { state: a.state, start: a.start, end: a.end, flags: a.flags } };
  };
  DemoApi.prototype._ids = function () {
    var self = this, ids = Object.keys(this.plans);
    this.events.forEach(function (e) { if (e.day === self.day && e.staffId && ids.indexOf(e.staffId) < 0) ids.push(e.staffId); });
    return ids;
  };
  DemoApi.prototype.pView = function () {
    var self = this, ids = this._ids();
    var people = ids.map(function (id) { return self._person(id); }).filter(function (p) { return p.plan || p.act.state !== 'none'; });
    var now = P.businessNow(Date.now());
    return Promise.resolve({
      store: 'ikebukuro', label: '池袋（見本）', day: this.day, nowMin: now.min,
      today: { day: this.day, confirmed: true, close: this.closed, people: people }, prev: null,
      others: this.staff.filter(function (s) { return ids.indexOf(s.id) < 0; }).map(function (s) { return { id: s.id, name: s.name }; }),
      tomorrow: { day: P.addDays(this.day, 1), confirmed: false, people: [] }
    });
  };
  DemoApi.prototype.pPunch = function (p) {
    var now = P.businessNow(Date.now()), self = this;
    var sm = P.summarizeEvents(this.events.filter(function (e) { return e.staffId === p.staffId && e.day === self.day; }));
    if (p.kind === 'in' && sm.in) return Promise.reject(Object.assign(new Error('もう出勤を押しています（' + fmt(sm.in.min) + '）。'), { code: 'bad' }));
    if (p.kind === 'out' && sm.out) return Promise.reject(Object.assign(new Error('もう退勤を押しています。'), { code: 'bad' }));
    this.events.push({ id: 'e' + Math.random(), at: new Date().toISOString(), day: this.day, staffId: p.staffId, kind: p.kind, min: now.min, route: '打刻端末' });
    return Promise.resolve({ recorded: { kind: p.kind, min: now.min, day: this.day }, person: this._person(p.staffId) });
  };
  DemoApi.prototype.pCancel = function (p) {
    var target = this.events.filter(function (e) { return e.id === p.recordId; })[0];
    this.events.push({ id: 'c' + Math.random(), at: new Date().toISOString(), day: this.day, staffId: target ? target.staffId : '', kind: 'cancel', ref: p.recordId });
    return Promise.resolve({ cancelled: p.recordId });
  };
  DemoApi.prototype.pMemo = function (p) {
    this.events.push({ id: 'm' + Math.random(), at: new Date().toISOString(), day: p.day, staffId: p.staffId, kind: 'memo', text: p.text });
    return Promise.resolve({ saved: true });
  };
  DemoApi.prototype.pClose = function (p) {
    var self = this;
    Object.keys(p.attend || {}).forEach(function (id) { self.events.push({ id: 'a' + Math.random(), at: new Date().toISOString(), day: self.day, staffId: id, kind: p.attend[id] }); });
    this._ids().forEach(function (id) {
      var pr = self._person(id);
      if (pr.plan && pr.in && !pr.out && !pr.closeout) self.events.push({ id: 'o' + Math.random(), at: new Date().toISOString(), day: self.day, staffId: id, kind: 'closeout', min: pr.plan.end });
    });
    var people = this._ids().map(function (id) { return self._person(id); }).filter(function (x) { return x.act.state === 'work'; });
    this.closed = { at: new Date().toISOString(), ok: true, text: '日報に ' + people.length + '人', afterClose: false };
    return Promise.resolve({ day: this.day, nippo: { ok: true, people: people.length, writes: 0, conflicts: [], noRoom: [], badName: [], pending: [], partial: [] } });
  };

  boot();
})();
