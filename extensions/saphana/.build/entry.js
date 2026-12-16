// What vendor/hdb.js exports: SAP's hdb driver (pure JavaScript), with its
// createClient. The optional LZ4 compression package (WebAssembly) is left
// out of the bundle: hdb then simply does not offer compression to the server.
module.exports = require('hdb');
