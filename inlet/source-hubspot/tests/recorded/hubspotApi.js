'use strict';
// Recorded HubSpot API for the tests: properties, records, owners, pipelines
// and associations in the shape HubSpot's API reference documents, made into
// a few hundred records with different ids and change times, served the way
// the endpoints answer: the CRM search (filterGroups with GTE on the
// last-modified property, one ascending sort, limit up to 200, `after`
// offsets, a 400 past the search's 10,000-result limit), batch association
// reads (207 with errors for records with no links), owners paging, the
// OAuth token endpoint, and a 403 for an object the token has no scope for.
// Not captured from a real account.

const TOKEN = 'pat-eu1-recorded-0000';
const OAUTH = { client_id: 'client-recorded', client_secret: 'secret-recorded', refresh_token: 'refresh-recorded' };
const T0 = Date.parse('2025-01-01T00:00:00Z');
const HOUR = 3600000;
const PORTAL = 145009876;

const prop = (name, type, fieldType, label, extra = {}) => ({ name, label: label || name, type, fieldType, groupName: 'info', description: '', hidden: false, displayOrder: -1, calculated: false, externalOptions: false, hasUniqueValue: name === 'hs_object_id', formField: false, modificationMetadata: { archivable: true, readOnlyDefinition: true, readOnlyValue: false }, createdAt: '2020-01-01T00:00:00Z', updatedAt: '2024-06-01T00:00:00Z', options: [], ...extra });
const enumProp = (name, label, values) => prop(name, 'enumeration', 'select', label, { options: values.map((v, i) => ({ label: v, value: v, displayOrder: i, hidden: false })) });
const base = (cursor) => [prop('hs_object_id', 'number', 'number', 'Record ID'), prop('createdate', 'datetime', 'date', 'Create date'), prop(cursor, 'datetime', 'date', 'Last modified date'), prop('hubspot_owner_id', 'enumeration', 'select', 'Owner')];

