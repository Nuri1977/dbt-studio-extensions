'use strict';
// The Salesforce source of Rosetta Inlet: reads standard and custom objects
// (Account, Contact, Opportunity, MyObject__c ...) of a Salesforce org
// through its REST API, one stream per object, with the columns the org's
// own describe gives.
//
// Records are read with SOQL through /queryAll (so deleted records come too,
// with IsDeleted true), in order of SystemModstamp (or LastModifiedDate, or
// CreatedDate when an object has no later one). Incremental streams keep
// the latest of that time they saw and read from it on the next sync.
//
// Sign-in is OAuth 2.0 against a connected app or external client app:
// a refresh token, or the client credentials flow on the org's My Domain.

const DEFAULT_OBJECTS = ['Account', 'Contact', 'Lead', 'Opportunity', 'OpportunityLineItem', 'OpportunityContactRole', 'Case', 'Campaign', 'CampaignMember', 'Task', 'Event', 'User', 'Product2', 'Pricebook2', 'PricebookEntry', 'Order', 'OrderItem', 'Contract', 'Quote'];
const CURSORS = ['SystemModstamp', 'LastModifiedDate', 'CreatedDate'];

// How a field of a describe becomes a column. Compound fields (address,
// location) are left out because their parts are fields of their own, and
// base64 fields because SOQL returns them one record at a time only.
const columnOf = (field) => {
  switch (field.type) {
    case 'boolean':
      return { type: ['null', 'boolean'] };
    case 'int':
      return { type: ['null', 'integer'] };
    case 'long':
      return { type: ['null', 'integer'] };
    case 'double':
    case 'currency':
    case 'percent':
      return field.scale === 0 && field.precision && field.precision <= 18 ? { type: ['null', 'integer'] } : { type: ['null', 'number'] };
    case 'date':
      return { type: ['null', 'string'], format: 'date' };
    case 'datetime':
      return { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_with_timezone' };
    case 'time':
      return { type: ['null', 'string'], format: 'time' };
    case 'address':
    case 'location':
    case 'base64':
    case 'complexvalue':
      return null;
    case 'anyType':
      return { type: ['null', 'string'] };
    default:
      return { type: ['null', 'string'] }; // id, reference, string, picklist, multipicklist, textarea, email, phone, url, combobox, encryptedstring
  }
};

// Salesforce writes times as 2026-03-01T10:00:00.000+0000; written here as
// ISO text with Z, so they sort as text and compare in the saved cursor.
const isoTime = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const t = Date.parse(String(value).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isFinite(t) ? new Date(t).toISOString() : value;
};

const spec = () => ({
  documentationUrl: 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-salesforce',
  supportsIncremental: true,
  connectionSpecification: {
    type: 'object',
    title: 'Salesforce',
    required: ['credentials'],
    properties: {
      credentials: {
        title: 'Sign in with',
        type: 'object',
        order: 0,
        oneOf: [
          {
            title: 'Refresh token',
            required: ['auth_type', 'client_id', 'client_secret', 'refresh_token'],
            properties: {
              auth_type: { type: 'string', const: 'refresh_token', order: 0 },
              login_url: { type: 'string', title: 'Login URL', description: 'https://login.salesforce.com, https://test.salesforce.com for a sandbox, or your My Domain URL.', default: 'https://login.salesforce.com', order: 1 },
              client_id: { type: 'string', title: 'Consumer key (client ID)', order: 2 },
              client_secret: { type: 'string', title: 'Consumer secret', secret: true, order: 3 },
              refresh_token: { type: 'string', title: 'Refresh token', secret: true, order: 4 },
            },
          },
          {
            title: 'Client credentials',
            required: ['auth_type', 'my_domain_url', 'client_id', 'client_secret'],
            properties: {
              auth_type: { type: 'string', const: 'client_credentials', order: 0 },
              my_domain_url: { type: 'string', title: 'My Domain URL', description: 'Setup → My Domain, for example https://yourcompany.my.salesforce.com. The app needs the client credentials flow on, with a run-as user.', examples: ['https://yourcompany.my.salesforce.com'], order: 1 },
              client_id: { type: 'string', title: 'Consumer key (client ID)', order: 2 },
              client_secret: { type: 'string', title: 'Consumer secret', secret: true, order: 3 },
            },
          },
        ],
      },
      objects: { type: 'array', items: { type: 'string' }, title: 'Objects', description: `API names of the objects to read, custom ones with __c. Empty for the usual ones: ${DEFAULT_OBJECTS.join(', ')}. * for every object the user can query.`, default: [], order: 1 },
      start_date: { type: 'string', title: 'Start date', description: 'Only records changed on or after this day (YYYY-MM-DD). Empty for all.', format: 'date', pattern: '^(\\d{4}-\\d{2}-\\d{2})?$', order: 2 },
      include_deleted: { type: 'boolean', title: 'Include deleted records', description: 'Records in the recycle bin come with IsDeleted true, so a table keyed on Id can drop them.', default: true, order: 3 },
      api_version: { type: 'string', title: 'API version', description: 'For example 62.0. Empty for the newest the org offers.', pattern: '^(\\d{2,3}\\.0)?$', order: 4 },
    },
  },
});

const SF_ERROR = (status, body) => {
  if (Array.isArray(body) && body[0]) return `${body[0].errorCode}: ${body[0].message}`;
  if (body && (body.error_description || body.error)) return body.error_description || body.error;
  return '';
};

// Object names that the global describe's list lacks, or that are not
// queryable, for the check's message.
const pickObjects = (wanted, described) => {
  const byName = new Map(described.map((o) => [o.name.toLowerCase(), o]));
  if (wanted.length === 1 && wanted[0] === '*') {
    return { found: described.filter((o) => o.queryable && o.retrieveable !== false && !o.deprecatedAndHidden).map((o) => o.name), missing: [] };
  }
  const list = wanted.length ? wanted : DEFAULT_OBJECTS;
  const found = [];
  const missing = [];
  for (const name of list) {
    const o = byName.get(String(name).trim().toLowerCase());
    if (o && o.queryable) found.push(o.name);
    else missing.push(String(name).trim());
  }
  return { found, missing };
};

const createSalesforceSource = (inlet) => {
  const { Source, Stream } = inlet.kit;
  const http = inlet.kit.http;
  const sessions = new WeakMap();

  // One session per config object: the token, the instance URL and the API
  // version, found once.
  const session = (config) => {
    if (sessions.has(config)) return sessions.get(config);
    const c = config.credentials || {};
    let instanceUrl = c.auth_type === 'client_credentials' ? String(c.my_domain_url || '').replace(/\/+$/, '') : null;
    const tokenBase = c.auth_type === 'client_credentials' ? instanceUrl : String(c.login_url || 'https://login.salesforce.com').replace(/\/+$/, '');
    if (!/^https:\/\//.test(tokenBase || '')) throw http.configError('The login URL must start with https://');
    let token = null;
    let until = 0;
    const getToken = async (fresh) => {
      if (!fresh && token && Date.now() < until) return token;
      const form = c.auth_type === 'client_credentials'
        ? { grant_type: 'client_credentials', client_id: c.client_id, client_secret: c.client_secret }
        : { grant_type: 'refresh_token', client_id: c.client_id, client_secret: c.client_secret, refresh_token: c.refresh_token };
      const res = await http.request({ method: 'POST', url: `${tokenBase}/services/oauth2/token`, form, retries: 2, errorText: SF_ERROR }).catch((error) => {
        if (error.status === 400 || error.status === 401) {
          error.failureType = 'config_error';
          error.message = `Salesforce refused the sign-in: ${SF_ERROR(error.status, error.body) || error.message}`;
        }
        throw error;
      });
      token = res.body.access_token;
      if (res.body.instance_url) instanceUrl = res.body.instance_url.replace(/\/+$/, '');
      // Salesforce does not say when a token runs out; sessions last hours. Renew after 30 minutes or on a 401.
      until = Date.now() + 30 * 60 * 1000;
      return token;
    };
    let version = config.api_version || null;
    const get = async (pathOrUrl, query, signal) => {
      await getToken();
      for (let attempt = 0; ; attempt += 1) {
        const url = /^https?:/.test(pathOrUrl) ? pathOrUrl : `${instanceUrl}${pathOrUrl}`;
        try {
          return (await http.request({ url, query, signal, headers: { authorization: `Bearer ${token}` }, errorText: SF_ERROR })).body; // eslint-disable-line no-await-in-loop
        } catch (error) {
          if (error.status === 401 && attempt === 0) {
            await getToken(true); // eslint-disable-line no-await-in-loop
            continue; // eslint-disable-line no-continue
          }
          throw error;
        }
      }
    };
    const base = async () => {
      if (!version) {
        await getToken();
        const versions = await get('/services/data/');
        if (!Array.isArray(versions) || !versions.length) throw new Error('Salesforce listed no API versions');
        version = versions.map((v) => v.version).sort((a, b) => Number(a) - Number(b)).pop();
      }
      return `/services/data/v${version}`;
    };
    const s = { get, base, instanceUrl: () => instanceUrl, version: () => version, describes: new Map(), global: null };
    sessions.set(config, s);
    return s;
  };

  const globalDescribe = async (s) => {
    if (!s.global) s.global = (await s.get(`${await s.base()}/sobjects`)).sobjects || [];
    return s.global;
  };

  const describe = async (s, name) => {
    if (!s.describes.has(name)) s.describes.set(name, await s.get(`${await s.base()}/sobjects/${encodeURIComponent(name)}/describe`));
    return s.describes.get(name);
  };

  class ObjectStream extends Stream {
    constructor(name, config, desc) {
      const fields = (desc.fields || []).filter((f) => columnOf(f));
      const names = new Set(fields.map((f) => f.name));
      const cursor = CURSORS.find((c) => names.has(c));
      super({
        name,
        primaryKey: names.has('Id') ? 'Id' : null,
        cursorField: cursor ? [cursor] : [],
        sourceDefinedCursor: !!cursor,
        incremental: !!cursor,
        recordsSortedByCursor: !!cursor,
        stateCheckpointInterval: 2000,
        jsonSchema: { type: 'object', properties: Object.fromEntries(fields.map((f) => [f.name, columnOf(f)])) },
      });
      this.config = config;
      this.fields = fields;
      this.cursor = cursor;
    }

    soql({ since }) {
      const where = [];
      const from = since || (this.config.start_date ? `${this.config.start_date}T00:00:00.000Z` : null);
      // SOQL date-time literals are to the second; the second is rounded down, so
      // records in it are read again and kept once by their key.
      if (this.cursor && from) where.push(`${this.cursor} >= ${new Date(from).toISOString().replace(/\.\d{3}Z$/, 'Z')}`);
      const order = this.cursor ? ` ORDER BY ${this.cursor} ASC, Id ASC` : this.primaryKey ? ' ORDER BY Id ASC' : '';
      return `SELECT ${this.fields.map((f) => f.name).join(', ')} FROM ${this.name}${where.length ? ` WHERE ${where.join(' AND ')}` : ''}${order}`;
    }

    async *readRecords({ syncMode, streamState, signal }) {
      const s = session(this.config);
      const since = syncMode === 'incremental' && streamState && this.cursor ? streamState[this.cursor] : null;
      const endpoint = this.config.include_deleted === false ? 'query' : 'queryAll';
      const times = this.fields.filter((f) => f.type === 'datetime').map((f) => f.name);
      let page = await s.get(`${await s.base()}/${endpoint}`, { q: this.soql({ since }) }, signal);
      for (;;) {
        for (const record of page.records || []) {
          const row = {};
          for (const f of this.fields) row[f.name] = record[f.name] === undefined ? null : record[f.name];
          for (const t of times) row[t] = isoTime(row[t]);
          yield row;
        }
        if (page.done || !page.nextRecordsUrl) return;
        page = await s.get(`${s.instanceUrl()}${page.nextRecordsUrl}`, undefined, signal); // eslint-disable-line no-await-in-loop
      }
    }
  }

  class SalesforceSource extends Source {
    constructor() {
      super({
        type: 'source-salesforce',
        displayName: 'Salesforce',
        description: 'Reads standard and custom objects of a Salesforce org: accounts, contacts, leads, opportunities, cases and more.',
        icon: inlet.kit.badgeIcon('SF', '#00a1e0'),
        documentationUrl: spec().documentationUrl,
      });
    }

    spec() {
      return spec();
    }

    async checkConnection(config) {
      const s = session(config);
      const described = await globalDescribe(s);
      const { found, missing } = pickObjects(config.objects || [], described);
      if (!found.length) return [false, `None of the objects can be read: ${missing.join(', ')}`];
      return [true, `Signed in to ${s.instanceUrl()} (API ${s.version()}). ${found.length} object${found.length === 1 ? '' : 's'} to read${missing.length ? `; not in this org or not readable: ${missing.join(', ')}` : ''}.`];
    }

    async streams(config) {
      const s = session(config);
      const { found } = pickObjects(config.objects || [], await globalDescribe(s));
      const out = [];
      for (const name of found) out.push(new ObjectStream(name, config, await describe(s, name))); // eslint-disable-line no-await-in-loop
      return out;
    }
  }

  return new SalesforceSource();
};

module.exports = { createSalesforceSource, columnOf, isoTime, pickObjects, spec, DEFAULT_OBJECTS };
