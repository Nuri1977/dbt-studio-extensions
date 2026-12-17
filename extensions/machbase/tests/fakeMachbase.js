// A stand-in for Machbase Neo's HTTP API: just enough of the web login,
// /web/api/query and /db/query for the tests.
const http = require('node:http');

const start = async (handlers = {}) => {
  const seen = [];
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      let body = text || null;
      if (text && /json/.test(String(request.headers['content-type']))) body = JSON.parse(text);
      const entry = { method: request.method, url: request.url, headers: request.headers, body };
      seen.push(entry);
      const reply = (status, payload, headers = {}) => {
        response.writeHead(status, { 'Content-Type': 'application/json', ...headers });
        response.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
      };
      const handler = handlers[`${request.method} ${request.url}`];
      if (handler) handler(entry, reply, response);
      else reply(404, { success: false, reason: 'not found' });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    conn: { host: '127.0.0.1', port: server.address().port },
    seen,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
};

// A query answer as Machbase Neo writes it.
const rows = (columns, types, data) =>
  JSON.stringify({ data: { columns, types, rows: data }, success: true, reason: 'success', elapse: '1ms' });

// The statement without Stop's marker line.
const sqlOf = (entry) => String(entry.body.q).replace(/\n\/\* rosetta-studio:[^*]+\*\/$/, '');

module.exports = { start, rows, sqlOf };