const PROPERTIES = {
  contacts: [...base('lastmodifieddate'), prop('email', 'string', 'text', 'Email'), prop('firstname', 'string', 'text', 'First name'), prop('lastname', 'string', 'text', 'Last name'), prop('phone', 'string', 'phonenumber', 'Phone'), prop('city', 'string', 'text', 'City'), prop('country', 'string', 'text', 'Country'), enumProp('lifecyclestage', 'Lifecycle stage', ['subscriber', 'lead', 'marketingqualifiedlead', 'opportunity', 'customer']), prop('hs_email_optout', 'bool', 'booleancheckbox', 'Unsubscribed'), prop('num_associated_deals', 'number', 'number', 'Associated deals'), prop('date_of_birth', 'date', 'date', 'Date of birth'), prop('hs_analytics_source', 'enumeration', 'select', 'Original source')],
  companies: [...base('hs_lastmodifieddate'), prop('name', 'string', 'text', 'Name'), prop('domain', 'string', 'text', 'Domain'), prop('industry', 'enumeration', 'select', 'Industry'), prop('numberofemployees', 'number', 'number', 'Employees'), prop('annualrevenue', 'number', 'number', 'Annual revenue'), prop('city', 'string', 'text', 'City'), prop('country', 'string', 'text', 'Country'), prop('is_public', 'bool', 'booleancheckbox', 'Is public')],
  deals: [...base('hs_lastmodifieddate'), prop('dealname', 'string', 'text', 'Deal name'), prop('amount', 'number', 'number', 'Amount'), prop('dealstage', 'enumeration', 'radio', 'Deal stage'), prop('pipeline', 'enumeration', 'select', 'Pipeline'), prop('closedate', 'datetime', 'date', 'Close date'), prop('hs_is_closed_won', 'bool', 'calculation_equation', 'Is closed won'), prop('deal_currency_code', 'enumeration', 'select', 'Currency')],
  tickets: [...base('hs_lastmodifieddate'), prop('subject', 'string', 'text', 'Ticket name'), prop('content', 'string', 'textarea', 'Description'), prop('hs_pipeline', 'enumeration', 'select', 'Pipeline'), prop('hs_pipeline_stage', 'enumeration', 'select', 'Ticket status'), enumProp('hs_ticket_priority', 'Priority', ['LOW', 'MEDIUM', 'HIGH', 'URGENT']), prop('closed_date', 'datetime', 'date', 'Close date')],
  products: [...base('hs_lastmodifieddate'), prop('name', 'string', 'text', 'Name'), prop('price', 'number', 'number', 'Unit price'), prop('hs_sku', 'string', 'text', 'SKU'), prop('description', 'string', 'textarea', 'Description'), prop('hs_recurring_billing_period', 'string', 'text', 'Term')],
  line_items: [...base('hs_lastmodifieddate'), prop('name', 'string', 'text', 'Name'), prop('quantity', 'number', 'number', 'Quantity'), prop('price', 'number', 'number', 'Unit price'), prop('amount', 'number', 'calculation_equation', 'Net price'), prop('hs_product_id', 'number', 'number', 'Product ID')],
  calls: [...base('hs_lastmodifieddate'), prop('hs_timestamp', 'datetime', 'date', 'Activity date'), prop('hs_call_title', 'string', 'text', 'Call title'), prop('hs_call_duration', 'number', 'number', 'Duration (ms)'), prop('hs_call_direction', 'enumeration', 'select', 'Direction'), prop('hs_call_disposition', 'string', 'text', 'Outcome')],
  emails: [...base('hs_lastmodifieddate'), prop('hs_timestamp', 'datetime', 'date', 'Activity date'), prop('hs_email_subject', 'string', 'text', 'Subject'), prop('hs_email_direction', 'enumeration', 'select', 'Direction'), prop('hs_email_status', 'enumeration', 'select', 'Status')],
  meetings: [...base('hs_lastmodifieddate'), prop('hs_timestamp', 'datetime', 'date', 'Activity date'), prop('hs_meeting_title', 'string', 'text', 'Title'), prop('hs_meeting_start_time', 'datetime', 'date', 'Start'), prop('hs_meeting_end_time', 'datetime', 'date', 'End'), prop('hs_meeting_outcome', 'enumeration', 'select', 'Outcome')],
  notes: [...base('hs_lastmodifieddate'), prop('hs_timestamp', 'datetime', 'date', 'Activity date'), prop('hs_note_body', 'string', 'html', 'Note body')],
  tasks: [...base('hs_lastmodifieddate'), prop('hs_timestamp', 'datetime', 'date', 'Due date'), prop('hs_task_subject', 'string', 'text', 'Subject'), enumProp('hs_task_status', 'Status', ['NOT_STARTED', 'IN_PROGRESS', 'WAITING', 'COMPLETED']), prop('hs_task_priority', 'enumeration', 'select', 'Priority')],
  '2-3456789': [...base('hs_lastmodifieddate'), prop('pet_name', 'string', 'text', 'Pet name'), prop('species', 'enumeration', 'select', 'Species'), prop('weight_kg', 'number', 'number', 'Weight (kg)'), prop('adopted', 'bool', 'booleancheckbox', 'Adopted')],
};
const COUNTS = { contacts: 320, companies: 85, deals: 150, tickets: 60, products: 12, line_items: 210, quotes: 0, calls: 40, emails: 55, meetings: 30, notes: 45, tasks: 50, '2-3456789': 25 };
const CURSOR = (type) => (type === 'contacts' ? 'lastmodifieddate' : 'hs_lastmodifieddate');
const ID_BASE = { contacts: 1000, companies: 2000, deals: 3000, tickets: 4000, products: 5000, line_items: 6000, calls: 7000, emails: 8000, meetings: 9000, notes: 10000, tasks: 11000, '2-3456789': 12000 };
const STAGES = ['appointmentscheduled', 'qualifiedtobuy', 'presentationscheduled', 'contractsent', 'closedwon', 'closedlost'];

