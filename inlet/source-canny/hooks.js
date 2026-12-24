'use strict';
// Code the Canny config cannot say on its own.
//
// Every Canny API call is a POST with the secret key in its JSON body
// (apiKey). The newer list calls page with a cursor that the last answer
// gave; the first call has none, and the cursor is left out of its body
// rather than sent as null. Written from Canny's own API reference
// (developers.canny.io/api-reference).

// The body of a cursor-paged list call (comments, status changes, users,
// companies): the key, the page size and, after the first page, the cursor.
const cursorBody = (apiKey, limit, cursor) => {
  const body = { apiKey, limit: Number(limit) };
  if (cursor !== null && cursor !== undefined && cursor !== '') body.cursor = String(cursor);
  return body;
};

module.exports = { cursorBody };
