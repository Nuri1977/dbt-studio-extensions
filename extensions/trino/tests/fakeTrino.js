// A stand-in for a Trino coordinator: the client protocol (POST
// /v1/statement, GET nextUri, DELETE nextUri), enough of it to test the
// extension without a real cluster. Each statement's answer is decided by
// `respond(sql, request)`, which returns a list of pages; the first page is
// the answer to the POST, each next one to a GET of the previous nextUri.
const http = require('node:http');
const https = require('node:https');

const start = ({ respond, tls, onRequest } = {}) =>
  new Promise((resolve) => {
    const log = [];
    const queries = new Map();
    let next = 0;

    const handler = (req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', async () => {
        const body = Buffer.concat(chunks).toString('utf8');
        const entry = { method: req.method, url: req.url, headers: req.headers, body };
        log.push(entry);
        const base = `${tls ? 'https' : 'http'}://127.0.0.1:${server.address().port}`;
        const reply = (status, payload, headers = {}) => {
          res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
          res.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
        };
        if (onRequest) {
          const handled = await onRequest(entry, reply, base);
          if (handled) return;
        }
        if (req.method === 'POST' && req.url === '/v1/statement') {
          const pages = respond(body, entry);
          if (pages && pages.status) {
            reply(pages.status, pages.body || '', pages.headers);
            return;
          }
          const id = `q${(next += 1)}`;
          queries.set(id, { pages, at: 0, cancelled: false });
          const send = (index) => {
            const page = { id, ...pages[index] };
            if (index < pages.length - 1) page.nextUri = `${base}/v1/statement/executing/${id}/${index + 1}`;
            return page;
          };
          queries.get(id).send = send;
          reply(200, send(0));
          return;
        }
        const match = /^\/v1\/statement\/executing\/(q\d+)\/(\d+)$/.exec(req.url);
        if (match && queries.has(match[1])) {
          const query = queries.get(match[1]);
          if (req.method === 'DELETE') {
            query.cancelled = true;
            res.writeHead(204);
            res.end();
            return;
          }
          const index = Number(match[2]);
          const page = query.pages[index];
          if (page && page.httpStatus) {
            // A transient answer once, then the page itself.
            const { httpStatus, httpHeaders, ...rest } = page;
            query.pages[index] = rest;
            reply(httpStatus, '', httpHeaders);
            return;
          }
          if (page && page.hold) {
            // Never finishes until cancelled.
            setTimeout(() => reply(200, query.send(Math.min(index, query.pages.length - 1))), 30);
            return;
          }
          reply(200, query.send(index));
          return;
        }
        reply(404, { message: 'not found' });
      });
    };

    const server = tls ? https.createServer(tls, handler) : http.createServer(handler);
    server.listen(0, '127.0.0.1', () =>
      resolve({
        port: server.address().port,
        log,
        queries,
        close: () => new Promise((done) => server.close(done)),
      }),
    );
  });

module.exports = { start };