// The value of one property of record i, as HubSpot sends it (text).
const valueOf = (type, name, i, created) => {
  const iso = (t) => new Date(t).toISOString().replace('.000Z', 'Z');
  switch (name) {
    case 'hs_object_id':
      return String(ID_BASE[type] + i);
    case 'createdate':
      return iso(created);
    case 'hubspot_owner_id':
      return String(70000 + (i % 8));
    case 'email':
      return `contact${i}@example.com`;
    case 'firstname':
      return ['Ana', 'Marko', 'Elena', 'Petar', 'Sara'][i % 5];
    case 'lastname':
      return `Example${i}`;
    case 'phone':
      return i % 3 ? `+389 70 ${String(100000 + i).slice(-6)}` : '';
    case 'city':
      return ['Skopje', 'Bitola', 'Ohrid', 'Berlin', 'Vienna'][i % 5];
    case 'country':
      return i % 5 < 3 ? 'North Macedonia' : i % 5 === 3 ? 'Germany' : 'Austria';
    case 'lifecyclestage':
      return ['subscriber', 'lead', 'marketingqualifiedlead', 'opportunity', 'customer'][i % 5];
    case 'hs_email_optout':
      return i % 10 === 0 ? 'true' : 'false';
    case 'num_associated_deals':
      return String(i % 4);
    case 'date_of_birth':
      return i % 4 ? '' : `19${70 + (i % 30)}-0${1 + (i % 9)}-15`;
    case 'hs_analytics_source':
      return ['ORGANIC_SEARCH', 'DIRECT_TRAFFIC', 'PAID_SEARCH', 'EMAIL_MARKETING'][i % 4];
    case 'name':
      return type === 'companies' ? `Company ${i}` : type === 'products' ? `Product ${i}` : `Line item ${i}`;
    case 'domain':
      return `company${i}.example.com`;
    case 'industry':
      return ['COMPUTER_SOFTWARE', 'RETAIL', 'FINANCIAL_SERVICES'][i % 3];
    case 'numberofemployees':
      return String(10 * (1 + (i % 50)));
    case 'annualrevenue':
      return String(250000 + i * 1000);
    case 'is_public':
      return i % 7 === 0 ? 'true' : 'false';
    case 'dealname':
      return `Deal ${i}`;
    case 'amount':
      return type === 'deals' ? String(1000 + i * 37.5) : String((1 + (i % 3)) * (19.99 + (i % 12)));
    case 'dealstage':
      return STAGES[i % STAGES.length];
    case 'pipeline':
      return i % 4 === 0 ? '7654321' : 'default';
    case 'closedate':
      return iso(created + 30 * 24 * HOUR);
    case 'hs_is_closed_won':
      return STAGES[i % STAGES.length] === 'closedwon' ? 'true' : 'false';
    case 'deal_currency_code':
      return 'EUR';
    case 'subject':
      return `Ticket ${i}: cannot sign in`;
    case 'content':
      return 'The customer reports that the sign-in page does not load.';
    case 'hs_pipeline':
      return '0';
    case 'hs_pipeline_stage':
      return String(1 + (i % 4));
    case 'hs_ticket_priority':
      return ['LOW', 'MEDIUM', 'HIGH', 'URGENT'][i % 4];
    case 'closed_date':
      return i % 4 === 3 ? iso(created + 48 * HOUR) : '';
    case 'price':
      return String(19.99 + (i % 12));
    case 'hs_sku':
      return `SKU-${1000 + i}`;
    case 'description':
      return 'A sample product.';
    case 'hs_recurring_billing_period':
      return i % 2 ? 'P12M' : '';
    case 'quantity':
      return String(1 + (i % 3));
    case 'hs_product_id':
      return String(ID_BASE.products + 1 + (i % 12));
    case 'hs_timestamp':
      return iso(created + HOUR);
    case 'hs_call_title':
      return `Call ${i}`;
    case 'hs_call_duration':
      return String(60000 + i * 1000);
    case 'hs_call_direction':
    case 'hs_email_direction':
      return i % 2 ? 'OUTBOUND' : 'INBOUND';
    case 'hs_call_disposition':
      return 'f240bbac-87c9-4f6e-bf70-924b57d47db7';
    case 'hs_email_subject':
      return `Re: proposal ${i}`;
    case 'hs_email_status':
      return 'SENT';
    case 'hs_meeting_title':
      return `Meeting ${i}`;
    case 'hs_meeting_start_time':
      return iso(created + 24 * HOUR);
    case 'hs_meeting_end_time':
      return iso(created + 25 * HOUR);
    case 'hs_meeting_outcome':
      return 'COMPLETED';
    case 'hs_note_body':
      return `<p>Note ${i}: followed up by phone.</p>`;
    case 'hs_task_subject':
      return `Follow up ${i}`;
    case 'hs_task_status':
      return ['NOT_STARTED', 'IN_PROGRESS', 'WAITING', 'COMPLETED'][i % 4];
    case 'hs_task_priority':
      return ['LOW', 'MEDIUM', 'HIGH'][i % 3];
    case 'pet_name':
      return ['Bobi', 'Maca', 'Rex', 'Luna'][i % 4];
    case 'species':
      return i % 2 ? 'cat' : 'dog';
    case 'weight_kg':
      return String(3 + (i % 20) * 1.5);
    case 'adopted':
      return i % 3 ? 'true' : 'false';
    default:
      return null;
  }
};

