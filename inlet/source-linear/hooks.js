'use strict';
// Code the Linear config cannot say on its own. Linear's GraphQL API can
// answer with an `errors` list and HTTP 200 (a query problem, a field the key
// may not read), so the streams read their records through linearData, which
// turns such an answer into an error instead of an empty page.

const linearData = (response) => {
  const errors = response && Array.isArray(response.errors) ? response.errors : [];
  if (errors.length) {
    const error = new Error(`Linear answered: ${errors.map((e) => `${e.message || 'error'}${e.extensions && e.extensions.code ? ` (${e.extensions.code})` : ''}`).join('; ')}`);
    if (errors.some((e) => e.extensions && ['AUTHENTICATION_ERROR', 'FORBIDDEN'].includes(e.extensions.code))) error.failureType = 'config_error';
    throw error;
  }
  return (response && response.data) || {};
};

module.exports = { linearData };
