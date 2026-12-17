// What vendor/flight.js exports: the gRPC client of @grpc/grpc-js (plain
// JavaScript, HTTP/2 over Node's own http2 and tls) and the Arrow IPC reader
// of apache-arrow, which turns Flight's record batches into rows. The Flight
// and Flight SQL messages themselves are small protobufs written by
// ../flight.js, so no .proto files and no protobuf library are bundled.
const grpc = require('@grpc/grpc-js');
const arrow = require('apache-arrow');

module.exports = {
  grpc: {
    Client: grpc.Client,
    Metadata: grpc.Metadata,
    credentials: grpc.credentials,
    status: grpc.status,
  },
  arrow: {
    Message: arrow.Message,
    MessageHeader: arrow.MessageHeader,
    tableFromIPC: arrow.tableFromIPC,
    Type: arrow.Type,
    TimeUnit: arrow.TimeUnit,
    DateUnit: arrow.DateUnit,
    IntervalUnit: arrow.IntervalUnit,
    bigNumToBigInt: arrow.util.bigNumToBigInt,
  },
};
