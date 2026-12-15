// A stand-in Dremio REST API on a local port: sign-in, SQL jobs, results
// pages, cancel and the catalog, for Dremio Software (/api/v3) and Dremio
// Cloud (/v0/projects/<id>). `answer(sql, context)` gives { schema, rows }
// (rows as raw JSON text of the row objects, so big numbers stay exact),
// { error }, or { wait: true } (runs until cancelled).
const http = require('node:http');

const startFakeDremio = async ({ answer, user = 'dremio', password = 'secret', pat = 'pat-1', catalog = [] }) => {
  const log = { logins: 0, submitted: [], cancels: [], requests: [], authorizations: [] };
  const jobs = new Map();
  const tokens = new Set();
  let next = 0;
  const send = (response, status, body) => {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(text);
  };
  const server = http.createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const url = new URL(request.url, 'http://x');
      log.requests.push(`${request.method} ${url.pathname}${url.search}`);
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null;
      if (url.pathname === '/apiv2/login') {
        log.logins += 1;
        if (body.userName !== user || body.password !== password) {
          send(response, 401, { errorMessage: `Login failed: Invalid username or password, user ${body.userName}` });
          return;
        }
        const token = `tok${log.logins}`;
        tokens.add(token);
        send(response, 200, { token, userName: user });
        return;
      }
      const authorization = request.headers.authorization || '';
      log.authorizations.push(authorization);
      const signedIn =
        (authorization.startsWith('_dremio') && tokens.has(authorization.slice(7))) || authorization === `Bearer ${pat}`;
      if (!signedIn) {
        send(response, 401, '');
        return;
      }
      const path = url.pathname.replace(/^\/api\/v3|^\/v0\/projects\/[^/]+/, '');
      if (path === '/sql' && request.method === 'POST') {
        next += 1;
        const id = `job-${next}`;
        log.submitted.push({ sql: body.sql, context: body.context, path: url.pathname });
        jobs.set(id, { ...answer(body.sql, body.context), polls: 0 });
        send(response, 200, { id });
        return;
      }
      const jobMatch = /^\/job\/([^/]+)(\/results|\/cancel)?$/.exec(path);
      if (jobMatch) {
        const job = jobs.get(jobMatch[1]);
        if (jobMatch[2] === '/cancel') {
          log.cancels.push(jobMatch[1]);
          job.cancelled = true;
          send(response, 200, {});
          return;
        }
        if (jobMatch[2] === '/results') {
          const offset = Number(url.searchParams.get('offset'));
          const limit = Number(url.searchParams.get('limit'));
          if (limit > 500) {
            send(response, 400, { errorMessage: 'limit must be at most 500' });
            return;
          }
          const rows = (job.rows || []).slice(offset, offset + limit);
          send(response, 200, `{"rowCount":${(job.rows || []).length},"schema":${JSON.stringify(job.schema || [])},"rows":[${rows.join(',')}]}`);
          return;
        }
        job.polls += 1;
        let jobState = 'COMPLETED';
        if (job.cancelled) jobState = 'CANCELED';
        else if (job.wait || job.polls < 2) jobState = 'RUNNING';
        else if (job.error) jobState = 'FAILED';
        send(response, 200, {
          jobState,
          rowCount: job.rowCount !== undefined ? job.rowCount : (job.rows || []).length,
          errorMessage: job.error,
          cancellationReason: job.cancelled ? `Query cancelled by user '${user}'` : undefined,
        });
        return;
      }
      if (path === '/catalog') {
        send(response, 200, { data: catalog });
        return;
      }
      send(response, 404, { errorMessage: 'HTTP 404 Not Found' });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    log,
    tokens,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
};

module.exports = { startFakeDremio };
