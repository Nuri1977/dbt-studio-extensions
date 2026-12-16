// What vendor/redis.js exports: the client of node-redis (@redis/client,
// the core of the official `redis` package): createClient, the RESP type
// codes for typeMapping, and the error classes. The module commands of the
// `redis` package (@redis/json, search, bloom, time-series) are not needed:
// the extension sends every command as typed, with sendCommand.
const client = require('@redis/client');

module.exports = {
  createClient: client.createClient,
  RESP_TYPES: client.RESP_TYPES,
  ErrorReply: client.ErrorReply,
  SimpleError: client.SimpleError,
  BlobError: client.BlobError,
  VerbatimString: client.VerbatimString,
};
