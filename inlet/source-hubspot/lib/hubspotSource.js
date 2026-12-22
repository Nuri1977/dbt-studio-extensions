'use strict';
// The HubSpot source of Rosetta Inlet: reads CRM records (contacts,
// companies, deals, tickets, products, line items, quotes, calls, emails,
// meetings, notes, tasks and the account's custom objects), owners and
// pipelines through HubSpot's CRM API (https://api.hubapi.com/crm/v3), one
// stream per object type, with the columns of the account's own properties.
//
// Records are read with the CRM search endpoint, sorted by the object's
// last-modified property, oldest first. Incremental streams keep the latest
// `updatedAt` they saw and read from it on the next sync. A search answers
// at most 10,000 results for one query, so a longer read starts a new query
// from the last time it reached; the records at that time are read again
// and kept once by their id.
//
// Sign-in is a private (legacy) app's or a service key's access token, or
// OAuth 2.0 with a refresh token of a public app.

const API = 'https://api.hubapi.com';
const PAGE = 200; // the search endpoint's largest page
let SEARCH_CAP = 10000; // results one search query can page through

// Standard objects: the property that holds the last change (contacts
// differ), and the scope the token needs, for the check's message.
const OBJECTS = {
  contacts: { cursor: 'lastmodifieddate', scope: 'crm.objects.contacts.read' },
  companies: { cursor: 'hs_lastmodifieddate', scope: 'crm.objects.companies.read' },
  deals: { cursor: 'hs_lastmodifieddate', scope: 'crm.objects.deals.read' },
  tickets: { cursor: 'hs_lastmodifieddate', scope: 'tickets' },
  products: { cursor: 'hs_lastmodifieddate', scope: 'e-commerce' },
  line_items: { cursor: 'hs_lastmodifieddate', scope: 'e-commerce' },
  quotes: { cursor: 'hs_lastmodifieddate', scope: 'crm.objects.quotes.read' },
  calls: { cursor: 'hs_lastmodifieddate', scope: 'crm.objects.contacts.read' },
  emails: { cursor: 'hs_lastmodifieddate', scope: 'crm.objects.contacts.read' },
  meetings: { cursor: 'hs_lastmodifieddate', scope: 'crm.objects.contacts.read' },
  notes: { cursor: 'hs_lastmodifieddate', scope: 'crm.objects.contacts.read' },
  tasks: { cursor: 'hs_lastmodifieddate', scope: 'crm.objects.contacts.read' },
};
const LISTS = ['owners', 'pipelines'];
const DEFAULT_ASSOCIATIONS = {
  contacts: ['companies'],
  deals: ['companies', 'contacts'],
  tickets: ['companies', 'contacts'],
  line_items: ['deals'],
};

