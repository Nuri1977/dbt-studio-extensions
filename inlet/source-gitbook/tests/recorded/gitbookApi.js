'use strict';
// Recorded GitBook API (v1) for the tests, written by hand in the shape of
// GitBook's API reference (gitbook.com/docs/developers); NOT captured from a
// real account. Every name in it is made up.
//
// Bearer token on https://api.gitbook.com/v1. Lists answer
// { items, next: { page } } (no next on the last page) and take limit and
// page. Errors are { error: { code, message } }; one 429.

const ORIGIN = 'https://api.gitbook.com';
const TOKEN = 'gb_api_recorded';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createGitbookApi = () => {
  let calls = 0;
  const T0 = Date.now() - 30 * 24 * HOUR;
  const orgs = [{ id: 'org1', title: 'Acme Docs', type: 'business', urls: { app: 'https://app.gitbook.com/o/org1' }, createdAt: iso(T0) }];
  const spaces = Array.from({ length: 3 }, (_, k) => ({ id: `sp${k}`, title: `Guide ${k}`, emoji: '', visibility: k ? 'public' : 'private', parent: k === 2 ? 'col1' : null, urls: { app: `https://app.gitbook.com/s/sp${k}`, published: k ? `https://docs.acme.example/g${k}` : undefined }, createdAt: iso(T0), updatedAt: iso(T0 + k * HOUR) }));
  const collections = [{ id: 'col1', title: 'Internal', description: 'Team docs', parent: null, urls: { app: 'https://app.gitbook.com/o/org1/c/col1' } }];
  const members = Array.from({ length: 6 }, (_, k) => ({ id: `u${k}`, role: k ? 'edit' : 'admin', joinedAt: iso(T0), user: { id: `u${k}`, displayName: `Kim ${k}`, email: `kim${k}@acme.example` } }));
  const changes = { sp0: [], sp1: [], sp2: [] };
  const addChange = (space, k) => changes[space].push({ id: `cr_${space}_${k}`, number: k + 1, subject: `Fix typo ${k}`, status: k % 3 ? 'merged' : 'open', createdBy: { id: 'u1' }, createdAt: iso(T0 + k * HOUR), updatedAt: iso(T0 + k * HOUR), mergedAt: k % 3 ? iso(T0 + k * HOUR) : null });
  for (let k = 0; k < 120; k += 1) addChange('sp0', k);
  addChange('sp1', 0);
  const page = (req, rows) => {
    const limit = Math.min(Number(req.query.get('limit') || 50), 100);
    const at = Number(req.query.get('page') ? req.query.get('page').slice(1) : 0);
    const more = at + limit < rows.length;
    return { json: { items: rows.slice(at, at + limit), ...(more ? { next: { page: `p${at + limit}` } } : {}), count: rows.length } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { error: { code: 401, message: 'Invalid access token' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { error: { code: 429, message: 'Rate limit exceeded' } } };
    if (req.path === '/v1/user') return { json: { id: 'u0', displayName: 'Kim 0' } };
    if (req.path === '/v1/orgs') return page(req, orgs);
    const o = /^\/v1\/orgs\/org1\/(spaces|collections|members)$/.exec(req.path);
    if (o) return page(req, { spaces, collections, members }[o[1]]);
    const s = /^\/v1\/spaces\/([^/]+)\/change-requests$/.exec(req.path);
    if (s && changes[s[1]]) return page(req, changes[s[1]]);
    return { status: 404, json: { error: { code: 404, message: 'Not found' } } };
  };
  return { token: TOKEN, handler, advance: () => addChange('sp2', 0) };
};

module.exports = { createGitbookApi, ORIGIN };
