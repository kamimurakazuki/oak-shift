'use strict';
// Apps Script の最小の偽物（メモリ上のシート）。
// 本物の Sheets と同じく、'@' にしていないセルへ 'YYYY-M-D' の文字列を書くと日付に変える（日付化け再現用）。

function pad(n) { return (n < 10 ? '0' : '') + n; }

function Sheet(name) {
  this.name = name; this.data = []; this.fmt = {}; this.maxRows = 1000;
}
Sheet.prototype.getName = function () { return this.name; };
Sheet.prototype.getMaxRows = function () { return this.maxRows; };
Sheet.prototype.insertRowsAfter = function (pos, n) { this.maxRows += n; };
Sheet.prototype.getLastRow = function () {
  for (var i = this.data.length - 1; i >= 0; i--) {
    if ((this.data[i] || []).some(function (v) { return v !== '' && v !== undefined && v !== null; })) return i + 1;
  }
  return 0;
};
Sheet.prototype.getLastColumn = function () {
  var m = 0; this.data.forEach(function (r) { (r || []).forEach(function (v, j) { if (v !== '' && v !== undefined && v !== null) m = Math.max(m, j + 1); }); });
  return m;
};
Sheet.prototype.getRange = function (r, c, nr, nc) { return new Range(this, r, c, nr || 1, nc || 1); };
Sheet.prototype.getDataRange = function () { return new Range(this, 1, 1, Math.max(this.getLastRow(), 1), Math.max(this.getLastColumn(), 1)); };
Sheet.prototype.appendRow = function (arr) { var r = this.getLastRow() + 1; this.getRange(r, 1, 1, arr.length).setValues([arr]); };
Sheet.prototype.deleteRows = function (pos, n) { this.data.splice(pos - 1, n); };

function Range(sh, r, c, nr, nc) { this.sh = sh; this.r = r; this.c = c; this.nr = nr; this.nc = nc; }
Range.prototype._check = function () {
  if (this.r < 1 || this.c < 1 || this.r + this.nr - 1 > this.sh.maxRows) throw new Error('range out of bounds');
};
Range.prototype.getValues = function () {
  var out = [];
  for (var i = 0; i < this.nr; i++) {
    var row = [];
    for (var j = 0; j < this.nc; j++) {
      var v = (this.sh.data[this.r - 1 + i] || [])[this.c - 1 + j];
      row.push(v === undefined || v === null ? '' : v);
    }
    out.push(row);
  }
  return out;
};
Range.prototype.getDisplayValues = function () {
  var sh = this.sh, r0 = this.r, c0 = this.c;
  if (sh.displayFn) return this.getValues().map(function (row, i) { return row.map(function (v, j) { return sh.displayFn(v, r0 + i, c0 + j); }); });
  return this.getValues().map(function (row) {
    return row.map(function (v) {
      if (Object.prototype.toString.call(v) === '[object Date]') return v.getFullYear() + '/' + pad(v.getMonth() + 1) + '/' + pad(v.getDate());
      return String(v);
    });
  });
};
Range.prototype.setValues = function (vals) {
  this._check();
  if (vals.length !== this.nr || vals.some(function (r) { return r.length !== this.nc; }, this)) throw new Error('size mismatch');
  for (var i = 0; i < this.nr; i++) {
    var row = this.sh.data[this.r - 1 + i] || (this.sh.data[this.r - 1 + i] = []);
    for (var j = 0; j < this.nc; j++) {
      var v = vals[i][j];
      var key = (this.r + i) + ',' + (this.c + j);
      if (typeof v === 'string' && !this.sh.fmt[key] && /^\d{4}-\d{1,2}-\d{1,2}$/.test(v)) {
        var p = v.split('-'); v = new Date(+p[0], +p[1] - 1, +p[2]);
      }
      row[this.c - 1 + j] = v;
    }
  }
  return this;
};
Range.prototype.setValue = function (v) { return this.setValues([[v]]); };
Range.prototype.getDisplayValue = function () { return this.getDisplayValues()[0][0]; };
// 入力の決まり（sh.dvFn(row, col) が返す。無ければ null）
Range.prototype.getDataValidation = function () { return this.sh.dvFn ? this.sh.dvFn(this.r, this.c) : null; };
Range.prototype.getValue = function () { return this.getValues()[0][0]; };
Range.prototype.setNumberFormat = function (f) {
  this._check();
  for (var i = 0; i < this.nr; i++) for (var j = 0; j < this.nc; j++) this.sh.fmt[(this.r + i) + ',' + (this.c + j)] = (f === '@');
  return this;
};
Range.prototype.clearContent = function () {
  for (var i = 0; i < this.nr; i++) {
    var row = this.sh.data[this.r - 1 + i];
    if (row) for (var j = 0; j < this.nc; j++) row[this.c - 1 + j] = '';
  }
  return this;
};

function Book() { this.sheets = []; }
Book.prototype.getSheetByName = function (n) { return this.sheets.filter(function (s) { return s.name === n; })[0] || null; };
Book.prototype.insertSheet = function (n) { var s = new Sheet(n); this.sheets.push(s); return s; };
Book.prototype.getSheets = function () { return this.sheets.slice(); };

function make() {
  var active = new Book(), external = {}, props = {};
  var sandbox = {
    console: { log: function () {}, error: function () {} },
    SpreadsheetApp: {
      getActiveSpreadsheet: function () { return active; },
      openById: function (id) { if (!external[id]) throw new Error('No item with the given ID ' + id); return external[id]; },
      flush: function () {}
    },
    PropertiesService: {
      getScriptProperties: function () {
        return {
          getProperty: function (k) { return Object.prototype.hasOwnProperty.call(props, k) ? props[k] : null; },
          setProperty: function (k, v) { props[k] = String(v); }
        };
      }
    },
    LockService: { getScriptLock: function () { return { waitLock: function () {}, releaseLock: function () {} }; } },
    ContentService: {
      MimeType: { JSON: 'JSON' },
      createTextOutput: function (s) { return { text: s, setMimeType: function () { return this; }, getContent: function () { return this.text; } }; }
    },
    Utilities: {
      formatDate: function (d, tz, f) {
        var y = d.getFullYear(), m = d.getMonth() + 1, day = d.getDate();
        if (f === 'yyyy-MM-dd') return y + '-' + pad(m) + '-' + pad(day);
        if (f === 'yyyy-MM-d') return y + '-' + pad(m) + '-' + day;
        throw new Error('unsupported format ' + f);
      },
      getUuid: function () { return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function () { return Math.floor(Math.random() * 16).toString(16); }); }
    }
  };
  return { sandbox: sandbox, active: active, external: external, props: props, Book: Book };
}

module.exports = { make: make };
