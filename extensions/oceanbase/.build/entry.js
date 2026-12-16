// What vendor/mysql2.js exports: mysql2's callback API (pure JavaScript).
// The promise wrapper is not used: the extension needs the connection's
// threadId and its own error handling, which the callback API gives directly.
module.exports = require('mysql2');
