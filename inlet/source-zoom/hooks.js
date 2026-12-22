'use strict';
// Code the Zoom config cannot say on its own. Zoom lists cloud recordings
// one user at a time, and for at most one month per request (from and to are
// days), so the recordings stream is read here: every active user, and for
// each the months from where the read starts to today, page by page. The
// requests go out the config's way (its address, sign-in and retries).

const DAY = 86400000;
const WINDOW_DAYS = 30;
const day = (ms) => new Date(ms).toISOString().slice(0, 10);

// Every page of a list: { path, query } and the list's key in the answer.
async function* pages(send, path, query, key) {
  let token = null;
  for (;;) {
    const res = await send({ path, query: { ...query, page_size: 300, ...(token ? { next_page_token: token } : {}) } }); // eslint-disable-line no-await-in-loop
    const body = res.body || {};
    for (const item of body[key] || []) yield item;
    if (!body.next_page_token || body.next_page_token === token) return;
    token = body.next_page_token;
  }
}

async function* readRecordings({ start, send, signal }) {
  const from = start ? Date.parse(start) : Date.now() - 180 * DAY;
  const until = Date.now();
  for await (const user of pages(send, '/users', { status: 'active' }, 'users')) {
    for (let a = Date.UTC(new Date(from).getUTCFullYear(), new Date(from).getUTCMonth(), new Date(from).getUTCDate()); a <= until; a += WINDOW_DAYS * DAY) {
      if (signal && signal.aborted) return;
      const b = Math.min(a + (WINDOW_DAYS - 1) * DAY, until);
      for await (const meeting of pages(send, `/users/${encodeURIComponent(user.id)}/recordings`, { from: day(a), to: day(b) }, 'meetings')) yield meeting;
    }
  }
}

module.exports = { readRecordings, WINDOW_DAYS };
