/*
 * OAK 打刻（店に置く端末の画面）
 *  ・リンク「punch.html#s=店&p=打刻の鍵」で開く。鍵はこの端末にだけ残す（ホーム画面に置けるよう、リンクの # はそのまま）
 *  ・時刻はサーバーの時計で記録する。この画面の時計は目安
 *  ・最初の画面で名前を選び、その人の画面で出勤・休憩・退勤を押す。押したあとと、触らないときは名前の一覧に戻る（みんなで使う端末のため）
 *  ・?demo=1 は見本（punch-demo.js。サーバーに送らない）。?demo=1&at=29:12 のように時刻を決めて開ける
 *  ・退勤は押さなくてよい（予定の終わりで自動）。押すのは、早く上がるときと、理由を書いて伸ばすときだけ（2026-12-28）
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

  var S = { api: null, store: '', data: null, busy: false, sheetOpen: false, closeDay: null, timer: null, demoShift: 0, autoClosed: {}, personId: null, msg: '', touched: 0, homeAt: 0, lastMin: -1 };
  var IDLE_MS = 45000, IDLE_SHEET_MS = 150000, AFTER_MS = 8000;   // 触らないときに名前の一覧へ戻るまで
  function nowMs() { return Date.now() + S.demoShift; }


  /* ---------- 起動 ---------- */
  function showMessage(text) { var m = $('message'); m.textContent = text; m.hidden = false; $('app').hidden = true; }

  function boot() {
    var qs = new URLSearchParams(location.search);
    if (window.OAK_PUNCH_DEMO || qs.get('demo') === '1') {
      S.store = 'ikebukuro';
      S.api = window.OakPunchDemo.start({
        nowMs: nowMs, at: P.parseHM(qs.get('at')),
        setShift: function (ms) { S.demoShift = ms; },
        reload: function () { closeSheet(); goHome(); S.autoClosed = {}; tick(); return load(true); }
      });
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
    touch(); tick(); setInterval(tick, 5000);
    load();
    S.timer = setInterval(function () { if (!S.sheetOpen && !S.busy && !document.hidden) load(true); }, 60000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden && !S.sheetOpen && !S.busy) load(true); });
  }

  function touch() { S.touched = Date.now(); S.homeAt = 0; }
  function tick() {
    var j = P.jstParts(nowMs()), t = Date.now();
    $('clock').textContent = P.fmtTime(j.min);
    if (!S.data || S.busy) return;
    if (S.personId && !S.sheetOpen && ((S.homeAt && t >= S.homeAt) || t - S.touched > IDLE_MS)) goHome();
    else if (S.sheetOpen && S.personId && t - S.touched > IDLE_SHEET_MS) { closeSheet(); goHome(); }
    else if (j.min !== S.lastMin && !S.sheetOpen) render();
    S.lastMin = j.min;
  }

  function load(quiet) {
    if (!quiet) $('today').innerHTML = '<p class="hint">読み込んでいます…</p>';
    return S.api.pView().then(function (d) {
      S.data = d; render();
      return autoClosePrev();
    }, function (e) {
      if (e.code === 'auth') showMessage(e.message);
      else if (!quiet) $('today').innerHTML = '<p class="err">' + esc(e.message) + '</p><button type="button" class="wide secondary" data-act="reload">もう一度読み込む</button>';
      else toast(e.message, 'bad');
    });
  }

  // 前の日の締めを押し忘れていたら、この画面が予定どおりで日報に入れる。出勤も退勤も押していない人だけは残して、帯で聞く
  // 日報に書けなかった日（close.ok が false）は自動でやり直さない
  function prevReady(pv) {
    if (!pv || (pv.close && !pv.close.afterClose)) return false;
    return pv.people.some(function (p) { return p.act.state === 'work'; });
  }
  function autoClosePrev() {
    var pv = S.data.prev;
    if (!prevReady(pv) || S.autoClosed[pv.day] || S.busy || S.sheetOpen) return;
    S.autoClosed[pv.day] = true;   // うまくいかなくても、この画面からは1回だけ（帯の「前の日を締める」で押せる）
    return S.api.pClose({ day: pv.day, attend: {}, auto: true }).then(function (r) {
      if (r.nippo && r.nippo.ok) toast(dayText(pv.day) + 'の分を日報に入れました。', 'ok');
      return load(true);
    }, function () { /* 帯に「まだ締めていません」が残るので、そこから押せる */ });
  }
  // 予定があるのに出勤も退勤も押していない人（来た／休みを選ぶ）
  function needAttend(p) { return p.plan && !p.in && !p.out && !p.closeout && !p.attend && !p.fixed && p.act.state === 'pending'; }

  /* ---------- 描画 ---------- */
  function render() {
    var d = S.data;
    $('storeName').textContent = 'OAK ' + d.label;
    $('dayLabel').textContent = dayText(d.day) + 'の営業';
    renderBanners();
    $('home').hidden = !!S.personId; $('person').hidden = !S.personId;
    if (S.personId) { $('person').innerHTML = personView(who(S.personId)); return; }
    // シフトが確定していない日は予定が分からないので、店のスタッフ全員の名前を出す
    var open = d.today.confirmed ? [] : d.others.map(function (o) { return who(o.id); });
    var h = d.today.people.concat(open).map(tile).join('');
    if (d.others.length && !open.length) h += '<button type="button" class="tile other" data-act="other"><span class="t-name">予定にない人</span><span class="t-plan">急に入る人</span></button>';
    $('today').innerHTML = (d.today.people.length || open.length ? '' : '<p class="hint">今日の確定シフトはありません。</p>') + '<div class="tiles">' + h + '</div>';
    $('board').innerHTML = board(d.today.people);
    var tm = d.tomorrow, th = '';
    if (!tm.people.length) th = '<p class="hint">' + (tm.confirmed ? '明日の予定はありません。' : '明日のシフトはまだ確定していません。') + '</p>';
    else th = '<ul class="tlist">' + tm.people.map(function (p) { return '<li><b>' + esc(p.name) + '</b> ' + esc(planText(p.plan)) + '</li>'; }).join('') + '</ul>';
    $('tomorrow').innerHTML = '<p class="hint">' + esc(dayText(tm.day)) + '</p>' + th;
    var y = d.yesterday;
    $('yesterdayBox').hidden = !y || !y.people.length;
    if (y && y.people.length) {
      $('yesterday').innerHTML = '<p class="hint">' + esc(dayText(y.day)) + '。実際とちがうときは「ちがう」を押して、本当の時刻を書いてください。</p><ul class="ylist">' +
        y.people.map(function (p) {
          var t = p.state === 'absent' ? '休み' : (p.start === null && p.end === null ? 'まだ決まっていません' : fmt(p.start) + '〜' + fmt(p.end));
          return '<li><span><b>' + esc(p.name) + '</b> ' + esc(t) + '</span><button type="button" data-act="memo" data-id="' + esc(p.staffId) + '" data-day="' + esc(y.day) + '">ちがう</button></li>';
        }).join('') + '</ul>';
    }
  }
  function goHome() { S.personId = null; S.msg = ''; S.homeAt = 0; if (S.data) render(); }
  function openPerson(id) { S.personId = id; S.msg = ''; touch(); render(); window.scrollTo(0, 0); }

  // その人の今日の記録。予定にも記録にも無い人（急に入る人）は空の形を作る
  function who(id) {
    return person(id) || { staffId: id, name: otherName(id), plan: null, auto: null, in: null, out: null, closeout: null, attend: null, breaks: [], memos: [], act: { state: 'none', start: null, end: null, flags: [] } };
  }
  // 今の状態。key：absent 休み／came 来た（締めの人が選んだ）／done 退勤／rest 休憩中／on 出勤中／yet まだ
  function stateOf(p) {
    var au = p.auto, now = P.businessNow(nowMs()).min, last = p.breaks[p.breaks.length - 1];
    if (p.act.state === 'absent') return { key: 'absent', text: '休み' };
    if (p.out) return { key: 'done', text: '退勤 ' + fmt(p.act.end === null ? p.out.min : p.act.end) };
    if (p.closeout || (au && p.in && now >= au.end)) return { key: 'done', auto: true, text: '退勤 ' + fmt(au ? au.end : p.closeout.min) + '（自動）' };
    if (p.attend === 'present' && !p.in) return { key: 'came', text: '来た' };
    if (p.in && last && !last.end) return { key: 'rest', text: '休憩中 ' + fmt(last.start.min) + 'から' };
    if (p.in) return { key: 'on', text: '出勤中 ' + fmt(au ? au.start : p.in.min) + 'から' };
    return { key: 'yet', late: !!(p.plan && now > p.plan.start), text: 'まだ' };
  }
  function tile(p) {
    var st = stateOf(p);
    return '<button type="button" class="tile s-' + st.key + '" data-act="who" data-id="' + esc(p.staffId) + '"><span class="t-name">' + esc(p.name) + '</span>' +
      '<span class="t-plan">' + (p.plan ? fmt(p.plan.start) + '〜' + fmt(p.plan.end) : '予定なし') + '</span><span class="t-state' + (st.late ? ' late' : '') + '">' + esc(st.text) + '</span></button>';
  }

  // 今日のシフト表：薄い帯が予定、濃い帯が働いた時間、白い所が休憩
  function board(people) {
    var now = P.businessNow(nowMs()).min, lo = Infinity, hi = -Infinity;
    var list = people.filter(function (p) { return p.plan || p.in; });
    if (!list.length) return '<p class="hint">' + (S.data.today.confirmed ? '今日の予定はありません。' : '今日のシフトはまだ確定していません。') + '</p>';
    list.forEach(function (p) {
      if (p.plan) { lo = Math.min(lo, p.plan.start); hi = Math.max(hi, p.plan.end); }
      if (p.in) { lo = Math.min(lo, p.in.min); hi = Math.max(hi, p.act.end || p.in.min + 60); }
    });
    lo = Math.floor(lo / 60) * 60; hi = Math.ceil(hi / 60) * 60;
    function pos(a, b) { return 'left:' + ((a - lo) / (hi - lo) * 100).toFixed(2) + '%;width:' + ((Math.min(b, hi) - a) / (hi - lo) * 100).toFixed(2) + '%'; }
    var ticks = '', lines = '', t;
    for (t = lo; t <= hi; t += 60) {
      var x = ((t - lo) / (hi - lo) * 100).toFixed(2), odd = ((t - lo) / 60) % 2 ? ' odd' : '';
      ticks += '<i class="b-tick' + odd + '" style="left:' + x + '%">' + t / 60 + '</i>'; lines += '<i class="b-line" style="left:' + x + '%"></i>';
    }
    var nowLine = now >= lo && now <= hi ? '<i class="b-now" style="left:' + ((now - lo) / (hi - lo) * 100).toFixed(2) + '%"></i>' : '';
    return '<div class="b-row b-head"><div></div><div class="b-track">' + ticks + '</div></div>' + list.map(function (p) {
      var st = stateOf(p), bars = '';
      if (p.plan) bars += '<i class="b-plan" style="' + pos(p.plan.start, p.plan.end) + '"></i>';
      if (p.in && st.key !== 'absent') {
        var a = p.auto ? p.auto.start : p.in.min, b = st.key === 'done' ? (p.out ? p.act.end : (p.auto ? p.auto.end : p.closeout.min)) : now;
        if (b > a) bars += '<i class="b-work" style="' + pos(a, b) + '"></i>';
      }
      if (p.breaks.length) p.breaks.forEach(function (k) { var e = k.end ? k.end.min : Math.max(now, k.start.min + 1); bars += '<i class="b-brk" style="' + pos(k.start.min, e) + '"></i>'; });
      else if (p.plan && p.plan.brk && p.plan.brk.len) bars += '<i class="b-brk plan" style="' + pos(p.plan.brk.start, p.plan.brk.start + p.plan.brk.len) + '">休</i>';
      return '<div class="b-row"><div class="b-name">' + esc(p.name) + '<span>' + (p.plan ? fmt(p.plan.start) + '〜' + fmt(p.plan.end) : '予定なし') + '</span></div><div class="b-track">' + lines + bars + nowLine + '</div></div>';
    }).join('') + '<p class="b-legend"><span><i class="b-plan"></i>予定</span><span><i class="b-work"></i>働いた時間</span><span><i class="b-brk plan"></i>休憩</span><span><i class="b-now"></i>いま</span></p>';
  }

  /* ---------- 名前を選んだあとの画面 ---------- */
  function actBtn(cls, label, act, id, on, sub, small) {
    return '<div class="act"><button type="button" class="big ' + cls + '" data-act="' + act + '" data-id="' + esc(id) + '"' + (on ? '' : ' disabled') + '>' + label + '</button>' +
      '<div class="act-sub">' + sub + '</div>' + (small || '') + '</div>';
  }
  function smallBtn(label, act, id, on, extra) { return '<button type="button" class="small" data-act="' + act + '" data-id="' + esc(id) + '"' + (extra || '') + (on ? '' : ' disabled') + '>' + label + '</button>'; }

  function personView(p) {
    var now = P.businessNow(nowMs()).min, st = stateOf(p), pl = p.plan, au = p.auto, id = p.staffId, open = st.key === 'yet';
    var working = st.key === 'on' || st.key === 'rest', h = '<button type="button" class="back" data-act="home">← 名前の一覧に戻る</button>' +
      '<div class="p-head"><div><div class="p-name">' + esc(p.name) + ' さん</div><div class="p-plan">' + (pl ? '今日の予定 ' + esc(planText(pl)) : '今日の予定なし') + '</div></div>' +
      '<div class="p-state s-' + st.key + '">' + esc(st.text) + '</div></div>' + S.msg;

    // 出勤：予定より早いときは予定の時刻から。いますぐ始めるときだけ、下の小さいボタンで理由を書く
    var sub = '', small = '', can = open;
    if (p.in) sub = '✓ ' + fmt(au ? au.start : p.in.min) + (au && au.start !== p.in.min ? '（押した時刻 ' + fmt(p.in.min) + '）' : '');
    else if (open && pl && now < pl.start) {
      can = pl.start - now <= P.EARLY_OPEN_MIN;
      sub = can ? fmt(pl.start) + ' から数えます' : fmt(pl.start - P.EARLY_OPEN_MIN) + ' から押せます';
      small = smallBtn('早く始める（理由を書く）', 'early', id, true);
    } else if (open && pl && now >= pl.end) { sub = '予定の時間は終わっています'; small = smallBtn('押し忘れた', 'memo', id, true, ' data-forgot="1"'); }
    else if (open && pl && now > pl.start) { sub = P.fmtDiff(now - pl.start) + '遅れ・' + fmt(now) + ' から数えます'; small = smallBtn('遅れた理由を書く', 'lateIn', id, true) + smallBtn('押し忘れた', 'memo', id, true, ' data-forgot="1"'); }
    else if (open && !pl && S.data.today.confirmed) sub = '予定に無いので、理由を書きます';
    h += '<div class="acts">' + actBtn('in', '出勤', 'in', id, can, sub, small);

    // 休憩
    var plb = pl && pl.brk && pl.brk.len ? '予定 ' + fmt(pl.brk.start) + '〜' + fmt(pl.brk.start + pl.brk.len) : (pl ? '予定の休憩はありません' : '');
    var took = p.breaks.filter(function (b) { return b.end; }).map(function (b) { return '✓ ' + fmt(b.start.min) + '〜' + fmt(b.end.min); }).join('<br>');
    if (st.key === 'rest') h += actBtn('rest on', '休憩から戻る', 'back', id, true, fmt(p.breaks[p.breaks.length - 1].start.min) + ' から休憩中' + (pl && pl.brk && pl.brk.len ? '（予定は' + P.fmtDiff(pl.brk.len) + '）' : ''));
    else h += actBtn('rest', '休憩', 'rest', id, st.key === 'on', took || plb);

    // 退勤：押さなくても予定の時刻で自動。遅くなったときだけ、下の小さいボタンで理由を書く
    var past = !!(p.in && !p.out && au && now > au.end);
    if (p.out) sub = '✓ ' + fmt(p.act.end === null ? p.out.min : p.act.end) + (p.act.end !== null && p.act.end !== p.out.min ? '（押した時刻 ' + fmt(p.out.min) + '）' : '');
    else if (st.auto && au) sub = '✓ ' + fmt(au.end) + '（自動）';
    else if (au) sub = '押さなくても ' + fmtB(au.end) + ' に自動で退勤' + (au.capped ? '（上限）' : '');
    else sub = pl || !p.in ? '' : '帰るときに押してください';
    small = pl && !p.out && st.key !== 'absent' ? smallBtn('遅く上がる（理由を書く）', 'out', id, past) + (past || !p.in ? '' : '<div class="act-sub">' + fmt(au.end) + ' を過ぎたら、帰るときに押せます</div>') : '';
    h += actBtn('out', '退勤', 'out', id, working, sub, small) + '</div>';

    var last = p.out || null;
    p.breaks.forEach(function (b) { if (!p.out) last = b.end || b.start; });
    if (!last) last = p.in;
    var flags = p.act.flags.filter(function (f) { return f.key !== 'noPunch' && !(working && f.key === 'needFix'); });   // 働いている途中の「退勤がありません」は出さない
    if (flags.length) h += '<ul class="flags">' + flags.map(function (f) { return '<li>' + esc(f.text) + '</li>'; }).join('') + '</ul>';
    if (p.memos.length) h += '<div class="memo">メモ：' + p.memos.map(esc).join(' ／ ') + '</div>';
    h += '<div class="p-links">' + (last && last.cancelable ? '<button type="button" class="link" data-act="cancel" data-id="' + esc(id) + '" data-rec="' + esc(last.id) + '">押し間違いを取り消す</button>' : '') +
      '<button type="button" class="link" data-act="memo" data-id="' + esc(id) + '">メモを書く</button></div>';
    return h;
  }

  function renderBanners() {
    var d = S.data, h = '';
    if (!d.today.confirmed) h += '<div class="banner warn">今日のシフトはまだ確定していません。押した時刻で入るので、今日は帰るときに「退勤」も押してください。</div>';
    if (d.prev) {
      var c = d.prev.close;
      var left = d.prev.people.filter(needAttend).map(function (p) { return p.name; });
      var why = !c ? 'まだ締めていません' : (!c.ok ? '日報に入れられませんでした（' + esc(c.text.replace(/^.*?：/, '')) + '）' :
        (c.afterClose ? '締めたあとに押した記録があります' : esc(left.join('さん、')) + 'さんが出勤を押していません。来たか休みかを選んでください'));
      h += '<div class="banner bad">前の日（' + esc(dayText(d.prev.day)) + '）：' + why + '。<button type="button" data-act="closePrev">前の日を締める</button></div>';
    }
    var tc = d.today.close;
    if (tc && tc.afterClose) h += '<div class="banner warn">締めたあとに押した記録があります。帰る前に、もう一度「締める」を押してください。</div>';
    else if (tc && !tc.ok) h += '<div class="banner bad">日報に入れられませんでした（' + esc(tc.text.replace(/^.*?：/, '')) + '）。打刻は残っています。管理者に伝えてください。</div>';
    else if (tc) h += '<div class="banner ok">今日は締めました。</div>';
    $('banners').innerHTML = h;
  }

  /* ---------- 下から出る小窓 ---------- */
  function openSheet(html) { var s = $('sheet'); s.innerHTML = '<div class="sheet-box">' + html + '</div>'; s.hidden = false; S.sheetOpen = true; }
  function closeSheet() { var s = $('sheet'); s.hidden = true; s.innerHTML = ''; S.sheetOpen = false; S.closeDay = null; S.backToClose = false; }

  function person(id, day) {
    var list = day && S.data.prev && day === S.data.prev.day ? S.data.prev.people : S.data.today.people;
    return list.filter(function (p) { return p.staffId === id; })[0] || null;
  }
  function otherName(id) { var o = S.data.others.filter(function (x) { return x.id === id; })[0]; return o ? o.name : ''; }

  // 理由の選び方。押すと下の欄に入る（書き足せる）
  var REASONS = {
    lateIn: ['電車が遅れた', '体調が悪かった', '店長に伝えてある'],
    early: ['仕込み・開店の準備', '店長に頼まれた', '混んでいて早く入った'],
    unplanned: ['ほかの人の代わり', '混んでいて呼ばれた', '店長に頼まれた'],
    past: ['ほかの人の代わり', '店長に頼まれた'],
    late: ['お客さんが残っていた', '締め作業が長くなった', '交代の人が遅れた']
  };
  function reasonBox(type) {
    return '<div class="reasons">' + REASONS[type].map(function (t) { return '<button type="button" data-act="reason" data-text="' + esc(t) + '">' + esc(t) + '</button>'; }).join('') + '</div>' +
      '<textarea id="reasonText" maxlength="200" rows="2" placeholder="上から選ぶか、ここに理由を書いてください"></textarea>';
  }
  function punchBtn(cls, id, kind, label, opt) {
    return '<button type="button" class="' + cls + '" data-act="doPunch" data-id="' + esc(id) + '" data-kind="' + kind + '" data-opt="' + (opt || '') + '">' + esc(label) + '</button>';
  }
  var NO_BTN = '<button type="button" class="secondary" data-act="sclose">やめる</button>';

  // 「出勤」を押した：理由が要らないときはそのまま記録する。予定より早ければ予定の時刻から
  function pressIn(id) {
    var p = who(id), min = P.businessNow(nowMs()).min, g = P.gate('in', min, p.plan, { in: null }, {}, S.data.today.confirmed);
    if (g.code === 'early') doPunch(id, 'in', 'fromPlan');
    else if (g.code) askPunch(id, 'in', g.code);
    else doPunch(id, 'in', '');
  }

  // 理由を書く小窓と、早く上がるときの確かめ。押してよいかの決まりは P.gate（サーバーと同じ）。force はサーバーが返した code（端末の時計がずれているとき）
  function askPunch(id, kind, force) {
    var p = who(id), plan = p.plan, min = P.businessNow(nowMs()).min;
    var sm = { in: p.in ? { min: p.in.min, text: p.auto && p.auto.start === p.in.min ? '理由' : '' } : null };
    var code = force || P.gate(kind, min, plan, sm, {}, S.data.today.confirmed).code || '';
    var title = code === 'early' ? '早く始める' : code === 'lateIn' ? '遅れて出勤' : code === 'late' ? '遅く上がる' : kind === 'in' ? '出勤' : '退勤';
    var au = p.auto, a = [], h = '<div class="ask-name">' + esc(p.name) + ' さん</div><div class="ask-kind ' + kind + '">' + title + '</div><div class="ask-time">いま ' + esc(fmtB(min)) + '</div>';
    if (code === 'early') {
      h += '<p class="big-note">理由を書いてください。</p>' + reasonBox('early');
      a = [punchBtn('primary', id, 'in', fmt(min) + ' から始める', 'reason'), NO_BTN];
    } else if (code === 'lateIn') {
      h += '<p class="big-note">理由を書いてください。</p>' + reasonBox('lateIn');
      a = [punchBtn('primary', id, 'in', fmt(min) + ' から出勤する', 'reason'), NO_BTN];
    } else if (code === 'unplanned') {
      h += '<p class="big-note">今日のシフトに入っていないので、理由を書いてください。</p>' + reasonBox('unplanned');
      a = [punchBtn('primary', id, 'in', '出勤する', 'reason'), NO_BTN];
    } else if (code === 'past') {
      h += '<p class="note warn">予定の時間は終わっています。来ていたのに押し忘れたときは「押し忘れた」を押してください。</p>' +
        '<div class="sheet-actions"><button type="button" data-act="memo" data-id="' + esc(id) + '" data-forgot="1">押し忘れた</button></div>' +
        '<div class="or">いまから働くときは、理由を書いてください</div>' + reasonBox('past');
      a = [punchBtn('primary', id, 'in', 'いまから出勤する', 'reason'), NO_BTN];
    } else if (code === 'late') {
      var cut = min > au.limit;
      h += (cut ? '<p class="note warn">1日の上限（' + esc(fmtB(au.limit)) + '）を過ぎているので、' + esc(fmt(au.limit)) + ' で切ります。</p>'
        : '<p class="big-note">理由を書いてください。</p>') + reasonBox('late') +
        (cut ? '<p class="hint">' + esc(fmt(au.limit)) + ' のあとも働いたときは、必ず本当の時刻を書いてください。<button type="button" class="link" data-act="memo" data-id="' + esc(id) + '" data-left="1">メモを書く</button></p>'
          : '<p class="hint">上限は ' + esc(fmtB(au.limit)) + ' です（' + (au.limit - au.start > P.NO_BREAK_LIMIT_MIN ? '1日8時間' : '休憩なしは6時間') + '）。そこで自動で切れます。</p>');
      a = [punchBtn('primary', id, 'out', cut ? fmt(au.limit) + ' で退勤にする' : fmt(min) + ' まで働いた', 'reason'), NO_BTN];
    } else if (kind === 'in') {
      a = [punchBtn('big in', id, 'in', '出勤する'), NO_BTN];
    } else {
      var ob = p.breaks.length && !p.breaks[p.breaks.length - 1].end;
      if (ob) h += '<p class="note warn">「休憩から戻る」を押していません。戻っていたときは、先に押してください。</p>';
      if (plan) h += '<p class="note warn">予定より早い退勤です。' + esc(fmt(min)) + ' までで数えます。</p><p class="hint">予定どおり ' + esc(fmt(au.end)) + ' まで働くときは、何も押さなくて大丈夫です。自動で退勤になります。</p>';
      a = [punchBtn('big out', id, 'out', plan ? '早く上がる' : '退勤する'), NO_BTN];
    }
    openSheet(h + '<div class="sheet-actions">' + a.join('') + '</div>');
  }

  function doPunch(id, kind, opt) {
    if (S.busy) return;
    var box = $('reasonText'), text = box ? box.value.trim() : '', req = { staffId: id, kind: kind };
    if (opt === 'fromPlan') req.fromPlan = true;
    else if (opt) {
      if (!text) { toast('理由を選ぶか、書いてください。', 'bad'); return; }
      req.reason = text;
    }
    var back = S.backToClose;
    S.busy = true; setBusy(true);
    S.api.pPunch(req).then(function (r) {
      var p = r.person, plan = p.plan, m = r.recorded.min, keep = false, big = '', small = '', t;
      if (kind === 'in') {
        t = p.act.start === null ? m : p.act.start; big = fmtB(t) + ' 出勤';
        if (plan) small = brkText(plan) + '帰りは押さなくて大丈夫です。' + fmtB(p.auto.end) + ' に自動で退勤になります。';
        if (plan && p.auto.capped) { keep = true; small = '早く始めた分、' + fmt(p.auto.end) + ' で上限になります。予定の ' + fmt(plan.end) + ' より前に上がってください。'; }
      } else if (kind === 'rest') { big = fmtB(m) + ' 休憩に入りました'; small = '戻ったら、もう一度名前を選んで「休憩から戻る」を押してください。'; }
      else if (kind === 'back') big = fmtB(m) + ' 休憩から戻りました';
      else {
        t = p.act.end === null ? m : p.act.end; big = fmtB(t) + ' 退勤';
        if (m > t) { keep = true; small = '1日の上限なので ' + fmt(t) + ' で切りました。押した時刻（' + fmt(m) + '）も残しています。' + fmt(t) + ' のあとも働いたときは、必ず下の「メモを書く」から本当の時刻を書いてください。'; }
        else small = 'おつかれさまでした。';
      }
      closeSheet();
      if (back) { toast(p.name + 'さん ' + big, 'ok'); return load(true).then(function () { openClose('today'); }); }
      S.personId = id;
      S.msg = '<div class="p-msg' + (keep ? ' keep' : '') + '"><b>' + esc(big) + '</b>' + (small ? '<span>' + esc(small) + '</span>' : '') + '</div>';
      touch(); S.homeAt = Date.now() + (keep ? AFTER_MS * 3 : AFTER_MS);
      return load(true);
    }, function (e) {
      toast(e.message, 'bad', 7000);
      if (e.code === 'early' || e.code === 'unplanned' || e.code === 'past' || e.code === 'late') {
        return load(true).then(function () { askPunch(id, kind, e.code); });
      }
      closeSheet(); return load(true);
    }).then(function () { S.busy = false; setBusy(false); });
  }

  function askCancel(id, rec) {
    var p = person(id); if (!p) return;
    var list = [[p.in, '出勤'], [p.out, '退勤']];
    p.breaks.forEach(function (b) { list.push([b.start, '休憩'], [b.end, '「休憩から戻る」']); });
    var hit = list.filter(function (x) { return x[0] && x[0].id === rec; })[0]; if (!hit) return;
    openSheet('<div class="ask-name">' + esc(p.name) + ' さん</div><p class="big-note">' + esc(fmt(hit[0].min)) + ' の' + hit[1] + 'を取り消しますか？</p>' +
      '<div class="sheet-actions"><button type="button" class="danger" data-act="doCancel" data-rec="' + esc(rec) + '">取り消す</button><button type="button" class="secondary" data-act="sclose">やめる</button></div>');
  }
  function doCancel(rec) {
    if (S.busy) return;
    S.busy = true; setBusy(true);
    S.api.pCancel({ recordId: rec }).then(function () { toast('取り消しました。', 'ok'); closeSheet(); S.msg = ''; S.homeAt = 0; return load(true); },
      function (e) { toast(e.message, 'bad', 7000); })
      .then(function () { S.busy = false; setBusy(false); });
  }

  function askMemo(id, day, forgot, left) {
    day = day || S.data.day;
    var p = person(id, day), name = p ? p.name : otherName(id), y = S.data.yesterday;
    if (y && day === y.day) name = (y.people.filter(function (x) { return x.staffId === id; })[0] || { name: name }).name;
    openSheet('<div class="ask-name">' + esc(name) + ' さん・' + esc(dayText(day)) + '</div>' +
      '<p class="hint">' + (forgot ? '本当に来た時刻を書いてください。出勤は押さなくて大丈夫です。直す人が見て直します。' : '本当に働いた時刻や、押し忘れなどを書いてください。直す人が見て直します。') + '</p>' +
      '<textarea id="memoText" maxlength="200" rows="3" placeholder="' + (forgot ? '例：19:00 に来ていましたが、出勤を押し忘れました' : left ? '例：お客さんが残っていて、29:50 まで働きました' : '例：お客さんが残っていて 29:40 まで締め作業をしました') + '"></textarea>' +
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
    var h = '<div class="ask-name">予定にない人</div><p class="hint">自分の名前を押してください。</p><div class="name-grid">';
    S.data.others.forEach(function (o) { h += '<button type="button" data-act="who" data-id="' + esc(o.id) + '">' + esc(o.name) + '</button>'; });
    h += '</div><div class="sheet-actions"><button type="button" class="secondary" data-act="sclose">やめる</button></div>';
    openSheet(h);
  }

  /* ---------- 締め ---------- */
  function openClose(which) {
    var dd = which === 'prev' ? S.data.prev : S.data.today;
    if (!dd) return;
    S.closeDay = dd.day;
    var nowMin = P.businessNow(nowMs()).min;
    var h = '<div class="ask-name">' + esc(dayText(dd.day)) + 'を締める</div>' +
      '<p class="hint">日報のこの日の「名前・出勤予定・シフト実績」に、下の時刻を入れます。</p>';
    if (!dd.people.length) h += '<p class="hint">この日は予定も打刻もありません。</p>';
    h += '<div class="close-list">';
    dd.people.forEach(function (p) {
      var none = needAttend(p);
      var line;
      if (p.act.state === 'absent') line = '<span class="gray">休み</span>';
      else if (none) {
        line = '<div class="attend"><span class="warn">出勤も退勤も押していません。</span>' +
          '<label><input type="radio" name="att_' + esc(p.staffId) + '" value="present"> 来た（予定の時刻）</label>' +
          '<label><input type="radio" name="att_' + esc(p.staffId) + '" value="absent"> 休み</label></div>';
      } else if (p.act.state === 'pending') line = '<span class="warn">入れません：' + esc((p.act.flags[0] || {}).text || '') + '</span>';
      else {
        line = '日報に入る時刻 <b>' + esc(fmt(p.act.start)) + '〜' + esc(fmt(p.act.end)) + '</b>';
        if (which !== 'prev' && p.auto && p.in && !p.out && nowMin > p.auto.end) line += '<div><button type="button" data-act="lateFromClose" data-id="' + esc(p.staffId) + '">' + esc(fmt(p.auto.end)) + ' のあとも働いた</button></div>';
        if (!p.plan && (p.act.start === null || p.act.end === null)) line += '<div class="warn">押していない時刻は、直す人があとで直します。</div>';
      }
      var punches = '打刻 ' + (p.in ? '出 ' + fmt(p.in.min) : '出 —') + ' ／ ' + p.breaks.map(function (b) { return '休 ' + fmt(b.start.min) + '〜' + (b.end ? fmt(b.end.min) : '—') + ' ／ '; }).join('') + (p.out ? '退 ' + fmt(p.out.min) : (p.closeout ? '退 ' + fmt(p.closeout.min) + '（自動）' : (p.auto && p.in ? '退 ' + fmt(p.auto.end) + '（自動）' : '退 —')));
      var flags = p.act.flags.filter(function (f) { return f.key !== 'noPunch'; });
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
      if (!needAttend(p)) return;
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
      else if (b.dataset.wasDisabled !== undefined) { b.disabled = b.dataset.wasDisabled === '1'; delete b.dataset.wasDisabled; }   // 途中で描き直したボタンには触らない
    });
  }

  /* ---------- 操作 ---------- */
  function bind() {
    ['pointerdown', 'keydown'].forEach(function (n) { document.addEventListener(n, touch, true); });
    document.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null;
      if (!b || b.disabled) return;
      if (b.id === 'btnReload') { load(); return; }
      if (b.id === 'btnClose') { openClose('today'); return; }
      var act = b.getAttribute('data-act'), id = b.getAttribute('data-id');
      if (act === 'who') { closeSheet(); openPerson(id); }
      else if (act === 'home') goHome();
      else if (act === 'other') askOther();
      else if (act === 'in') pressIn(id);
      else if (act === 'early' || act === 'lateIn') askPunch(id, 'in', act);
      else if (act === 'out') askPunch(id, 'out');
      else if (act === 'rest' || act === 'back') doPunch(id, act, '');
      else if (act === 'doPunch') doPunch(id, b.getAttribute('data-kind'), b.getAttribute('data-opt'));
      else if (act === 'reason') { var rb = $('reasonText'); if (rb) { rb.value = b.getAttribute('data-text'); rb.focus(); } }
      else if (act === 'lateFromClose') { S.backToClose = true; askPunch(id, 'out'); }
      else if (act === 'backClose') { S.backToClose = false; openClose('today'); }
      else if (act === 'cancel') askCancel(id, b.getAttribute('data-rec'));
      else if (act === 'doCancel') doCancel(b.getAttribute('data-rec'));
      else if (act === 'memo') askMemo(id, b.getAttribute('data-day') || S.closeDay || null, b.getAttribute('data-forgot') === '1', b.getAttribute('data-left') === '1');
      else if (act === 'doMemo') doMemo(id, b.getAttribute('data-day'));
      else if (act === 'closePrev') openClose('prev');
      else if (act === 'doClose') doClose();
      else if (act === 'reload') load();
      else if (act === 'sclose') { closeSheet(); }
    });
    $('sheet').addEventListener('click', function (e) { if (e.target === $('sheet')) closeSheet(); });
  }

  boot();
})();
