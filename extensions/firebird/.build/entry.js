// What vendor/node-firebird.js exports: node-firebird, a pure-JavaScript
// client for Firebird's wire protocol (SRP authentication, wire encryption,
// op_cancel). Its optional native (libfbclient) and WebAssembly backends are
// not used by the extension and their packages are left out of the bundle.
module.exports = require('node-firebird');
