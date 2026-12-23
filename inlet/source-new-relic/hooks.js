'use strict';
// Code the New Relic config cannot say on its own. NerdGraph, New Relic's
// GraphQL API, answers many errors with HTTP 200 and an `errors` list beside
// (or instead of) `data`, so the streams read their records through nrData,
// which turns such an answer into an error instead of an empty page. The
// other hooks shape values: NerdGraph's issue and incident times are epoch
// milliseconds, sometimes sent as text (nrTime); an issue's title and
// description are lists of text, an incident's plain text (nrText); entity
// tags are a list of { key, values } (nrTags); and a domain's users sit two
// lists deep in the answer (nrDomainUsers).

const ACCESS = ['UNAUTHORIZED', 'UNAUTHENTICATED', 'FORBIDDEN', 'ACCESS_DENIED'];

const nrData = (response) => {
  const errors = response && Array.isArray(response.errors) ? response.errors : [];
  if (errors.length) {
    const classOf = (e) => (e && e.extensions && (e.extensions.errorClass || e.extensions.code)) || null;
    const text = errors.map((e) => `${(e && e.message) || 'error'}${classOf(e) ? ` (${classOf(e)})` : ''}`).join('; ');
    const error = new Error(`New Relic answered: ${text}`);
    if (errors.some((e) => ACCESS.includes(classOf(e)) || /api key|api-key|not authorized|access denied|opt in/i.test((e && e.message) || ''))) error.failureType = 'config_error';
    throw error;
  }
  return (response && response.data) || {};
};

// Epoch milliseconds (a number, or the same as text) as a number; ISO text as it is.
const nrTime = (value) => {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number(value.trim());
  return value;
};

// A list of text joined with "; ", or the text itself.
const nrText = (value) => {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) {
    const parts = value.filter((v) => v !== null && v !== undefined && v !== '').map(String);
    return parts.length ? parts.join('; ') : null;
  }
  return String(value);
};

// [{ key, values: [...] }] as { key: value } (one value) or { key: [values] }.
const nrTags = (tags) => {
  if (!Array.isArray(tags)) return null;
  const out = {};
  for (const t of tags) {
    if (!t || typeof t.key !== 'string') continue; // eslint-disable-line no-continue
    const values = Array.isArray(t.values) ? t.values : [];
    out[t.key] = values.length === 1 ? values[0] : values;
  }
  return out;
};

// The users page of the one authentication domain asked for.
const nrDomainUsers = (response) => {
  const data = nrData(response);
  const domains = (((data.actor || {}).organization || {}).userManagement || {}).authenticationDomains;
  const domain = domains && Array.isArray(domains.authenticationDomains) ? domains.authenticationDomains[0] : null;
  return (domain && domain.users) || { users: [], nextCursor: null };
};

module.exports = { nrData, nrTime, nrText, nrTags, nrDomainUsers };
