// Test helpers: the Arrow fixtures (tests/fixtures, written by
// make-fixtures.py) and a small stand-in Flight SQL server, a gRPC server
// over node:http2 that answers the calls the client makes from handlers the
// test gives.
const fs = require('node:fs');
const http2 = require('node:http2');
const path = require('node:path');

const flight = require('../flight.js');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name));
const tableOf = (name) => flight.arrow.tableFromIPC(fixture(name));

// An IPC stream split into its messages: { header, body }, as Flight sends
// each in a FlightData.
const messagesOf = (stream) => {
  const messages = [];
  let at = 0;
  while (at + 8 <= stream.length) {
    let length = stream.readInt32LE(at + 4);
    let start = at + 8;
    if (stream.readUInt32LE(at) !== 0xffffffff) {
      length = stream.readInt32LE(at);
      start = at + 4;
    }
    if (length === 0) break;
    const header = stream.subarray(start, start + length);
    const bodyLength = Number(flight.arrow.Message.decode(header).bodyLength);
    const body = stream.subarray(start + length, start + length + bodyLength);
    messages.push({ header, body });
    at = start + length + bodyLength;
  }
  return messages;
};

// FlightData { data_header = 2, data_body = 1000 }.
const flightData = ({ header, body }) => new flight.Writer().bytes(2, header).bytes(1000, body).finish();

// FlightInfo with one endpoint per ticket.
const flightInfo = ({ schema, tickets = [], totalRecords }) => {
  const writer = new flight.Writer().bytes(1, schema);
  tickets.forEach((ticket) => {
    const endpoint = new flight.Writer().bytes(1, new flight.Writer().bytes(1, Buffer.from(ticket)).finish()).finish();
    writer.bytes(3, endpoint);
  });
  return writer.uint(4, totalRecords === undefined ? undefined : BigInt.asUintN(64, BigInt(totalRecords))).finish();
};

// The type name and body of a Flight SQL command in a FlightDescriptor.
const commandOf = (descriptorBytes) => {
  const cmd = flight.decode(descriptorBytes).get(2)[0];
  const any = flight.decode(cmd);
  return {
    name: String(any.get(1)[0]).replace(/^.*\./, ''),
    body: any.get(2) ? flight.decode(any.get(2)[0]) : new Map(),
  };
};
const text = (fields, number) => (fields.get(number) ? String(fields.get(number)[0]) : undefined);

const frameMessage = (message) => {
  const prefix = Buffer.alloc(5);
  prefix.writeUInt32BE(message.length, 1);
  return Buffer.concat([prefix, message]);
};

// The gRPC messages of a request body.
const unframe = (buffer) => {
  const messages = [];
  let at = 0;
  while (at + 5 <= buffer.length) {
    const length = buffer.readUInt32BE(at + 1);
    messages.push(buffer.subarray(at + 5, at + 5 + length));
    at += 5 + length;
  }
  return messages;
};

class GrpcError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

// A stand-in Flight SQL server. `handlers[method]({ messages, headers,
// stream })` answers { headers, messages: [Buffer], delayMs } or throws a
// GrpcError. Every call is recorded in server.calls.
const startServer = async (handlers) => {
  const calls = [];
  const server = http2.createServer();
  server.on('stream', (stream, headers) => {
    const method = String(headers[':path']).split('/').pop();
    const chunks = [];
    stream.on('data', (chunk) => chunks.push(chunk));
    stream.on('end', async () => {
      const messages = unframe(Buffer.concat(chunks));
      const call = { method, headers, messages, cancelled: false };
      calls.push(call);
      stream.on('close', () => {
        if (stream.rstCode) call.cancelled = true;
      });
      const handler = handlers[method];
      try {
        if (!handler) throw new GrpcError(12, `${method} is not implemented`);
        const answer = (await handler(call)) || {};
        if (stream.destroyed) return;
        stream.respond({ ':status': 200, 'content-type': 'application/grpc', ...(answer.headers || {}) }, { waitForTrailers: true });
        for (const message of answer.messages || []) {
          if (answer.delayMs) await new Promise((resolve) => setTimeout(resolve, answer.delayMs));
          if (stream.destroyed) return;
          stream.write(frameMessage(message));
        }
        stream.on('wantTrailers', () => stream.sendTrailers({ 'grpc-status': '0' }));
        stream.end();
      } catch (error) {
        if (stream.destroyed) return;
        const code = error instanceof GrpcError ? error.code : 13;
        stream.respond(
          { ':status': 200, 'content-type': 'application/grpc', 'grpc-status': String(code), 'grpc-message': encodeURIComponent(error.message) },
          { endStream: true },
        );
      }
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    calls,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        // Open sessions keep the server up otherwise.
        setTimeout(resolve, 200).unref();
      }),
  };
};

// Answers a statement with the messages of a fixture, one DoGet per ticket.
const servePlan = (streams) => {
  const byTicket = new Map();
  Object.entries(streams).forEach(([ticket, stream]) => byTicket.set(ticket, messagesOf(stream).map(flightData)));
  return (call) => ({ messages: byTicket.get(String(flight.decode(call.messages[0]).get(1)[0])) || [] });
};

module.exports = { fixture, tableOf, messagesOf, flightData, flightInfo, commandOf, text, startServer, servePlan, GrpcError };