// How a HubSpot property becomes a column. HubSpot sends every value as
// text; numbers, booleans and times are turned into their type when read.
const columnOf = (property) => {
  switch (property.type) {
    case 'number':
      return { type: ['null', 'number'] };
    case 'bool':
      return { type: ['null', 'boolean'] };
    case 'date':
      return { type: ['null', 'string'], format: 'date' };
    case 'datetime':
      return { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_with_timezone' };
    default:
      return { type: ['null', 'string'] }; // string, enumeration, phone_number, object_coordinates, json
  }
};

const META = {
  id: { type: 'string' },
  createdAt: { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_with_timezone' },
  updatedAt: { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_with_timezone' },
  archived: { type: ['null', 'boolean'] },
};

// A time as ISO text with Z. HubSpot sends ISO text, or milliseconds since
// 1970 for some older datetime properties.
const isoTime = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const t = /^\d{11,}$/.test(String(value)) ? Number(value) : Date.parse(String(value));
  return Number.isFinite(t) ? new Date(t).toISOString() : String(value);
};

const toValue = (property, value) => {
  if (value === null || value === undefined || value === '') return null;
  switch (property.type) {
    case 'number': {
      const n = Number(value);
      return Number.isFinite(n) ? n : null;
    }
    case 'bool':
      return value === true || String(value).toLowerCase() === 'true';
    case 'date': {
      if (/^\d{11,}$/.test(String(value))) return new Date(Number(value)).toISOString().slice(0, 10);
      return String(value).slice(0, 10);
    }
    case 'datetime':
      return isoTime(value);
    default:
      return String(value);
  }
};

const spec = () => ({
  documentationUrl: 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-hubspot',
  supportsIncremental: true,
  connectionSpecification: {
    type: 'object',
    title: 'HubSpot',
    required: ['credentials'],
    properties: {
      credentials: {
        title: 'Sign in with',
        type: 'object',
        order: 0,
        oneOf: [
          {
            title: 'Access token',
            required: ['auth_type', 'access_token'],
            properties: {
              auth_type: { type: 'string', const: 'access_token', order: 0 },
              access_token: { type: 'string', title: 'Access token', description: `A private app's access token (Settings → Integrations → Private apps, or Development → Legacy apps) or a service key, with read scopes for the objects to read. It starts with pat-.`, secret: true, order: 1 },
            },
          },
          {
            title: 'OAuth refresh token',
            required: ['auth_type', 'client_id', 'client_secret', 'refresh_token'],
            properties: {
              auth_type: { type: 'string', const: 'oauth', order: 0 },
              client_id: { type: 'string', title: 'Client ID', order: 1 },
              client_secret: { type: 'string', title: 'Client secret', secret: true, order: 2 },
              refresh_token: { type: 'string', title: 'Refresh token', secret: true, order: 3 },
            },
          },
        ],
      },
      objects: { type: 'array', items: { type: 'string' }, title: 'Objects', description: `Objects to read. Empty for all the standard ones the token can read: ${Object.keys(OBJECTS).join(', ')}. Custom objects by name.`, default: [], order: 1 },
      custom_objects: { type: 'boolean', title: 'Include custom objects', description: 'Also read every custom object of the account (needs the crm.schemas.custom.read scope).', default: true, order: 2 },
      start_date: { type: 'string', title: 'Start date', description: 'Only records changed on or after this day (YYYY-MM-DD). Empty for all.', format: 'date', pattern: '^(\\d{4}-\\d{2}-\\d{2})?$', order: 3 },
      associations: { type: 'boolean', title: 'Read associations', description: 'Adds an associations column with the ids of linked records: contacts → companies; deals and tickets → companies, contacts; line items → deals.', default: true, order: 4 },
    },
  },
});

const HS_ERROR = (status, body) => {
  if (body && body.message) return body.category ? `${body.category}: ${body.message}` : body.message;
  return '';
};

const createHubspotSource = (inlet) => {
  const { Source, Stream } = inlet.kit;
  const http = inlet.kit.http;
  const sessions = new WeakMap();

  // One session per config: the token, and what was found about the account.
  const session = (config) => {
    if (sessions.has(config)) return sessions.get(config);
    const c = config.credentials || {};
    let getToken;
    if (c.auth_type === 'oauth') {
      getToken = http.refreshTokenAuth({ tokenUrl: `${API}/oauth/v1/token`, clientId: c.client_id, clientSecret: c.client_secret, refreshToken: c.refresh_token, errorText: (s, b) => (b && (b.message || b.error_description || b.error)) || '' });
    } else {
      if (!c.access_token) throw http.configError('Enter the access token.');
      getToken = async () => c.access_token;
      getToken.reset = () => {};
    }
    const call = async (method, path, { query, json, signal } = {}) => {
      for (let attempt = 0; ; attempt += 1) {
        const token = await getToken(); // eslint-disable-line no-await-in-loop
        try {
          return (await http.request({ method, url: `${API}${path}`, query, json, signal, headers: { authorization: `Bearer ${token}` }, errorText: HS_ERROR })).body; // eslint-disable-line no-await-in-loop
        } catch (error) {
          if (error.status === 401 && attempt === 0 && c.auth_type === 'oauth') {
            getToken.reset();
            continue; // eslint-disable-line no-continue
          }
          throw error;
        }
      }
    };
    const s = { call, properties: new Map(), schemas: null, account: null };
    sessions.set(config, s);
    return s;
  };

  const customSchemas = async (s) => {
    if (s.schemas) return s.schemas;
    try {
      const body = await s.call('GET', '/crm/v3/schemas');
      s.schemas = (body.results || []).filter((r) => !r.archived);
    } catch (error) {
      if (error.status === 403) s.schemas = [];
      else throw error;
    }
    return s.schemas;
  };

  // The objects to read: [{ name, objectType, cursor }].
  const pickObjects = async (s, config) => {
    const custom = config.custom_objects === false && !(config.objects || []).length ? [] : await customSchemas(s);
    const customDefs = custom.map((r) => ({ name: r.name, objectType: r.objectTypeId, cursor: 'hs_lastmodifieddate', custom: true }));
    const asked = (config.objects || []).map((o) => String(o).trim()).filter(Boolean);
    const wanted = asked.filter((o) => !LISTS.includes(o.toLowerCase()));
    if (asked.length && !wanted.length) return [];
    if (!wanted.length) return [...Object.entries(OBJECTS).map(([name, d]) => ({ name, objectType: name, cursor: d.cursor })), ...(config.custom_objects === false ? [] : customDefs)];
    const out = [];
    const missing = [];
    for (const name of wanted) {
      const key = name.toLowerCase();
      if (OBJECTS[key]) out.push({ name: key, objectType: key, cursor: OBJECTS[key].cursor });
      else {
        const found = customDefs.find((d) => d.name.toLowerCase() === key || d.objectType === name);
        if (found) out.push(found);
        else missing.push(name);
      }
    }
    out.missing = missing;
    return out;
  };

  // The object's properties, or null when the token cannot read the object.
  const propertiesOf = async (s, objectType) => {
    if (!s.properties.has(objectType)) {
      try {
        const body = await s.call('GET', `/crm/v3/properties/${encodeURIComponent(objectType)}`, { query: { archived: false } });
        s.properties.set(objectType, (body.results || []).filter((p) => p.name).sort((a, b) => a.name.localeCompare(b.name)));
      } catch (error) {
        if (error.status === 403) s.properties.set(objectType, null);
        else throw error;
      }
    }
    return s.properties.get(objectType);
  };

  class ObjectStream extends Stream {
    constructor(def, config, properties) {
      const associations = config.associations === false ? [] : DEFAULT_ASSOCIATIONS[def.name] || [];
      const cols = {};
      for (const p of properties) if (!META[p.name] && p.name !== 'associations') cols[p.name] = columnOf(p);
      super({
        name: def.name,
        primaryKey: 'id',
        cursorField: ['updatedAt'],
        sourceDefinedCursor: true,
        recordsSortedByCursor: true,
        stateCheckpointInterval: 1000,
        jsonSchema: { type: 'object', properties: { ...META, ...cols, ...(associations.length ? { associations: { type: ['null', 'object'], 'x-inlet-type': 'json' } } : {}) } },
      });
      this.def = def;
      this.config = config;
      this.props = properties.filter((p) => !META[p.name] && p.name !== 'associations');
      this.associations = associations;
    }

    // The ids of linked records for one page, read in one batch per type.
    async linked(s, ids, signal) {
      const out = new Map(ids.map((id) => [id, {}]));
      for (const to of this.associations) {
        const body = await s.call('POST', `/crm/v4/associations/${this.def.objectType}/${to}/batch/read`, { json: { inputs: ids.map((id) => ({ id })) }, signal }); // eslint-disable-line no-await-in-loop
        for (const r of body.results || []) {
          const row = out.get(String(r.from && r.from.id));
          if (row) row[to] = (r.to || []).map((t) => String(t.toObjectId));
        }
        for (const row of out.values()) if (!row[to]) row[to] = [];
      }
      return out;
    }

    async *readRecords({ syncMode, streamState, signal }) {
      const s = session(this.config);
      const start = this.config.start_date ? Date.parse(`${this.config.start_date}T00:00:00Z`) : null;
      const saved = syncMode === 'incremental' && streamState && streamState.updatedAt ? Date.parse(streamState.updatedAt) : null;
      let from = saved !== null ? saved : start;
      let lastRestart = null;
      for (;;) {
        // One search query: from `from`, oldest first, up to 10,000 results.
        let after;
        let lastTime = null;
        let served = 0;
        for (;;) {
          const body = {
            filterGroups: from !== null ? [{ filters: [{ propertyName: this.def.cursor, operator: 'GTE', value: String(from) }] }] : [],
            sorts: [{ propertyName: this.def.cursor, direction: 'ASCENDING' }],
            properties: this.props.map((p) => p.name),
            limit: Math.min(PAGE, SEARCH_CAP),
            ...(after ? { after } : {}),
          };
          const page = await s.call('POST', `/crm/v3/objects/${encodeURIComponent(this.def.objectType)}/search`, { json: body, signal }); // eslint-disable-line no-await-in-loop
          const results = page.results || [];
          const links = this.associations.length && results.length ? await this.linked(s, results.map((r) => String(r.id)), signal) : null; // eslint-disable-line no-await-in-loop
          for (const r of results) {
            const props = r.properties || {};
            const row = { id: String(r.id), createdAt: isoTime(r.createdAt || props.createdate || props.hs_createdate), updatedAt: isoTime(r.updatedAt || props[this.def.cursor]), archived: !!r.archived };
            for (const p of this.props) row[p.name] = toValue(p, props[p.name]);
            if (links) row.associations = links.get(String(r.id));
            if (row.updatedAt) lastTime = Date.parse(row.updatedAt);
            yield row;
          }
          served += results.length;
          const next = page.paging && page.paging.next && page.paging.next.after;
          if (!next || !results.length) return;
          if (Number(next) >= SEARCH_CAP || served >= SEARCH_CAP) break;
          after = next;
        }
        // The query reached the search's limit: a new one from the last time.
        if (lastTime === null || lastTime === lastRestart) {
          throw new Error(`More than ${SEARCH_CAP.toLocaleString('en')} ${this.name} records share the change time ${new Date(lastTime).toISOString()}; HubSpot's search cannot page past them.`);
        }
        lastRestart = lastTime;
        from = lastTime;
      }
    }
  }

  // Owners and pipelines: small lists, read whole each time.
  class ListStream extends Stream {
    constructor(name, config, columns, read) {
      super({ name, primaryKey: 'id', incremental: false, jsonSchema: { type: 'object', properties: columns } });
      this.config = config;
      this.read = read;
    }

    async *readRecords({ signal }) {
      yield* this.read(session(this.config), signal);
    }
  }

  const T = META.createdAt;
  const ownersStream = (config) =>
    new ListStream(
      'owners',
      config,
      { id: { type: 'string' }, email: { type: ['null', 'string'] }, firstName: { type: ['null', 'string'] }, lastName: { type: ['null', 'string'] }, userId: { type: ['null', 'integer'] }, userIdIncludingInactive: { type: ['null', 'integer'] }, teams: { type: ['null', 'array'], 'x-inlet-type': 'json' }, archived: { type: ['null', 'boolean'] }, createdAt: T, updatedAt: T },
      async function* read(s, signal) {
        for (const archived of [false, true]) {
          let after;
          for (;;) {
            const page = await s.call('GET', '/crm/v3/owners', { query: { limit: 500, after, archived }, signal }); // eslint-disable-line no-await-in-loop
            for (const o of page.results || []) {
              yield { id: String(o.id), email: o.email || null, firstName: o.firstName || null, lastName: o.lastName || null, userId: o.userId === undefined ? null : o.userId, userIdIncludingInactive: o.userIdIncludingInactive === undefined ? null : o.userIdIncludingInactive, teams: o.teams || [], archived: !!o.archived, createdAt: isoTime(o.createdAt), updatedAt: isoTime(o.updatedAt) };
            }
            after = page.paging && page.paging.next && page.paging.next.after;
            if (!after) break;
          }
        }
      },
    );

  const pipelinesStream = (config, objectTypes) =>
    new ListStream(
      'pipelines',
      config,
      { id: { type: 'string' }, object_type: { type: ['null', 'string'] }, label: { type: ['null', 'string'] }, displayOrder: { type: ['null', 'integer'] }, archived: { type: ['null', 'boolean'] }, stages: { type: ['null', 'array'], 'x-inlet-type': 'json' }, createdAt: T, updatedAt: T },
      async function* read(s, signal) {
        for (const objectType of objectTypes) {
          const page = await s.call('GET', `/crm/v3/pipelines/${objectType}`, { signal }); // eslint-disable-line no-await-in-loop
          for (const p of page.results || []) {
            yield { id: `${objectType}:${p.id}`, object_type: objectType, label: p.label || null, displayOrder: p.displayOrder === undefined ? null : p.displayOrder, archived: !!p.archived, stages: p.stages || [], createdAt: isoTime(p.createdAt), updatedAt: isoTime(p.updatedAt) };
          }
        }
      },
    );

  class HubspotSource extends Source {
    constructor() {
      super({
        type: 'source-hubspot',
        displayName: 'HubSpot',
        description: 'Reads contacts, companies, deals, tickets, products, engagements, custom objects, owners and pipelines from a HubSpot account.',
        icon: inlet.kit.badgeIcon('HS', '#ff7a59'),
        documentationUrl: spec().documentationUrl,
      });
    }

    spec() {
      return spec();
    }

    // What the token can read: { readable: [def], blocked: [name], missing: [name] }.
    async survey(config) {
      const s = session(config);
      const defs = await pickObjects(s, config);
      const readable = [];
      const blocked = [];
      for (const def of defs) {
        const props = await propertiesOf(s, def.objectType); // eslint-disable-line no-await-in-loop
        if (props) readable.push({ ...def, props });
        else blocked.push(def.name);
      }
      return { s, readable, blocked, missing: defs.missing || [] };
    }

    async checkConnection(config) {
      const s = session(config);
      try {
        s.account = await s.call('GET', '/account-info/v3/details');
      } catch (error) {
        if (error.status === 401) return [false, `HubSpot refused the token: ${HS_ERROR(error.status, error.body) || 'it is not valid or has expired'}`];
        throw error;
      }
      const { readable, blocked, missing } = await this.survey(config);
      const parts = [`Signed in to HubSpot account ${s.account.portalId}${s.account.uiDomain ? ` (${s.account.uiDomain})` : ''}.`];
      if (!readable.length) return [false, `${parts[0]} The token cannot read any of the objects asked for${blocked.length ? `: ${blocked.join(', ')} need read scopes` : ''}.`];
      parts.push(`${readable.length} object${readable.length === 1 ? '' : 's'} to read.`);
      if (blocked.length) parts.push(`No read scope for: ${blocked.join(', ')}.`);
      if (missing.length) parts.push(`Not in this account: ${missing.join(', ')}.`);
      return [true, parts.join(' ')];
    }

    async streams(config) {
      const { readable } = await this.survey(config);
      const out = readable.map((def) => new ObjectStream(def, config, def.props));
      const asked = (config.objects || []).map((o) => String(o).trim().toLowerCase());
      const listAll = !asked.length;
      if (listAll || asked.includes('owners')) out.push(ownersStream(config));
      const pipelineTypes = readable.filter((d) => d.name === 'deals' || d.name === 'tickets').map((d) => d.name);
      if (pipelineTypes.length && (listAll || asked.includes('pipelines'))) out.push(pipelinesStream(config, pipelineTypes));
      return out;
    }
  }

  return new HubspotSource();
};

// For tests: a smaller search limit, so a test can page past it.
const setSearchCap = (n) => {
  SEARCH_CAP = n;
};

module.exports = { createHubspotSource, columnOf, toValue, isoTime, spec, OBJECTS, DEFAULT_ASSOCIATIONS, setSearchCap };
