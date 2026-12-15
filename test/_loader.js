'use strict';
// gas/*.js を Apps Script と同じように 1 つの場所（vm の global）に読み込む。
// module は定義しない（rules.js の UMD が global の OakRules として登録されるように）。
var fs = require('fs');
var path = require('path');
var vm = require('vm');

function loadGas(extra) {
  var sandbox = Object.assign({ console: { log: function () {}, error: function () {} } }, extra || {});
  var ctx = vm.createContext(sandbox);
  var dir = path.join(__dirname, '..', 'gas');
  fs.readdirSync(dir).filter(function (f) { return /\.js$/.test(f); }).sort().forEach(function (f) {
    vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: 'gas/' + f });
  });
  return ctx;
}

module.exports = { loadGas: loadGas };
