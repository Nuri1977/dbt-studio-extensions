// What vendor/ydb.js exports: the YDB Node.js SDK (ydb-sdk): the Driver
// with its query, scheme and table clients, the auth services and the
// Context used to cancel a running query. All plain JavaScript (gRPC
// through @grpc/grpc-js).
// makeDefaultSslCredentials (the system CAs plus the CAs ydb-sdk ships) is
// not in ydb-sdk's package exports, so it is taken from its file. The
// extension needs it for a sign-in with a user and password over TLS
// without a CA file of its own.
module.exports = {
  ...require('ydb-sdk'),
  makeDefaultSslCredentials: require('./node_modules/ydb-sdk/build/cjs/src/utils/ssl-credentials.js').makeDefaultSslCredentials,
};
