/*
 * OAK シフト 保存先とのやり取り（画面と node の両方で使う）
 *   RemoteApi(url, key) : Google Apps Script の Web アプリに POST する
 *   LocalApi(opts)      : localStorage に保存する試用版（?local=1）。見本データだけ入る
 * どちらも同じメソッド：load / save / confirm / draft2Save / draft2Copy / draft2Swap / hopeTabs / importTab / staffSave（すべて Promise）
 * 失敗したときは Error に .code（'auth' 'conflict' 'blocked' 'bad' 'network'）が付く。blocked には .issues も付く。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OakApi = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  function isObj(x) { return x && typeof x === 'object' && !Array.isArray(x); }
  function clone(x) { return x === undefined ? undefined : JSON.parse(JSON.stringify(x)); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  // ?local=1 で試すときの見本の上限と契約（本物の値はスプレッドシートの設定タブで決め、ここには書かない）
  var DEMO_SETTINGS = {
    partWeekMin: 25 * 60, partHalfMin: 55 * 60, partMonthMin: 110 * 60,
    monthly: { baseYen: 200000, baseHours: 160, fixedPremiumYen: 50000, maxMonthMin: 170 * 60 }
  };

  // 設定タブの上書き分を既定値に重ねる。monthly と open は中身まで重ね、types は丸ごと置き換える。
  function mergeSettings(defaults, over) {
    var out = clone(defaults);
    if (!isObj(over)) return out;
    Object.keys(over).forEach(function (k) {
      var v = over[k];
      if (v === undefined || v === null) return;
      if (k === 'types') { if (Array.isArray(v) && v.length) out.types = clone(v); return; }
      if ((k === 'monthly' || k === 'open') && isObj(v)) {
        out[k] = out[k] || {};
        Object.keys(v).forEach(function (kk) {
          if (k === 'open' && isObj(v[kk])) out.open[kk] = Object.assign({}, out.open[kk] || {}, clone(v[kk]));
          else if (v[kk] !== undefined && v[kk] !== null) out[k][kk] = clone(v[kk]);
        });
        return;
      }
      out[k] = clone(v);
    });
    return out;
  }

  // 日本時間の今日 'YYYY-MM-DD'
  function todayJst(nowMs) {
    var d = new Date((nowMs === undefined ? Date.now() : nowMs) + 9 * 3600 * 1000);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  }
  // 今日の次の半月（15日まではその月の後半、16日からは翌月の前半）
  function defaultPeriod(nowMs) {
    var t = todayJst(nowMs), y = +t.slice(0, 4), m = +t.slice(5, 7), d = +t.slice(8, 10);
    if (d <= 15) return y + '-' + pad(m) + '-2';
    m++; if (m > 12) { m = 1; y++; }
    return y + '-' + pad(m) + '-1';
  }

  function makeError(res) {
    var e = new Error(res && res.error ? res.error : 'うまくいきませんでした。');
    e.code = (res && res.code) || 'bad';
    if (res && res.issues) e.issues = res.issues;
    return e;
  }

  /* ---------- 本番：Apps Script ---------- */
  function RemoteApi(url, key) { this.url = url; this.key = key; }
  RemoteApi.prototype._call = function (action, params) {
    var body = Object.assign(this.key === undefined ? {} : { k: this.key }, { action: action }, params || {});
    return fetch(this.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body)
    }).then(function (r) {
      return r.text();
    }, function () {
      var e = new Error('通信できませんでした。電波の状態を確かめてください。'); e.code = 'network'; throw e;
    }).then(function (text) {
      var res;
      try { res = JSON.parse(text); } catch (err) { var e = new Error('サーバーからの返事を読み取れませんでした。'); e.code = 'bad'; throw e; }
      if (!res || res.ok === false) throw makeError(res);
      return res;
    });
  };
  ['load', 'save', 'confirm', 'draft2Save', 'draft2Copy', 'draft2Swap', 'hopeTabs', 'importTab', 'staffSave', 'punchList', 'punchFix', 'punchClose', 'punchNippo'].forEach(function (a) {
    RemoteApi.prototype[a] = function (params) { return this._call(a, params); };
  });

  /* ---------- 店の打刻の端末：打刻の鍵（pk）で呼ぶ ---------- */
  function PunchApi(url, store, key) { this.url = url; this.store = store; this.key = key; }
  PunchApi.prototype._call = function (action, params) {
    var body = Object.assign({ pk: this.key, store: this.store, action: action }, params || {});
    return RemoteApi.prototype._call.call({ url: this.url, key: undefined }, action, body);
  };
  ['pView', 'pPunch', 'pCancel', 'pMemo', 'pClose'].forEach(function (a) {
    PunchApi.prototype[a] = function (params) { return this._call(a, params); };
  });

  /* ---------- 試用：localStorage ---------- */
  var DB_KEY = 'oakShiftLocalV1';

  function LocalApi(opts) {
    opts = opts || {};
    this.storage = opts.storage || (typeof localStorage !== 'undefined' ? localStorage : null);
    this.R = opts.rules || (typeof OakRules !== 'undefined' ? OakRules : null);
    this.now = opts.now;               // テスト用：現在時刻（ミリ秒）
    this.dbKey = opts.dbKey || DB_KEY;
    if (!this.storage || !this.R) throw new Error('LocalApi には storage と rules が要ります');
    if (!this.storage.getItem(this.dbKey)) this._write(this._seed());
  }
  LocalApi.prototype._read = function () { return JSON.parse(this.storage.getItem(this.dbKey)); };
  LocalApi.prototype._write = function (db) { this.storage.setItem(this.dbKey, JSON.stringify(db)); };
  LocalApi.prototype._nowIso = function () { return new Date(this.now === undefined ? Date.now() : this.now).toISOString(); };

  LocalApi.prototype._seed = function () {
    var R = this.R, period = defaultPeriod(this.now), dates = R.periodDates(period);
    var st = R.DEFAULT_SETTINGS;
    var staff = [];
    var defs = [
      ['ikebukuro', 'Aさん', 'monthly', true], ['ikebukuro', 'Bさん', 'part', false],
      ['ikebukuro', 'Cさん', 'part', false], ['ikebukuro', 'Dさん', 'part', false],
      ['sannomiya', 'Eさん', 'part', false], ['sannomiya', 'Fさん', 'part', false],
      ['sannomiya', 'Gさん', 'part', false], ['sannomiya', 'Hさん', 'part', false]
    ];
    defs.forEach(function (d, i) {
      staff.push({ id: 's' + (i + 1), store: d[0], name: d[1], sheetName: d[1], kind: d[2], allowOvertime: d[3], order: (i % 4) + 1, active: true });
    });
    var order = ['early', 'late', 'mid', 'through'];
    var shifts = [], hopes = [];
    staff.forEach(function (p, i) {
      dates.forEach(function (d, di) {
        if (((di + i * 2) % 7) >= 4) return;
        var key = order[(di + i) % 4];
        var ty = st.types.filter(function (t) { return t.key === key; })[0];
        var tt = R.typeTimes(ty, p.store, d);
        shifts.push({ staffId: p.id, date: d, start: tt.start, end: tt.end, brk: null, brkManual: false, note: '' });
      });
      // 希望の見本
      var free = dates.filter(function (d) { return !shifts.some(function (s) { return s.staffId === p.id && s.date === d; }); });
      if (free[0]) hopes.push({ staffId: p.id, date: free[0], value: { start: 1140, end: 1740 } });
      if (free[1]) hopes.push({ staffId: p.id, date: free[1], value: 'x' });
      if (free[2]) hopes.push({ staffId: p.id, date: free[2], value: { note: '早めなら出られます' } });
    });
    // 休憩を置く（店・日ごと）
    ['ikebukuro', 'sannomiya'].forEach(function (store) {
      dates.forEach(function (d) {
        var day = shifts.filter(function (s) {
          var p = staff.filter(function (x) { return x.id === s.staffId; })[0];
          return p.store === store && s.date === d;
        });
        day.forEach(function (s) { s.date = d; });
        R.placeBreaks(day, st, store);
      });
    });
    var hopesByKey = {};
    ['ikebukuro', 'sannomiya'].forEach(function (store) {
      var ids = staff.filter(function (p) { return p.store === store; }).map(function (p) { return p.id; });
      hopesByKey[store + '|' + period] = hopes.filter(function (h) { return ids.indexOf(h.staffId) >= 0; });
    });
    return { staff: staff, drafts: shifts, finals: {}, periods: {}, hopes: hopesByKey, nextStaffId: staff.length + 1 };
  };

  LocalApi.prototype._info = function (db, store, period) {
    var p = db.periods[store + '|' + period];
    var base = { store: store, period: period, status: 'draft', rev: 0, confirmedAt: '', overrides: {}, hopeTab: '', rev2: 0, overrides2: {} };
    return p ? Object.assign(base, clone(p)) : base;   // 前に試したときの保存には rev2 が無いことがある
  };
  LocalApi.prototype._storeIds = function (db, store) {
    var m = {}; db.staff.forEach(function (p) { if (p.store === store) m[p.id] = true; }); return m;
  };
  LocalApi.prototype._range = function (period) {
    var R = this.R, dates = R.periodDates(period);
    var first = R.monthKey(dates[0]) ; var prev = R.prevMonth(first) + '-01';
    return { from: prev, to: R.addDays(dates[dates.length - 1], 7), dates: dates };
  };
  LocalApi.prototype._view = function (db, store, period) {
    var R = this.R, rg = this._range(period);
    var staff = db.staff.filter(function (p) { return p.active; });
    var shifts = db.drafts.filter(function (s) { return s.date >= rg.from && s.date <= rg.to; });
    var finalKey = store + '|' + period;
    // 前月の分（確定があれば確定、なければ作成中）
    var ym = R.monthKey(rg.dates[0]), pm = R.prevMonth(ym), self = this;
    var prevMonthMin = {};
    db.staff.forEach(function (p) {
      if (p.store !== store) return;
      var total = 0;
      ['1', '2'].forEach(function (half) {
        var per = pm + '-' + half, f = db.finals[p.store + '|' + per];
        var list = f ? f : db.drafts.filter(function (s) { return R.periodOf(s.date) === per; });
        list.forEach(function (s) { if (s.staffId === p.id) total += R.netMin(s); });
      });
      prevMonthMin[p.id] = total;
    });
    return {
      staff: staff, shifts: shifts, shifts2: this._own2(db, store, period), final: db.finals[finalKey] ? clone(db.finals[finalKey]) : [],
      hopes: db.hopes[finalKey] ? clone(db.hopes[finalKey]) : [],
      periodInfo: this._info(db, store, period), prevMonthMin: prevMonthMin, settings: clone(DEMO_SETTINGS)
    };
  };

  LocalApi.prototype._own2 = function (db, store, period) { return (db.drafts2 || []).filter(this._ownIn(db, store, period)); };
  LocalApi.prototype._ownIn = function (db, store, period) {
    var ids = this._storeIds(db, store), dates = this.R.periodDates(period);
    return function (s) { return !!ids[s.staffId] && dates.indexOf(s.date) >= 0; };
  };
  function checkRev(have, base) {
    if (have === base) return;
    var e = new Error('ほかの画面で先に保存されました。'); e.code = 'conflict'; throw e;
  }
  function badError(text) { var e = new Error(text); e.code = 'bad'; return e; }

  LocalApi.prototype.load = function (p) {
    var self = this;
    return Promise.resolve().then(function () { return clone(self._view(self._read(), p.store, p.period)); });
  };

  LocalApi.prototype.save = function (p) {
    var self = this;
    return Promise.resolve().then(function () {
      var db = self._read(), R = self.R;
      var info = self._info(db, p.store, p.period);
      if (p.baseRev !== info.rev) { var e = new Error('ほかの画面で先に保存されました。'); e.code = 'conflict'; throw e; }
      var ids = self._storeIds(db, p.store), dates = R.periodDates(p.period);
      db.drafts = db.drafts.filter(function (s) { return !(ids[s.staffId] && dates.indexOf(s.date) >= 0); });
      (p.shifts || []).forEach(function (s) {
        if (!ids[s.staffId] || dates.indexOf(s.date) < 0) return;
        db.drafts.push({ staffId: s.staffId, date: s.date, start: s.start, end: s.end, brk: s.brk || null, brkManual: !!s.brkManual, note: s.note || '' });
      });
      info.rev += 1; info.overrides = clone(p.overrides || {});
      db.periods[p.store + '|' + p.period] = info;
      self._write(db);
      return { ok: true, rev: info.rev };
    });
  };

  /* 作成中2（別の案）。作成中1の rev・理由・確定の状態には触らない */
  LocalApi.prototype.draft2Save = function (p) {
    var self = this;
    return Promise.resolve().then(function () {
      var db = self._read(), info = self._info(db, p.store, p.period), own = self._ownIn(db, p.store, p.period);
      checkRev(info.rev2, p.baseRev2);
      db.drafts2 = (db.drafts2 || []).filter(function (s) { return !own(s); }).concat((p.shifts || []).filter(own).map(function (s) {
        return { staffId: s.staffId, date: s.date, start: s.start, end: s.end, brk: s.brk || null, brkManual: !!s.brkManual, note: s.note || '' };
      }));
      info.rev2 += 1; info.overrides2 = clone(p.overrides || {});
      db.periods[p.store + '|' + p.period] = info;
      self._write(db);
      return { ok: true, rev2: info.rev2 };
    });
  };
  LocalApi.prototype.draft2Copy = function (p) {
    var self = this;
    return Promise.resolve().then(function () {
      var db = self._read(), info = self._info(db, p.store, p.period), own = self._ownIn(db, p.store, p.period);
      checkRev(info.rev2, p.baseRev2);
      var src = db.drafts.filter(own);
      if (!src.length) throw badError('作成中1にシフトがまだ入っていません。');
      db.drafts2 = (db.drafts2 || []).filter(function (s) { return !own(s); }).concat(clone(src));
      info.rev2 += 1; info.overrides2 = clone(info.overrides);
      db.periods[p.store + '|' + p.period] = info;
      self._write(db);
      return { ok: true, rev2: info.rev2, count: src.length };
    });
  };
  LocalApi.prototype.draft2Swap = function (p) {
    var self = this;
    return Promise.resolve().then(function () {
      var db = self._read(), info = self._info(db, p.store, p.period), own = self._ownIn(db, p.store, p.period);
      var not = function (s) { return !own(s); };
      checkRev(info.rev, p.baseRev); checkRev(info.rev2, p.baseRev2);
      var one = db.drafts.filter(own), two = (db.drafts2 || []).filter(own);
      if (!two.length) throw badError('作成中2にシフトがまだ入っていません。');
      db.drafts = db.drafts.filter(not).concat(two);
      db.drafts2 = (db.drafts2 || []).filter(not).concat(one);
      var o = info.overrides; info.overrides = info.overrides2; info.overrides2 = o;
      info.rev += 1; info.rev2 += 1; info.status = 'draft';
      db.periods[p.store + '|' + p.period] = info;
      self._write(db);
      return { ok: true, rev: info.rev, rev2: info.rev2, count: two.length };
    });
  };

  LocalApi.prototype.confirm = function (p) {
    var self = this;
    return Promise.resolve().then(function () {
      var db = self._read(), R = self.R;
      var info = self._info(db, p.store, p.period);
      if (p.baseRev !== info.rev) { var e = new Error('ほかの画面で先に保存されました。'); e.code = 'conflict'; throw e; }
      var v = self._view(db, p.store, p.period);
      var res = R.check({
        store: p.store, period: p.period, staff: v.staff, shifts: v.shifts, overrides: info.overrides,
        prevMonthMin: v.prevMonthMin, settings: mergeSettings(R.DEFAULT_SETTINGS, v.settings)
      });
      if (!res.canConfirm) {
        var be = new Error('ルールに合わないところが ' + res.blockingCount + ' 件あるため、確定できません。');
        be.code = 'blocked'; be.issues = res.issues; throw be;
      }
      var ids = self._storeIds(db, p.store), dates = R.periodDates(p.period);
      db.finals[p.store + '|' + p.period] = db.drafts.filter(function (s) { return ids[s.staffId] && dates.indexOf(s.date) >= 0; }).map(clone);
      info.rev += 1; info.status = 'final'; info.confirmedAt = self._nowIso();
      db.periods[p.store + '|' + p.period] = info;
      self._write(db);
      return { ok: true, rev: info.rev, confirmedAt: info.confirmedAt };
    });
  };

  LocalApi.prototype.hopeTabs = function (p) {
    var R = this.R, period = defaultPeriod(this.now), ym = period.slice(0, 7);
    var y = +ym.slice(0, 4), m = +ym.slice(5, 7);
    return Promise.resolve({ ok: true, tabs: [y + '年' + m + '月 前半（見本）', y + '年' + m + '月 後半（見本）'] });
  };

  LocalApi.prototype.importTab = function (p) {
    var self = this;
    return Promise.resolve().then(function () {
      var db = self._read(), R = self.R;
      var ids = self._storeIds(db, p.store), dates = R.periodDates(p.period);
      var mine = db.staff.filter(function (x) { return x.store === p.store && x.active; });
      var key = p.store + '|' + p.period, info = self._info(db, p.store, p.period);
      var unknownNames = ['Zさん'];
      if (p.as === 'hope') {
        var hopes = [];
        mine.forEach(function (st, i) {
          dates.forEach(function (d, di) {
            if ((di + i) % 5 === 0) hopes.push({ staffId: st.id, date: d, value: { start: 1140, end: 1740 } });
            else if ((di + i) % 11 === 0) hopes.push({ staffId: st.id, date: d, value: 'x' });
          });
        });
        db.hopes[key] = hopes; info.hopeTab = p.tab;
        db.periods[key] = info; self._write(db);
        return { ok: true, hopes: clone(hopes), unknownNames: unknownNames };
      }
      var added = 0, settings = R.DEFAULT_SETTINGS;
      var list = p.as === 'draft2' ? (db.drafts2 = db.drafts2 || []) : db.drafts;
      mine.forEach(function (st, i) {
        dates.forEach(function (d, di) {
          if ((di + i) % 6 !== 0) return;
          if (list.some(function (s) { return s.staffId === st.id && s.date === d; })) return; // すでにある日は上書きしない
          var ty = settings.types[2], tt = R.typeTimes(ty, st.store, d);
          var s = { staffId: st.id, date: d, start: tt.start, end: tt.end, brk: null, brkManual: false, note: '' };
          list.push(s); added++;
        });
      });
      dates.forEach(function (d) {
        var day = list.filter(function (s) { return ids[s.staffId] && s.date === d; });
        R.placeBreaks(day, settings, p.store);
      });
      if (p.as === 'draft2') info.rev2 += 1; else info.rev += 1;
      db.periods[key] = info;
      self._write(db);
      return { ok: true, added: added, rev: info.rev, rev2: info.rev2, unknownNames: unknownNames };
    });
  };

  // 打刻は試用版では使えない（一覧は確定シフトの予定だけを出す）
  LocalApi.prototype.punchList = function (p) {
    var db = this._read(), ids = this._storeIds(db, p.store);
    var today = todayJst(this.now);
    var finals = (db.finals && db.finals[p.store + '|' + p.period]) || [];
    var days = this.R.periodDates(p.period).filter(function (d) { return d <= today; }).map(function (day) {
      var people = finals.filter(function (s) { return s.date === day && ids[s.staffId]; }).map(function (s) {
        var who = db.staff.filter(function (x) { return x.id === s.staffId; })[0] || { name: s.staffId };
        return { staffId: s.staffId, name: who.name, plan: { start: s.start, end: s.end, brk: s.brk || null }, in: null, out: null, closeout: null,
          attend: null, fix: null, memos: [], act: { state: 'pending', start: null, end: null, src: {}, flags: ['試用版では打刻できません'] } };
      });
      return { day: day, confirmed: finals.length > 0, close: null, people: people };
    });
    return Promise.resolve(clone({ today: today, days: days }));
  };
  ['punchFix', 'punchClose', 'punchNippo'].forEach(function (a) {
    LocalApi.prototype[a] = function () {
      var e = new Error('試用版では打刻の直しや締めはできません。'); e.code = 'bad'; return Promise.reject(e);
    };
  });

  LocalApi.prototype.staffSave = function (p) {
    var self = this;
    return Promise.resolve().then(function () {
      var db = self._read(), byId = {};
      db.staff.forEach(function (s) { byId[s.id] = s; });
      (p.staff || []).forEach(function (s) {
        var row = {
          id: s.id || ('s' + (db.nextStaffId++)), store: s.store === 'sannomiya' ? 'sannomiya' : 'ikebukuro',
          name: String(s.name || '').trim(), sheetName: String(s.sheetName || s.name || '').trim(),
          kind: s.kind === 'monthly' ? 'monthly' : 'part', allowOvertime: !!s.allowOvertime,
          order: Number(s.order) || 0, active: s.active !== false
        };
        byId[row.id] = row;
      });
      db.staff = Object.keys(byId).map(function (k) { return byId[k]; });
      self._write(db);
      return { ok: true, staff: clone(db.staff) };
    });
  };

  return { RemoteApi: RemoteApi, PunchApi: PunchApi, LocalApi: LocalApi, mergeSettings: mergeSettings, todayJst: todayJst, defaultPeriod: defaultPeriod, DB_KEY: DB_KEY };
});
