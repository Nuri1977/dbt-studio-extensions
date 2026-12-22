'use strict';
// Code the Braintree config cannot say on its own.
//
// btData: Braintree's GraphQL API answers most errors with HTTP 200 and an
// `errors` list (a query problem, a key without the right role), so the
// streams read their records through btData, which turns such an answer into
// an error instead of an empty page. Errors of the classes AUTHENTICATION
// and AUTHORIZATION are settings problems.
//
// latestDate: the newest effectiveDate of a dispute's status history (the
// day of its last status change), the cursor of the disputes stream.

const SETTINGS_CLASSES = ['AUTHENTICATION', 'AUTHORIZATION', 'NOT_FOUND'];

const btData = (response) => {
  const errors = response && Array.isArray(response.errors) ? response.errors : [];
  if (errors.length) {
    const error = new Error(`Braintree answered: ${errors.map((e) => `${e.message || 'error'}${e.extensions && e.extensions.errorClass ? ` (${e.extensions.errorClass})` : ''}`).join('; ')}`);
    if (errors.some((e) => e.extensions && SETTINGS_CLASSES.includes(e.extensions.errorClass))) error.failureType = 'config_error';
    throw error;
  }
  return (response && response.data) || {};
};

const latestDate = (history, fallback) => {
  const days = (Array.isArray(history) ? history : []).map((e) => e && e.effectiveDate).filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}/.test(d));
  if (!days.length) return fallback ?? null;
  return days.reduce((a, b) => (b > a ? b : a)).slice(0, 10);
};

module.exports = { btData, latestDate };
