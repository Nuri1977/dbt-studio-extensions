// What the bundle gives the MongoDB source: the MongoClient and BSON types.
const m = require('mongodb');
module.exports = { MongoClient: m.MongoClient, ObjectId: m.ObjectId, Decimal128: m.Decimal128, Long: m.Long, Binary: m.Binary, Timestamp: m.Timestamp };
