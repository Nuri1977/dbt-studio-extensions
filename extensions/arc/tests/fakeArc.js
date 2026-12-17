// A stand-in for an Arc server: just enough of the query, databases,
// measurements and schema endpoints for the tests.
const http = require('node:http');

const start = async (handlers = {}) => {
  const seen = [];
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8');
      const entry = { method: request.method, url: request.url, headers: request.headers, body: text ? JSON.parse(text) : null };
      seen.push(entry);
      const reply = (status, body) => {
        response.writeHead(status, { 'Content-Type': 'application/json' });
        response.end(typeof body === 'string' ? body : JSON.stringify(body));
      };
      const handler = handlers[`${request.method} ${request.url}`];
      if (handler) handler(entry, reply, response);
      else reply(404, 'Cannot GET ' + request.url);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    conn: { host: '127.0.0.1', port: server.address().port, token: 't0k' },
    seen,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
};

// Arc's answer to POST /api/v1/query.
const answer = (columns, data) => ({ success: true, columns, data, row_count: data.length, execution_time_ms: 1, timestamp: '2026-12-17T00:00:00Z' });

module.exports = { start, answer };
