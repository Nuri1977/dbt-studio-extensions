'use strict';
// Code the Wrike config cannot say on its own.
//
// commentWindow: Wrike's GET /comments takes a createdDate range of at most
// 7 days and answers at most 1,000 comments (its limit), with no next page.
// A window that comes back with 1,000 comments may have lost some, so the
// sync stops with an error that says to shorten the windows, instead of
// keeping a part of them without a word. It is called from the stream's
// record filter and keeps every record of a window under the limit.

const LIMIT = 1000;

const day = (t) => (t ? String(t).slice(0, 10) : 'the beginning');

const commentWindow = (count, start, end) => {
  if (Number(count) >= LIMIT) {
    const error = new Error(`Wrike answered ${count} comments, its most for one request, for ${day(start)} to ${day(end)}, so some may be missing. Lower "Days per comment request" in the source's settings and sync again.`);
    error.failureType = 'config_error';
    throw error;
  }
  return true;
};

module.exports = { commentWindow };
