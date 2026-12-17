// A stand-in HeavyDB server for the unit tests: an HTTP server on a free
// local port that answers Thrift JSON with the generated HeavyDB processor
// (from the bundled vendor file), the way HeavyDB's HTTP port does. Each
// test gives it a handler: an object with the service methods it needs
// (connect, sql_execute, ...). Throw `fail(message)` for a server error.
const http = require('node:http');
const heavy = require('../vendor/heavyai-thrift.js');

const fail = (message) => new heavy.TDBException({ error_msg: message });

const start = async (handler) => {
  const calls = [];
  // The processor calls a method with a callback when the method does not
  // take exactly the call's arguments; the wrapper always takes that path
  // (it never matches), so handlers may be async and take any arguments.
  const recording = new Proxy(handler, {
    get: (target, name) => {
      const method = target[name];
      if (typeof method !== 'function') return method;
      const wrapped = (...args) => {
        const callback = args.pop();
        calls.push({ method: name, args });
        Promise.resolve()
          .then(() => method.apply(target, args))
          .then(
            (value) => callback(null, value),
            (error) => callback(error),
          );
      };
      Object.defineProperty(wrapped, 'length', { value: 99 });
      return wrapped;
    },
  });
  const processor = new heavy.Processor(recording);
  const requests = [];
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      requests.push({ url: request.url, headers: request.headers });
      const body = Buffer.concat(chunks);
      if (handler.raw) {
        handler.raw(request, response, body);
        return;
      }
      const output = new heavy.TBufferedTransport(undefined, (buffer) => {
        response.writeHead(200, { 'Content-Type': 'application/vnd.apache.thrift.json' });
        response.end(buffer);
      });
      heavy.TBufferedTransport.receiver((transport) => {
        processor.process(new heavy.TJSONProtocol(transport), new heavy.TJSONProtocol(output));
      })(body);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    port,
    calls,
    requests,
    methods: () => calls.map((call) => call.method),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
};

// A TColumnType for a row descriptor.
const col = (name, type, extra = {}) => ({
  col_name: name,
  col_type: { type, encoding: 0, nullable: true, is_array: false, precision: 0, scale: 0, comp_param: 0, size: -1, ...extra },
});

// A columnar TQueryResult: `descs` from col(), `columns` as TColumn data.
const result = (descs, columns) => ({ row_set: { row_desc: descs, rows: [], columns, is_columnar: true }, success: true, query_type: 1 });

module.exports = { start, fail, col, result };
