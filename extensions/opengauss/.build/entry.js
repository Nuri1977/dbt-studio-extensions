// What vendor/pg.js exports: node-postgres (pure JavaScript; pg-native is not
// bundled), with the openGauss authentication hooks build.mjs adds.
module.exports = require('pg');
