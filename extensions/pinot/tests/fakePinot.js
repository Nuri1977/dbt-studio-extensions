// A stand-in for a Pinot Broker and Controller: just enough of the query
// API, the cancel API and the table and schema APIs for the tests.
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
      const handler = handlers[`${request.method} ${request.url.replace(/\/[^/]*$/, '/*')}`] || handlers[`${request.method} ${request.url}`];
      if (handler) handler(entry, reply, response);
      else reply(404, { error: 'not found' });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    conn: { host: '127.0.0.1', port: server.address().port },
    seen,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
};

module.exports = { start };
