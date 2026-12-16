// What vendor/mongodb.js exports: the official MongoDB Node.js driver
// (MongoClient, and the BSON types and EJSON it re-exports). All plain
// JavaScript; the optional native add-ons (kerberos, snappy, zstd, client
// side encryption, AWS and GCP credential helpers, socks) are left out.
module.exports = require('mongodb');
