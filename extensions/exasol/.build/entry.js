// What vendor/ws.js exports: the WebSocket client of `ws` (pure JavaScript).
// Studio runs extension main code in Electron 31 (Node 20), which has no
// stable global WebSocket, and Node's own one cannot take TLS options
// (a self-signed certificate) anyway.
module.exports = require('ws');
