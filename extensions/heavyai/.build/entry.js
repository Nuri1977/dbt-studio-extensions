// What vendor/heavyai-thrift.js exports: the HeavyDB service client generated
// from HeavyDB's Thrift IDL (shipped in @heavyai/connector's thrift/ folder),
// Thrift's buffered transport and JSON protocol, and node-int64 for i64
// values. All plain JavaScript; main.js does the HTTP itself. Processor and
// TDBException serve the extension's tests, which answer as a HeavyDB server.
const Heavy = require('@heavyai/connector/thrift/Heavy.js');

module.exports = {
  Client: Heavy.Client,
  Processor: Heavy.Processor,
  TDBException: require('@heavyai/connector/thrift/heavy_types.js').TDBException,
  Thrift: require('thrift/lib/nodejs/lib/thrift/thrift'),
  TBufferedTransport: require('thrift/lib/nodejs/lib/thrift/buffered_transport'),
  TJSONProtocol: require('thrift/lib/nodejs/lib/thrift/json_protocol'),
  Int64: require('node-int64'),
};