const make = (type, i, created, updated) => ({ id: String(ID_BASE[type] + i), i, created, updated, archived: false });

const createHubspotApi = ({ searchCap = 10000 } = {}) => {
  let data;
  let accessToken = TOKEN;
  let issued = 0;
  const build = () => {
    data = {};
    for (const [type, count] of Object.entries(COUNTS)) {
      data[type] = [];
      for (let i = 1; i <= count; i += 1) {
        const created = T0 + i * 7 * HOUR + ID_BASE[type] * 1000;
        data[type].push(make(type, i, created, created + (i % 5) * HOUR));
      }
    }
  };
  build();

  const record = (type, r, wanted) => {
    const cursor = CURSOR(type);
    const iso = (t) => new Date(t).toISOString();
    const properties = { hs_object_id: r.id, createdate: iso(r.created), [cursor]: iso(r.updated) };
    for (const name of wanted || []) {
      if (name === cursor) continue;
      const v = name === 'createdate' ? iso(r.created) : valueOf(type, name, r.i, r.created);
      properties[name] = v === '' ? null : v;
    }
    return { id: r.id, properties, createdAt: iso(r.created), updatedAt: iso(r.updated), archived: r.archived };
  };

  // Linked records for associations: contact i → company (i % 85) + 1, deals and tickets → a company and two contacts, line items → a deal.
  const links = (from, to, id) => {
    const i = Number(id) - ID_BASE[from];
    if (from === 'contacts' && to === 'companies') return i % 9 === 0 ? [] : [ID_BASE.companies + 1 + (i % 85)];
    if ((from === 'deals' || from === 'tickets') && to === 'companies') return [ID_BASE.companies + 1 + (i % 85)];
    if ((from === 'deals' || from === 'tickets') && to === 'contacts') return [ID_BASE.contacts + 1 + (i % 320), ID_BASE.contacts + 1 + ((i + 7) % 320)];
    if (from === 'line_items' && to === 'deals') return [ID_BASE.deals + 1 + (i % 150)];
    return [];
  };

  const unauthorized = { status: 401, json: { status: 'error', message: 'Authentication credentials not found. This API supports OAuth 2.0 authentication and you can find more details at https://developers.hubspot.com/docs/methods/auth/oauth-overview', correlationId: 'c0ffee00-0000-4000-8000-000000000001', category: 'INVALID_AUTHENTICATION' } };

  const handler = (req) => {
    if (req.method === 'POST' && req.path === '/oauth/v1/token') {
      const b = req.body || {};
      if (b.grant_type !== 'refresh_token' || b.client_id !== OAUTH.client_id || b.client_secret !== OAUTH.client_secret || b.refresh_token !== OAUTH.refresh_token) {
        return { status: 400, json: { status: 'BAD_REFRESH_TOKEN', message: 'missing or unknown refresh token', correlationId: 'c0ffee00-0000-4000-8000-000000000002' } };
      }
      issued += 1;
      accessToken = `oauth-access-${issued}`;
      return { json: { token_type: 'bearer', refresh_token: OAUTH.refresh_token, access_token: accessToken, expires_in: 1800 } };
    }
    const auth = String(req.headers.authorization || '');
    if (auth !== `Bearer ${TOKEN}` && auth !== `Bearer ${accessToken}`) return unauthorized;

    if (req.path === '/account-info/v3/details') {
      return { json: { portalId: PORTAL, accountType: 'STANDARD', timeZone: 'Europe/Skopje', companyCurrency: 'EUR', additionalCurrencies: [], utcOffset: '+01:00', utcOffsetMilliseconds: 3600000, uiDomain: 'app-eu1.hubspot.com', dataHostingLocation: 'eu1' } };
    }
    if (req.path === '/crm/v3/schemas') {
      return { json: { results: [{ id: '3456789', name: 'pets', labels: { singular: 'Pet', plural: 'Pets' }, objectTypeId: '2-3456789', fullyQualifiedName: `p${PORTAL}_pets`, primaryDisplayProperty: 'pet_name', requiredProperties: ['pet_name'], searchableProperties: ['pet_name'], archived: false, createdAt: '2024-03-01T10:00:00Z', updatedAt: '2024-03-01T10:00:00Z', properties: PROPERTIES['2-3456789'] }] } };
    }
    let m = req.path.match(/^\/crm\/v3\/properties\/([^/]+)$/);
    if (m) {
      const type = decodeURIComponent(m[1]);
      if (type === 'quotes') return { status: 403, json: { status: 'error', message: 'This app hasn\'t been granted all required scopes to make this call. Read more about required scopes here: https://developers.hubspot.com/scopes.', correlationId: 'c0ffee00-0000-4000-8000-000000000003', errors: [{ message: 'One or more of the following scopes are required.', context: { requiredGranularScopes: ['crm.objects.quotes.read'] } }], category: 'MISSING_SCOPES' } };
      if (!PROPERTIES[type]) return { status: 400, json: { status: 'error', message: `Unable to infer object type from: ${type}`, category: 'VALIDATION_ERROR' } };
      return { json: { results: PROPERTIES[type] } };
    }
    m = req.path.match(/^\/crm\/v3\/objects\/([^/]+)\/search$/);
    if (m && req.method === 'POST') {
      const type = decodeURIComponent(m[1]);
      if (!data[type]) return { status: 400, json: { status: 'error', message: `Unable to infer object type from: ${type}`, category: 'VALIDATION_ERROR' } };
      const b = req.body || {};
      const limit = Number(b.limit || 10);
      if (limit > 200) return { status: 400, json: { status: 'error', message: 'limit must be less than or equal to 200', category: 'VALIDATION_ERROR' } };
      const after = Number(b.after || 0);
      if (after >= searchCap) return { status: 400, json: { status: 'error', message: `Paging through more than ${searchCap} results is not supported.`, category: 'VALIDATION_ERROR' } };
      const cursor = CURSOR(type);
      let rows = data[type].slice();
      for (const group of b.filterGroups || []) {
        for (const f of group.filters || []) {
          if (f.propertyName !== cursor || f.operator !== 'GTE') return { status: 400, json: { status: 'error', message: `filter not recorded: ${JSON.stringify(f)}`, category: 'VALIDATION_ERROR' } };
          rows = rows.filter((r) => r.updated >= Number(f.value));
        }
      }
      const sort = (b.sorts || [])[0];
      if (sort && sort.propertyName === cursor) rows.sort((x, y) => (x.updated - y.updated) * (sort.direction === 'DESCENDING' ? -1 : 1) || Number(x.id) - Number(y.id));
      const page = rows.slice(after, after + limit);
      const next = after + limit < rows.length ? { next: { after: String(after + limit), link: `?after=${after + limit}` } } : undefined;
      return { json: { total: Math.min(rows.length, searchCap), results: page.map((r) => record(type, r, b.properties)), ...(next ? { paging: next } : {}) } };
    }
    m = req.path.match(/^\/crm\/v4\/associations\/([^/]+)\/([^/]+)\/batch\/read$/);
    if (m && req.method === 'POST') {
      const [, from, to] = m;
      const results = [];
      const errors = [];
      for (const { id } of (req.body && req.body.inputs) || []) {
        const ids = links(from, to, id);
        if (ids.length) results.push({ from: { id: String(id) }, to: ids.map((toObjectId) => ({ toObjectId, associationTypes: [{ category: 'HUBSPOT_DEFINED', typeId: 1, label: 'Primary' }] })) });
        else errors.push({ status: 'error', category: 'OBJECT_NOT_FOUND', subCategory: 'crm.associations.NO_ASSOCIATIONS_FOUND', message: `No ${to} is associated with ${from} ${id}.`, context: { fromObjectId: [String(id)] } });
      }
      return { status: errors.length ? 207 : 200, json: { status: 'COMPLETE', results, ...(errors.length ? { numErrors: errors.length, errors } : {}), startedAt: new Date().toISOString(), completedAt: new Date().toISOString() } };
    }
    if (req.path === '/crm/v3/owners') {
      const archived = req.query.get('archived') === 'true';
      const all = archived
        ? [{ id: '70099', email: 'former@example.com', firstName: 'Former', lastName: 'Owner', userIdIncludingInactive: 9100099, archived: true, createdAt: '2023-01-01T00:00:00Z', updatedAt: '2024-01-01T00:00:00Z', teams: [] }]
        : Array.from({ length: 8 }, (_, k) => ({ id: String(70000 + k), email: `owner${k}@example.com`, firstName: ['Ana', 'Marko', 'Elena', 'Petar'][k % 4], lastName: `Owner${k}`, userId: 9100000 + k, userIdIncludingInactive: 9100000 + k, archived: false, createdAt: '2023-05-01T09:00:00Z', updatedAt: '2025-02-01T09:00:00Z', teams: [{ id: '501', name: 'Sales', primary: true }] }));
      const limit = Number(req.query.get('limit') || 100);
      const after = Number(req.query.get('after') || 0);
      const page = all.slice(after, after + Math.min(limit, 5)); // pages of 5 here, so paging is used
      const more = after + page.length < all.length;
      return { json: { results: page, ...(more ? { paging: { next: { after: String(after + page.length), link: '' } } } : {}) } };
    }
    m = req.path.match(/^\/crm\/v3\/pipelines\/(deals|tickets)$/);
    if (m) {
      const stage = (id, label, order, meta) => ({ id, label, displayOrder: order, metadata: meta, archived: false, createdAt: '2023-01-01T00:00:00Z', updatedAt: '2023-01-01T00:00:00Z', writePermissions: 'CRM_PERMISSIONS_ENFORCEMENT' });
      const results = m[1] === 'deals'
        ? [
          { id: 'default', label: 'Sales Pipeline', displayOrder: 0, archived: false, createdAt: '2023-01-01T00:00:00Z', updatedAt: '2024-05-01T00:00:00Z', stages: STAGES.map((s, k) => stage(s, s, k, { probability: String(k === 4 ? 1.0 : k === 5 ? 0.0 : (k + 1) / 10), isClosed: String(k >= 4) })) },
          { id: '7654321', label: 'Renewals', displayOrder: 1, archived: false, createdAt: '2024-01-01T00:00:00Z', updatedAt: '2024-05-01T00:00:00Z', stages: [stage('11', 'Up for renewal', 0, { probability: '0.5', isClosed: 'false' }), stage('12', 'Renewed', 1, { probability: '1.0', isClosed: 'true' })] },
        ]
        : [{ id: '0', label: 'Support Pipeline', displayOrder: 0, archived: false, createdAt: '2023-01-01T00:00:00Z', updatedAt: '2023-01-01T00:00:00Z', stages: [stage('1', 'New', 0, { ticketState: 'OPEN' }), stage('2', 'Waiting on contact', 1, { ticketState: 'OPEN' }), stage('3', 'Waiting on us', 2, { ticketState: 'OPEN' }), stage('4', 'Closed', 3, { ticketState: 'CLOSED' })] }];
      return { json: { results } };
    }
    return { status: 404, json: { status: 'error', message: `No route for ${req.method} ${req.path}`, category: 'OBJECT_NOT_FOUND' } };
  };

  return {
    token: TOKEN,
    oauth: OAUTH,
    handler,
    // A working account a while later: new records, changed ones, and an
    // expired OAuth token (the next call is refused once, then a new token).
    advance: () => {
      const now = Date.now() - 60000;
      const add = { contacts: 4, deals: 1, tickets: 2, notes: 5, '2-3456789': 1 };
      for (const [type, k] of Object.entries(add)) {
        const start = data[type].length;
        for (let j = 1; j <= k; j += 1) data[type].push(make(type, start + j, now - 3600000 + j * 1000, now - k * 1000 + j * 100));
      }
      const change = { contacts: [5, 17], deals: [2, 40, 41], companies: [9] };
      for (const [type, list] of Object.entries(change)) for (const i of list) data[type][i - 1].updated = now - 500 + i;
      accessToken = 'expired';
    },
    data: () => data,
    COUNTS,
  };
};

module.exports = { createHubspotApi, COUNTS, TOKEN, OAUTH };
