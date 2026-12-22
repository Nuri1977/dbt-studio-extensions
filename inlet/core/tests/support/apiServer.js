'use strict';
// A local HTTP server that answers like a SaaS app's API, for testing a
// source connector against recorded responses without an account.
//
// startApi(handler) starts it on 127.0.0.1 and a free port. handler gets
// { method, path, query (URLSearchParams), headers, body, text } and returns
// { status = 200, json, text, headers } (or a promise of it). Every request
// is kept in `requests`, so a test can check what the connector sent.
//
// INLET_HTTP_REDIRECT (read by the core's kit.http) sends the API's real
// origin to this server; redirect() sets it for a set of servers.

const http = require('node:http');

const startApi = (handler) =>
  new Promise((resolve, reject) => {
    const requests = [];
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => (raw += c));
      req.on('end', async () => {
        const url = new URL(req.url, 'http://local');
        let body = raw;
        const type = req.headers['content-type'] || '';
        try {
          if (type.includes('json') && raw) body = JSON.parse(raw);
          else if (type.includes('x-www-form-urlencoded')) body = Object.fromEntries(new URLSearchParams(raw));
        } catch (e) {
          /* keep the text */
        }
        const request = { method: req.method, path: url.pathname, query: url.searchParams, headers: req.headers, body, text: raw };
        requests.push(request);
        let out;
        try {
          out = (await handler(request)) || { status: 404, json: { error: 'not found' } };
        } catch (error) {
          out = { status: 500, json: { error: error.message } };
        }
        const status = out.status || 200;
        const payload = out.json !== undefined ? JSON.stringify(out.json) : out.text || '';
        res.writeHead(status, { 'content-type': out.json !== undefined ? 'application/json' : 'text/plain', ...(out.headers || {}) });
        res.end(payload);
      });
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      const origin = `http://127.0.0.1:${port}`;
      resolve({
        origin,
        port,
        requests,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });

// Sends each real origin to a local server: { 'https://api.stripe.com': server }.
const redirect = (map) => {
  const out = {};
  for (const [from, server] of Object.entries(map)) out[from] = typeof server === 'string' ? server : server.origin;
  process.env.INLET_HTTP_REDIRECT = JSON.stringify(out);
  return out;
};

module.exports = { startApi, redirect };
