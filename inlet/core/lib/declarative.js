'use strict';
// The connector engine: runs a source connector that is written as a config
// (a JSON file) instead of code. The config says what the form asks for,
// how to sign in, which requests read each stream, where the records are in
// a response, how to page, how to read only what changed, and what the
// columns are; the engine does the requests, retries, paging, slicing,
// state and rows through the same kit (Source, Stream, http) hand-written
// connectors use. The format is described in ../CONNECTORS.md.
//
// A connector that a config cannot fully say can add code in named hooks:
// functions callable in templates, a custom sign-in, a stream that reads
// itself, or streams found at run time.
//
// Written for Inlet from scratch.

const fs = require('node:fs');
const path = require('node:path');
const expr = require('./expr');
const kitModule = require('./kit');
const http = require('./http');
const { FailureType, valueAt } = require('./protocol');

const FORMAT_VERSION = 1;

// ------------------------------------------------------------- the format

const TOP_KEYS = ['$schema', 'inlet', 'type', 'displayName', 'description', 'icon', 'documentationUrl', 'releaseStage', 'spec', 'assert', 'vars', 'requester', 'check', 'defaults', 'templates', 'streams', 'dynamicStreams'];
const STREAM_KEYS = ['name', 'use', 'description', 'request', 'records', 'columns', 'primaryKey', 'incremental', 'paginate', 'slices', 'dedupe', 'read', 'enabled'];
const REQUEST_KEYS = ['method', 'path', 'url', 'query', 'headers', 'json', 'form', 'body'];
const REQUESTER_KEYS = ['base', 'headers', 'auth', 'error', 'retry', 'timeoutSeconds'];
const PAGINATE = {
  none: [],
  next_url: ['url', 'stop', 'stopOnEmpty', 'keepQuery', 'maxPages'],
  token: ['token', 'stop', 'stopOnEmpty', 'maxPages'],
  offset: ['size', 'stop', 'stopOnEmpty', 'maxPages'],
  page_number: ['size', 'startAt', 'stop', 'stopOnEmpty', 'maxPages'],
  link_header: ['stop', 'stopOnEmpty', 'maxPages'],
};
const SLICES = {
  time_windows: ['from', 'to', 'step'],
  list: ['values'],
  parent: ['stream', 'where'],
};
const AUTH = {
  none: [],
  bearer: ['token'],
  basic: ['username', 'password'],
  header: ['name', 'value'],
  query: ['name', 'value'],
  oauth_refresh: ['tokenUrl', 'clientId', 'clientSecret', 'refreshToken', 'extra'],
  client_credentials: ['tokenUrl', 'clientId', 'clientSecret', 'scope', 'extra', 'sendAs'],
  google_service_account: ['key', 'scopes', 'subject'],
  switch: ['on', 'cases'],
  hook: ['name'],
};
const INCREMENTAL_KEYS = ['cursor', 'start', 'floor', 'lookback', 'filter', 'sorted', 'checkpointEvery'];
const COLUMN_TYPES = ['string', 'integer', 'number', 'boolean', 'timestamp', 'date', 'json'];
const NAME = /^[a-z][a-z0-9_]*$/;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Two stream definitions merged: objects key by key, anything else replaced.
const merge = (base, over) => {
  if (!isObject(base) || !isObject(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = k in base ? merge(base[k], v) : v;
  return out;
};

// A stream as it runs: defaults, then its template, then its own fields.
const expandStream = (definition, stream) => {
  let out = isObject(definition.defaults) ? definition.defaults : {};
  if (stream.use) out = merge(out, (definition.templates || {})[stream.use] || {});
  const { use, ...own } = stream;
  return merge(out, own);
};

const columnOf = (spec) => (typeof spec === 'string' ? { type: spec } : spec || {});

const unknownKeys = (obj, allowed, where, problems) => {
  for (const key of Object.keys(obj || {})) if (!allowed.includes(key)) problems.push(`${where}: unknown key "${key}" (allowed: ${allowed.join(', ')})`);
};

const checkAuth = (auth, where, problems, hooks) => {
  if (!isObject(auth)) return problems.push(`${where} must be an object`);
  if (!AUTH[auth.type]) return problems.push(`${where}.type "${auth.type}" is not one of ${Object.keys(AUTH).join(', ')}`);
  unknownKeys(auth, ['type', ...AUTH[auth.type]], where, problems);
  const needs = { bearer: ['token'], basic: ['username'], header: ['name', 'value'], query: ['name', 'value'], oauth_refresh: ['tokenUrl', 'clientId', 'clientSecret', 'refreshToken'], client_credentials: ['tokenUrl', 'clientId', 'clientSecret'], google_service_account: ['key', 'scopes'], switch: ['on', 'cases'], hook: ['name'] }[auth.type] || [];
  for (const k of needs) if (auth[k] === undefined) problems.push(`${where} (${auth.type}) needs "${k}"`);
  if (auth.type === 'switch' && isObject(auth.cases)) for (const [k, v] of Object.entries(auth.cases)) checkAuth(v, `${where}.cases.${k}`, problems, hooks);
  if (auth.type === 'hook' && hooks && typeof hooks[auth.name] !== 'function') problems.push(`${where}: there is no hook named "${auth.name}"`);
  return problems;
};

// Checks a connector config. Returns a list of problems, each naming where
// it is; empty means it can run. `hooks` is the connector's hook object, if
// it has one.
const validateDefinition = (definition, { hooks } = {}) => {
  const problems = [];
  if (!isObject(definition)) return ['the connector config is not a JSON object'];
  unknownKeys(definition, TOP_KEYS, 'connector', problems);
  if (Number(definition.inlet) !== FORMAT_VERSION) problems.push(`connector: "inlet" must be ${FORMAT_VERSION} (the config format version)`);
  if (!definition.type || !/^source-[a-z0-9-]+$/.test(definition.type)) problems.push('connector: "type" must look like source-name (lowercase letters, digits and dashes)');
  if (!definition.displayName) problems.push('connector: "displayName" is missing');
  if (!isObject(definition.spec) || (definition.spec.type !== 'object' && !definition.spec.properties)) problems.push('connector: "spec" must be the JSON Schema of the form (type object, properties)');
  if (definition.icon !== undefined && !(typeof definition.icon === 'string' || (isObject(definition.icon) && definition.icon.badge))) problems.push('connector: "icon" is a file path, a data: URL or { "badge": "AB", "color": "#123456" }');
  if (definition.assert !== undefined && !Array.isArray(definition.assert)) problems.push('connector: "assert" must be a list of { when, message }');
  for (const [i, rule] of (Array.isArray(definition.assert) ? definition.assert : []).entries()) if (!isObject(rule) || !rule.when || !rule.message) problems.push(`assert[${i}] needs "when" and "message"`);
  if (definition.vars !== undefined && !isObject(definition.vars)) problems.push('connector: "vars" must be an object of name: template');
  const requester = definition.requester;
  if (!isObject(requester)) problems.push('connector: "requester" is missing (base URL, auth, headers)');
  else {
    unknownKeys(requester, REQUESTER_KEYS, 'requester', problems);
    if (!requester.base) problems.push('requester: "base" (the API address) is missing');
    if (requester.auth !== undefined) checkAuth(requester.auth, 'requester.auth', problems, hooks);
  }
  if (definition.check !== undefined) {
    if (!isObject(definition.check)) problems.push('connector: "check" must be an object');
    else {
      unknownKeys(definition.check, ['request', 'errors', 'fail', 'success'], 'check', problems);
      if (definition.check.request) unknownKeys(definition.check.request, REQUEST_KEYS, 'check.request', problems);
    }
  }
  if (definition.dynamicStreams !== undefined && (!hooks || typeof hooks[definition.dynamicStreams] !== 'function')) problems.push(`connector: "dynamicStreams" names the hook "${definition.dynamicStreams}", which the connector does not have`);
  if (!Array.isArray(definition.streams) || (!definition.streams.length && !definition.dynamicStreams)) problems.push('connector: "streams" must be a list with at least one stream');
  const names = new Set();
  for (const [i, raw] of (Array.isArray(definition.streams) ? definition.streams : []).entries()) {
    const where = `stream ${raw && raw.name ? raw.name : `#${i + 1}`}`;
    if (!isObject(raw)) {
      problems.push(`${where} is not an object`);
      continue; // eslint-disable-line no-continue
    }
    if (raw.use && !(definition.templates || {})[raw.use]) problems.push(`${where}: "use" names the template "${raw.use}", which is not in "templates"`);
    problems.push(...validateStream(expandStream(definition, raw), where, names, hooks));
  }
  // Parent streams exist.
  for (const raw of Array.isArray(definition.streams) ? definition.streams : []) {
    if (!isObject(raw)) continue; // eslint-disable-line no-continue
    const s = expandStream(definition, raw);
    if (s.slices && s.slices.type === 'parent' && !names.has(s.slices.stream)) problems.push(`stream ${s.name}: slices.stream "${s.slices.stream}" is not a stream of this connector`);
  }
  // Every template can be parsed (the form's own schema is left alone).
  const { spec, ...rest } = definition;
  problems.push(...expr.checkTemplates(rest, ''));
  return problems;
};

const validateStream = (s, where, names, hooks) => {
  const problems = [];
  unknownKeys(s, STREAM_KEYS, where, problems);
  if (!s.name || !NAME.test(s.name)) problems.push(`${where}: "name" must be lowercase letters, digits and _ (a table name)`);
  else if (names.has(s.name)) problems.push(`${where}: the name is used twice`);
  else names.add(s.name);
  if (s.read !== undefined) {
    if (!hooks || typeof hooks[s.read] !== 'function') problems.push(`${where}: "read" names the hook "${s.read}", which the connector does not have`);
  } else {
    if (!isObject(s.request)) problems.push(`${where}: "request" is missing`);
    else {
      unknownKeys(s.request, REQUEST_KEYS, `${where} request`, problems);
      if (!s.request.path && !s.request.url) problems.push(`${where}: the request needs "path" or "url"`);
    }
    if (s.records === undefined) problems.push(`${where}: "records" (where the records are in a response) is missing`);
    if (isObject(s.records)) {
      unknownKeys(s.records, ['path', 'each', 'where', 'hook'], `${where} records`, problems);
      if (s.records.hook && (!hooks || typeof hooks[s.records.hook] !== 'function')) problems.push(`${where}: records.hook "${s.records.hook}" is not a hook of the connector`);
    }
  }
  if (!isObject(s.columns) || !Object.keys(s.columns).length) problems.push(`${where}: "columns" is missing (name: type)`);
  else {
    for (const [col, raw] of Object.entries(s.columns)) {
      const c = columnOf(raw);
      if (!COLUMN_TYPES.includes(c.type)) problems.push(`${where}: column ${col} has type "${c.type}"; use one of ${COLUMN_TYPES.join(', ')}`);
      unknownKeys(c, ['type', 'value', 'from', 'description'], `${where} column ${col}`, problems);
    }
  }
  const pk = s.primaryKey === undefined ? [] : [].concat(s.primaryKey);
  for (const k of pk) if (isObject(s.columns) && !(k in s.columns)) problems.push(`${where}: the primary key ${k} is not a column`);
  if (s.incremental !== undefined) {
    if (!isObject(s.incremental) || !s.incremental.cursor) problems.push(`${where}: "incremental" needs "cursor" (the column that grows with each change)`);
    else {
      unknownKeys(s.incremental, INCREMENTAL_KEYS, `${where} incremental`, problems);
      if (isObject(s.columns) && !(s.incremental.cursor in s.columns)) problems.push(`${where}: the cursor ${s.incremental.cursor} is not a column`);
    }
  }
  if (s.paginate !== undefined) {
    if (!isObject(s.paginate) || !PAGINATE[s.paginate.type]) problems.push(`${where}: paginate.type must be one of ${Object.keys(PAGINATE).join(', ')}`);
    else {
      unknownKeys(s.paginate, ['type', ...PAGINATE[s.paginate.type]], `${where} paginate`, problems);
      if (s.paginate.type === 'next_url' && !s.paginate.url) problems.push(`${where}: paginate next_url needs "url" (where the next page's link is)`);
      if (s.paginate.type === 'token' && !s.paginate.token) problems.push(`${where}: paginate token needs "token" (where the next page's token is)`);
      if (s.paginate.type === 'offset' && s.paginate.size === undefined) problems.push(`${where}: paginate offset needs "size" (records per page)`);
    }
  }
  if (s.slices !== undefined) {
    if (!isObject(s.slices) || !SLICES[s.slices.type]) problems.push(`${where}: slices.type must be one of ${Object.keys(SLICES).join(', ')}`);
    else {
      unknownKeys(s.slices, ['type', ...SLICES[s.slices.type]], `${where} slices`, problems);
      if (s.slices.type === 'time_windows' && !s.slices.step) problems.push(`${where}: time_windows slices need "step" (like 30d)`);
      if (s.slices.type === 'list' && s.slices.values === undefined) problems.push(`${where}: list slices need "values"`);
      if (s.slices.type === 'parent' && !s.slices.stream) problems.push(`${where}: parent slices need "stream"`);
    }
  }
  return problems;
};

// ------------------------------------------------------------------ rows

const SCHEMA_OF_TYPE = {
  string: { type: ['null', 'string'] },
  integer: { type: ['null', 'integer'] },
  number: { type: ['null', 'number'] },
  boolean: { type: ['null', 'boolean'] },
  timestamp: { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_with_timezone' },
  date: { type: ['null', 'string'], format: 'date' },
  json: { type: ['null', 'object', 'array'], 'x-inlet-type': 'json' },
};

// The JSON Schema of a stream's rows. Key columns are never null.
const schemaOfColumns = (columns, primaryKey = []) => ({
  type: 'object',
  properties: Object.fromEntries(
    Object.entries(columns).map(([name, raw]) => {
      const c = columnOf(raw);
      const base = JSON.parse(JSON.stringify(SCHEMA_OF_TYPE[c.type]));
      if (primaryKey.includes(name)) base.type = base.type.filter((t) => t !== 'null')[0];
      if (c.description) base.description = c.description;
      return [name, base];
    }),
  ),
});

const coerce = (type, v) => {
  if (v === undefined || v === null) return null;
  if (type === 'timestamp' || type === 'date') {
    if (v === '') return null;
    const iso = expr.toIso(v);
    if (iso === null) return v;
    return type === 'date' ? iso.slice(0, 10) : iso;
  }
  return v;
};

// A function record -> row for a stream's columns.
const rowMaker = (columns, fns) => {
  const plan = Object.entries(columns).map(([name, raw]) => {
    const c = columnOf(raw);
    const pathParts = c.from ? String(c.from).split('.') : [name];
    const compiled = c.value !== undefined ? expr.compile(c.value) : null;
    return { name, type: c.type, compiled, pathParts };
  });
  return (record, scope) => {
    const row = {};
    for (const p of plan) {
      const v = p.compiled ? p.compiled({ ...scope, record }, fns) : valueAt(record, p.pathParts);
      row[p.name] = coerce(p.type, v);
    }
    return row;
  };
};

// Compares two cursor values: as times when both read as times.
const compareCursorValues = (a, b) => {
  const x = typeof a === 'string' && !/^-?\d+(\.\d+)?$/.test(a) ? expr.toTime(a) : null;
  const y = typeof b === 'string' && !/^-?\d+(\.\d+)?$/.test(b) ? expr.toTime(b) : null;
  if (x !== null && y !== null) return x < y ? -1 : x > y ? 1 : 0;
  return kitModule.compareCursor(a, b);
};

// The records of a response.
const selectRecords = (body, spec, scope, fns, hooks) => {
  const s = typeof spec === 'string' ? { path: spec } : spec || {};
  if (s.hook) return [].concat(hooks[s.hook](body, scope) || []).map((record) => ({ record, parent: null }));
  let list;
  if (s.path === undefined || s.path === '' || s.path === '$') list = body;
  else if (String(s.path).includes('{{')) list = expr.render(s.path, { ...scope, response: body }, fns);
  else list = valueAt(body, String(s.path).split('.'));
  if (list === null || list === undefined) list = [];
  if (!Array.isArray(list)) list = [list];
  let out = list.map((record) => ({ record, parent: null }));
  if (s.each) {
    const parts = String(s.each).split('.');
    out = list.flatMap((parent) => {
      const children = valueAt(parent, parts);
      return (Array.isArray(children) ? children : children ? [children] : []).map((record) => ({ record, parent }));
    });
  }
  if (s.where) {
    const cond = expr.compile(s.where);
    out = out.filter(({ record, parent }) => expr.truthy(cond({ ...scope, response: body, record, parent }, fns)));
  }
  return out;
};

// RFC 8288 Link header: the URL with rel="next".
const nextLink = (headers) => {
  const value = headers && headers.get ? headers.get('link') : null;
  if (!value) return null;
  for (const part of value.split(',')) {
    const m = /<([^>]+)>\s*;(.*)/.exec(part.trim());
    if (m && /rel="?([^";]*\s)?next(\s[^";]*)?"?/i.test(m[2])) return m[1];
  }
  return null;
};

const headersObject = (headers) => {
  const out = {};
  if (headers && typeof headers.forEach === 'function') headers.forEach((v, k) => { out[k] = v; });
  return out;
};

// ----------------------------------------------------------------- engine

const configError = (text) => {
  const e = new Error(text);
  e.failureType = FailureType.CONFIG_ERROR;
  return e;
};

const DEFAULT_ERROR = [
  '{{ response.error.message }}',
  "{{ if(response.error | type == 'text', response.error + if(response.error_description, ': ' + response.error_description, ''), null) }}",
  '{{ response.message }}',
  '{{ response.errors[0].message }}',
  '{{ response.detail }}',
  '{{ response.description }}',
];

const iconOf = (definition, baseDir) => {
  const icon = definition.icon;
  if (!icon) return kitModule.badgeIcon(String(definition.displayName || definition.type).replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase(), '#475569');
  if (isObject(icon)) return kitModule.badgeIcon(icon.badge, icon.color || '#475569', icon.textColor);
  if (icon.startsWith('data:')) return icon;
  if (!baseDir) return null;
  const file = path.resolve(baseDir, icon);
  if (!file.startsWith(path.resolve(baseDir) + path.sep)) return null;
  const mime = file.endsWith('.svg') ? 'image/svg+xml' : file.endsWith('.png') ? 'image/png' : null;
  if (!mime || !fs.existsSync(file)) return null;
  return `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`;
};

// Makes a Source from a connector config.
//   definition   the parsed config
//   hooks        optional object of functions the config names
//   baseDir      the config's folder, for an icon file
const createConfigSource = (definition, { hooks = {}, baseDir } = {}) => {
  const problems = validateDefinition(definition, { hooks });
  if (problems.length) throw new Error(`The connector config ${definition && definition.type ? definition.type : ''} has problems:\n- ${problems.join('\n- ')}`);
  const { Source, Stream } = kitModule;
  // Hooks are callable as functions in templates.
  const fns = Object.fromEntries(Object.entries(hooks).filter(([, f]) => typeof f === 'function'));
  const requester = definition.requester;
  const errorTemplates = [].concat(requester.error || DEFAULT_ERROR);

  // Everything a sync with one config shares: vars, sign-in, requests.
  const runtime = (config) => {
    const now = new Date().toISOString();
    const scope = { config, now, vars: {} };
    for (const [name, template] of Object.entries(definition.vars || {})) scope.vars[name] = expr.render(template, scope, fns);
    const assertConfig = () => {
      for (const rule of definition.assert || []) {
        if (expr.truthy(expr.render(rule.when, scope, fns))) throw configError(expr.render(rule.message, scope, fns));
      }
    };
    const errorText = (status, body) => {
      for (const t of errorTemplates) {
        const text = expr.render(t, { ...scope, response: isObject(body) ? body : { text: body }, status }, fns);
        if (text !== null && text !== undefined && text !== '') return String(text);
      }
      return typeof body === 'string' ? body.slice(0, 300) : '';
    };
    const auth = makeAuth(requester.auth || { type: 'none' }, scope);
    const retryWhen = requester.retry && requester.retry.when ? expr.compile(requester.retry.when) : null;
    const base = String(expr.render(requester.base, scope, fns)).replace(/\/+$/, '');

    // Sends one request; `req` is rendered with `local` (the scope plus
    // stream, page, slice ...). Returns { status, headers, body }.
    const send = async (req, local, signal) => {
      const s = { ...scope, ...local };
      const target = req.url ? String(expr.render(req.url, s, fns)) : `${base}${expr.render(req.path, s, fns)}`;
      const url = /^https?:\/\//i.test(target) ? target : new URL(target, `${base}/`).toString();
      const query = { ...expr.renderDeep(req.query || {}, s, fns, { dropNull: true }) };
      const headers = {
        ...expr.renderDeep(requester.headers || {}, s, fns, { dropNull: true }),
        ...expr.renderDeep(req.headers || {}, s, fns, { dropNull: true }),
      };
      const attempt = async () => {
        const signed = await auth.apply(s);
        const q = { ...query };
        for (const [k, v] of Object.entries(signed.query || {})) if (!new URL(url).searchParams.has(k)) q[k] = v;
        return http.request({
          method: req.method ? String(req.method).toUpperCase() : 'GET',
          url,
          query: q,
          headers: Object.fromEntries(Object.entries({ ...headers, ...(signed.headers || {}) }).map(([k, v]) => [k, String(v)])),
          json: req.json !== undefined ? expr.renderDeep(req.json, s, fns) : undefined,
          form: req.form !== undefined ? expr.renderDeep(req.form, s, fns, { dropNull: true }) : undefined,
          body: req.body !== undefined ? expr.render(req.body, s, fns) : undefined,
          signal,
          retries: requester.retry && requester.retry.max !== undefined ? Number(requester.retry.max) : 5,
          timeoutMs: (requester.timeoutSeconds || 60) * 1000,
          retryOn: retryWhen ? (response, body) => expr.truthy(retryWhen({ ...s, status: response.status, response: body }, fns)) : undefined,
          errorText,
        });
      };
      try {
        return await attempt();
      } catch (error) {
        // A sign-in token that ran out: get a new one once.
        if (error.status === 401 && auth.reset) {
          auth.reset();
          return attempt();
        }
        throw error;
      }
    };
    return { scope, send, assertConfig, errorText };
  };

  const makeAuth = (spec, scope) => {
    const r = (t) => expr.render(t, scope, fns);
    switch (spec.type) {
      case 'none':
        return { apply: async () => ({}) };
      case 'bearer':
        return { apply: async () => ({ headers: { authorization: `Bearer ${r(spec.token)}` } }) };
      case 'basic':
        return { apply: async () => ({ headers: { authorization: `Basic ${Buffer.from(`${r(spec.username) ?? ''}:${r(spec.password) ?? ''}`).toString('base64')}` } }) };
      case 'header':
        return { apply: async () => ({ headers: { [String(r(spec.name))]: r(spec.value) } }) };
      case 'query':
        return { apply: async () => ({ query: { [String(r(spec.name))]: r(spec.value) } }) };
      case 'oauth_refresh': {
        const get = http.refreshTokenAuth({ tokenUrl: r(spec.tokenUrl), clientId: r(spec.clientId), clientSecret: r(spec.clientSecret), refreshToken: r(spec.refreshToken), extra: expr.renderDeep(spec.extra || {}, scope, fns, { dropNull: true }) });
        return { apply: async () => ({ headers: { authorization: `Bearer ${await get()}` } }), reset: get.reset };
      }
      case 'client_credentials': {
        let token = null;
        let until = 0;
        const get = async () => {
          if (token && Date.now() < until) return token;
          const id = r(spec.clientId);
          const secret = r(spec.clientSecret);
          const basic = spec.sendAs === 'basic';
          const res = await http.request({
            method: 'POST',
            url: r(spec.tokenUrl),
            form: { grant_type: 'client_credentials', ...(basic ? {} : { client_id: id, client_secret: secret }), ...(spec.scope ? { scope: r(spec.scope) } : {}), ...expr.renderDeep(spec.extra || {}, scope, fns, { dropNull: true }) },
            headers: basic ? { authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}` } : {},
            retries: 2,
            errorText: (status, body) => (body && (body.error_description || body.error)) || '',
          }).catch((error) => {
            if (error.status === 400 || error.status === 401) {
              error.failureType = FailureType.CONFIG_ERROR;
              error.message = `The sign-in was refused (${error.status})${error.body && (error.body.error_description || error.body.error) ? `: ${error.body.error_description || error.body.error}` : ''}. Check the client ID and secret.`;
            }
            throw error;
          });
          token = res.body.access_token;
          until = Date.now() + Math.max(60, Number(res.body.expires_in || 3600) - 60) * 1000;
          return token;
        };
        return { apply: async () => ({ headers: { authorization: `Bearer ${await get()}` } }), reset: () => { token = null; until = 0; } };
      }
      case 'google_service_account': {
        const get = http.serviceAccountAuth({ key: r(spec.key), scopes: [].concat(expr.renderDeep(spec.scopes, scope, fns)), subject: spec.subject ? r(spec.subject) : undefined });
        return { apply: async () => ({ headers: { authorization: `Bearer ${await get()}` } }), reset: get.reset };
      }
      case 'switch': {
        const key = r(spec.on);
        const chosen = spec.cases[key] || spec.cases.default;
        if (!chosen) throw configError(`Pick how to sign in (got "${key}")`);
        return makeAuth(chosen, scope);
      }
      case 'hook': {
        const fn = hooks[spec.name];
        return { apply: async (s) => (await fn(s, { http })) || {} };
      }
      default:
        throw new Error(`Unknown auth type ${spec.type}`);
    }
  };

  class ConfigStream extends Stream {
    constructor(def, rt, source) {
      const pk = def.primaryKey === undefined ? [] : [].concat(def.primaryKey);
      const inc = def.incremental || null;
      super({
        name: def.name,
        primaryKey: pk.length ? pk : null,
        cursorField: inc ? [inc.cursor] : [],
        sourceDefinedCursor: !!inc,
        incremental: !!inc,
        recordsSortedByCursor: !!(inc && inc.sorted),
        stateCheckpointInterval: inc && inc.checkpointEvery ? Number(inc.checkpointEvery) : 1000,
        jsonSchema: schemaOfColumns(def.columns, pk),
      });
      this.def = def;
      this.rt = rt;
      this.source = source;
      this.pk = pk;
      this.toRow = rowMaker(def.columns, fns);
    }

    scope(extra) {
      return { ...this.rt.scope, stream: { name: this.name }, ...extra };
    }

    // Where this read starts: the saved cursor (less the lookback, never
    // before the floor) on an incremental sync, else the configured start.
    startOf(syncMode, streamState) {
      const inc = this.def.incremental;
      if (!inc) return null;
      const s = this.scope({ state: streamState || null });
      const saved = syncMode === 'incremental' && streamState ? streamState[inc.cursor] : null;
      if (saved === null || saved === undefined) return inc.start !== undefined ? expr.render(inc.start, s, fns) : null;
      let start = saved;
      const lookback = inc.lookback !== undefined ? expr.toSeconds(expr.render(inc.lookback, s, fns)) : 0;
      if (lookback) {
        const t = expr.toTime(start);
        if (t !== null) start = new Date(t - lookback * 1000).toISOString();
        else if (typeof start === 'number') start -= lookback;
      }
      const floor = inc.floor !== undefined ? expr.render(inc.floor, s, fns) : null;
      if (floor !== null && floor !== undefined && floor !== '' && compareCursorValues(start, floor) < 0) start = floor;
      return start;
    }

    async *streamSlices({ syncMode, streamState }) {
      this.start = this.startOf(syncMode, streamState);
      this.saved = syncMode === 'incremental' && streamState && this.def.incremental ? streamState[this.def.incremental.cursor] ?? null : null;
      this.seen = new Set();
      const sl = this.def.slices;
      const s = this.scope({ state: streamState || null, start: this.start });
      if (!sl) {
        yield {};
        return;
      }
      if (sl.type === 'list') {
        const values = expr.renderDeep(sl.values, s, fns);
        for (const value of Array.isArray(values) ? values : values === null || values === undefined || values === '' ? [] : [values]) yield { value };
        return;
      }
      if (sl.type === 'time_windows') {
        const from = expr.render(sl.from !== undefined ? sl.from : '{{ start }}', s, fns);
        const to = expr.toTime(expr.render(sl.to !== undefined ? sl.to : '{{ now }}', s, fns));
        const step = expr.toSeconds(expr.render(sl.step, s, fns));
        if (!step || step <= 0) throw configError(`Stream ${this.name}: the window step "${sl.step}" is not a duration`);
        const a0 = expr.toTime(from);
        if (a0 === null) {
          yield { start: null, end: new Date(to).toISOString() };
          return;
        }
        for (let a = a0; a < to; a += step * 1000) yield { start: new Date(a).toISOString(), end: new Date(Math.min(a + step * 1000, to)).toISOString() };
        return;
      }
      if (sl.type === 'parent') {
        const parent = this.source.streamNamed(sl.stream, this.rt);
        const where = sl.where ? expr.compile(sl.where) : null;
        for await (const pslice of parent.streamSlices({ syncMode: 'full_refresh', streamState: null })) {
          for await (const record of parent.readRecords({ syncMode: 'full_refresh', streamSlice: pslice, streamState: null })) {
            if (where && !expr.truthy(where({ ...s, record }, fns))) continue; // eslint-disable-line no-continue
            yield { parent: record };
          }
        }
      }
    }

    async *readRecords({ syncMode, streamSlice, streamState, signal, logger }) {
      if (this.start === undefined) {
        this.start = this.startOf(syncMode, streamState);
        this.seen = new Set();
      }
      const def = this.def;
      const base = this.scope({ state: streamState || null, start: this.start, slice: streamSlice || {} });
      if (def.read) {
        for await (const record of hooks[def.read]({ ...base, send: (req, local) => this.rt.send(req, { ...base, ...(local || {}) }, signal), signal, logger, http })) {
          const row = this.toRow(record, base);
          if (this.keep(row, syncMode)) yield row;
        }
        return;
      }
      const pg = def.paginate || { type: 'none' };
      const page = { number: pg.startAt !== undefined ? Number(expr.render(pg.startAt, base, fns)) : 1, offset: 0, token: null, url: null, lastRecord: null, count: 0 };
      const stopWhen = pg.stop ? expr.compile(pg.stop) : null;
      const stopOnEmpty = pg.stopOnEmpty !== false;
      const maxPages = pg.maxPages ? Number(pg.maxPages) : 100000;
      let previous = null;
      for (let n = 0; n < maxPages; n += 1) {
        if (signal && signal.aborted) return;
        const local = { ...base, page: { ...page } };
        const req = page.url ? { url: '{{ page.url }}', headers: def.request.headers, method: pg.keepQuery ? def.request.method : 'GET', ...(pg.keepQuery ? { query: def.request.query } : {}) } : def.request;
        const res = await this.rt.send(req, local, signal); // eslint-disable-line no-await-in-loop
        const s = { ...local, response: res.body, headers: headersObject(res.headers), status: res.status };
        const found = selectRecords(res.body, def.records, s, fns, hooks);
        for (const { record, parent } of found) {
          const row = this.toRow(record, { ...s, parent });
          if (this.keep(row, syncMode)) yield row;
        }
        page.count = found.length;
        page.lastRecord = found.length ? found[found.length - 1].record : null;
        if (pg.type === 'none') return;
        if (stopWhen && expr.truthy(stopWhen({ ...s, page: { ...page } }, fns))) return;
        if (stopOnEmpty && found.length === 0) return;
        const after = { ...s, page: { ...page } };
        if (pg.type === 'next_url' || pg.type === 'link_header') {
          const next = pg.type === 'next_url' ? expr.render(pg.url, after, fns) : nextLink(res.headers);
          if (!next) return;
          if (next === previous) throw new Error(`Stream ${this.name}: the next page link did not change (${next}); stopped to avoid reading the same page forever`);
          previous = next;
          page.url = String(next);
        } else if (pg.type === 'token') {
          const token = expr.render(pg.token, after, fns);
          if (token === null || token === undefined || token === '') return;
          if (token === previous) throw new Error(`Stream ${this.name}: the next page token did not change; stopped to avoid reading the same page forever`);
          previous = token;
          page.token = token;
        } else if (pg.type === 'offset') {
          const size = Number(expr.render(pg.size, after, fns));
          if (found.length < size) return;
          page.offset += found.length;
        } else if (pg.type === 'page_number') {
          const size = pg.size !== undefined ? Number(expr.render(pg.size, after, fns)) : null;
          if (size && found.length < size) return;
          page.number += 1;
        }
      }
      throw new Error(`Stream ${this.name} read ${maxPages} pages and stopped (paginate.maxPages)`);
    }

    // Whether a row goes on: not older than the saved cursor (when the
    // stream filters) and not a key already read in this sync (dedupe).
    keep(row, syncMode) {
      const inc = this.def.incremental;
      if (inc && inc.filter && syncMode === 'incremental' && this.start !== null && this.start !== undefined && this.saved !== null && this.saved !== undefined) {
        const v = row[inc.cursor];
        if (v !== null && v !== undefined && compareCursorValues(v, this.start) < 0) return false;
      }
      if (this.def.dedupe && this.pk.length) {
        const key = JSON.stringify(this.pk.map((k) => row[k]));
        if (this.seen.has(key)) return false;
        this.seen.add(key);
      }
      return true;
    }
  }

  const spec = () => ({
    documentationUrl: definition.documentationUrl || null,
    supportsIncremental: (definition.streams || []).some((s) => expandStream(definition, s).incremental),
    connectionSpecification: definition.spec,
  });

  class ConfigSource extends Source {
    constructor() {
      super({
        type: definition.type,
        displayName: definition.displayName,
        description: definition.description || '',
        icon: iconOf(definition, baseDir),
        documentationUrl: definition.documentationUrl,
        releaseStage: definition.releaseStage || 'alpha',
      });
      this.definition = definition;
      this.configDriven = true;
    }

    spec() {
      return spec();
    }

    async definitionsFor(config, rt) {
      const own = (definition.streams || []).map((s) => expandStream(definition, s));
      if (!definition.dynamicStreams) return own;
      const found = await hooks[definition.dynamicStreams](config, { send: (req, local) => rt.send(req, local || {}), scope: rt.scope, http });
      const extra = (found || []).map((s) => expandStream(definition, s));
      const names = new Set(own.map((s) => s.name));
      const problems = extra.flatMap((s) => validateStream(s, `found stream ${s.name}`, names, hooks));
      if (problems.length) throw new Error(`The streams found at run time have problems: ${problems.join('; ')}`);
      return own.concat(extra);
    }

    streamNamed(name, rt) {
      const def = (definition.streams || []).map((s) => expandStream(definition, s)).find((s) => s.name === name);
      return new ConfigStream(def, rt, this);
    }

    async checkConnection(config) {
      const rt = runtime(config);
      rt.assertConfig();
      const check = definition.check || {};
      let request = check.request;
      if (!request) {
        const first = (definition.streams || []).map((s) => expandStream(definition, s)).find((s) => s.request);
        if (!first) return [true, 'The config is complete.'];
        request = first.request;
      }
      let res;
      try {
        res = await rt.send(request, { stream: {}, page: { number: 1, offset: 0, token: null }, slice: {}, start: null, state: null });
      } catch (error) {
        const rule = (check.errors || []).find((e) => (e.status === undefined || [].concat(e.status).includes(error.status)) && error.status !== undefined);
        if (rule) return [false, String(expr.render(rule.message, { ...rt.scope, status: error.status, response: error.body, error: rt.errorText(error.status, error.body) || null }, fns))];
        return [false, error.message];
      }
      const s = { ...rt.scope, status: res.status, response: res.body, headers: headersObject(res.headers) };
      for (const rule of check.fail || []) {
        if (expr.truthy(expr.render(rule.when, s, fns))) return [false, String(expr.render(rule.message, s, fns))];
      }
      return [true, check.success ? String(expr.render(check.success, s, fns)) : `${definition.displayName} answered.`];
    }

    async streams(config) {
      const rt = runtime(config);
      rt.assertConfig();
      const defs = await this.definitionsFor(config, rt);
      return defs.filter((d) => d.enabled === undefined || expr.truthy(expr.render(d.enabled, rt.scope, fns))).map((d) => new ConfigStream(d, rt, this));
    }
  }

  return new ConfigSource();
};

// Reads a connector config from a file (JSON) and makes its Source; hooks
// from the same folder's hooks.js when there is one and none were given.
const loadConfigSource = (file, { hooks } = {}) => {
  const text = fs.readFileSync(file, 'utf8');
  let definition;
  try {
    definition = JSON.parse(text);
  } catch (error) {
    throw new Error(`${path.basename(file)} is not valid JSON: ${error.message}`);
  }
  const baseDir = path.dirname(file);
  const hooksFile = path.join(baseDir, 'hooks.js');
  return createConfigSource(definition, { hooks: hooks || (fs.existsSync(hooksFile) ? require(hooksFile) : {}), baseDir }); // eslint-disable-line global-require, import/no-dynamic-require
};

module.exports = {
  FORMAT_VERSION,
  COLUMN_TYPES,
  createConfigSource,
  loadConfigSource,
  validateDefinition,
  expandStream,
  schemaOfColumns,
  selectRecords,
  nextLink,
};
