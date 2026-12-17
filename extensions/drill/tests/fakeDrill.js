// A stand-in for a Drillbit's REST API: just enough of /query.json, the
// profiles and the web login for the tests.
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
      const handler =
        handlers[`${request.method} ${request.url}`] || handlers[`${request.method} ${request.url.replace(/\/[^/]*$/, '/*')}`];
      if (handler) handler(entry, reply, response);
      else reply(404, { errorMessage: 'not found' });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    conn: { host: '127.0.0.1', port: server.address().port },
    seen,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
};

// A /query.json answer as Drill writes it.
const result = (columns, metadata, rows, extra = {}) =>
  JSON.stringify({ queryId: 'q-1', columns, metadata, attemptedAutoLimit: 0, rows, queryState: 'COMPLETED', ...extra });

module.exports = { start, result };
