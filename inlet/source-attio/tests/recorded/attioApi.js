'use strict';
// Recorded Attio REST API (v2) for the tests, written by hand from Attio's
// own API reference (docs.attio.com), in the shape it documents; NOT
// captured from a real account.
//
// https://api.attio.com/v2, signed in with a Bearer access token. GET /self
// describes the token and answers 200 { active: false } for a token it does
// not know; every other endpoint answers 401 to such a token. Records of an
// object are POST /objects/{object}/records/query and list entries POST
// /lists/{list}/entries/query, with limit (default 500) and offset in the
// JSON body; notes are GET /notes (limit up to 50, default 10) and tasks GET
// /tasks (limit up to 1000, default 500, sort created_at:asc ...), with limit
// and offset in the query. Answers are { data: [...] }; a page shorter than
// the limit is the last. Records keep each attribute as a list of value
// objects (active_from, active_until, created_by_actor, attribute_type and
// the type's own fields). Errors as { status_code, type, code, message };
// one 429 on the way, whose Retry-After is a date, as Attio sends it.

const ORIGIN = 'https://api.attio.com';
const TOKEN = 'sample-token-for-tests';
const WS = '0f0e0d0c-0000-4000-8000-000000000001';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');

const uuid = (kind, k) => `${kind}0000-0000-4000-8000-${String(k).padStart(12, '0')}`;
// Attio writes times with nanoseconds.
const ts = (t) => new Date(t).toISOString().replace('Z', '000000Z');
const fail = (status, type, code, message) => ({ status, json: { status_code: status, type, code, message } });
const member = (k) => uuid('aaaa', k);
const actor = (k) => ({ type: 'workspace-member', id: member(k % 6) });
const value = (k, fields, type) => ({ active_from: ts(T0 + k * HOUR), active_until: null, created_by_actor: actor(k), ...fields, attribute_type: type });
const OBJECTS = [
  ['people', 'Person', 'People'],
  ['companies', 'Company', 'Companies'],
  ['deals', 'Deal', 'Deals'],
  ['users', 'User', 'Users'],
  ['workspaces', 'Workspace', 'Workspaces'],
  ['partners', 'Partner', 'Partners'],
].map(([slug, one, many], i) => ({ id: { workspace_id: WS, object_id: uuid('bbbb', i) }, api_slug: slug, singular_noun: one, plural_noun: many, created_at: ts(T0 - (400 - i) * DAY) }));
const objectId = (slug) => OBJECTS.find((o) => o.api_slug === slug).id.object_id;
const STAGES = ['Lead', 'In Progress', 'Won 🎉', 'Lost'];

const createAttioApi = () => {
  let data;
  let calls = 0;

  const record = (slug, k, values) => {
    const id = uuid(slug === 'people' ? 'cccc' : slug === 'companies' ? 'dddd' : slug === 'deals' ? 'eeee' : 'ffff', k);
    return { id: { workspace_id: WS, object_id: objectId(slug), record_id: id }, created_at: ts(T0 + k * HOUR), web_url: `https://app.attio.com/rosetta-test/${slug}/${id}`, values };
  };

  const makePerson = (k) =>
    record('people', k, {
      name: [value(k, { first_name: 'Person', last_name: String(k), full_name: `Person ${k}` }, 'personal-name')],
      email_addresses: [
        value(k, { original_email_address: `person${k}@example.com`, email_address: `person${k}@example.com`, email_domain: 'example.com', email_root_domain: 'example.com', email_local_specifier: `person${k}` }, 'email-address'),
        ...(k % 4 === 0 ? [value(k, { original_email_address: `p${k}@home.example.com`, email_address: `p${k}@home.example.com`, email_domain: 'home.example.com', email_root_domain: 'example.com', email_local_specifier: `p${k}` }, 'email-address')] : []),
      ],
      phone_numbers: k % 3 ? [value(k, { original_phone_number: `070${String(k).padStart(6, '0')}`, country_code: 'MK', phone_number: `+38970${String(k).padStart(6, '0')}` }, 'phone-number')] : [],
      job_title: [value(k, { value: k % 2 ? 'Engineer' : 'Founder' }, 'text')],
      description: k % 5 ? [] : [value(k, { value: 'Met at a meetup' }, 'text')],
      company: [value(k, { target_object: 'companies', target_record_id: uuid('dddd', k % 640) }, 'record-reference')],
      linkedin: k % 2 ? [value(k, { value: `https://linkedin.com/in/person-${k}` }, 'text')] : [],
      primary_location: k % 6 ? [] : [value(k, { line_1: null, line_2: null, line_3: null, line_4: null, locality: 'Skopje', region: null, postcode: null, country_code: 'MK', latitude: '41.99', longitude: '21.43' }, 'location')],
      created_at: [value(k, { value: ts(T0 + k * HOUR) }, 'timestamp')],
      created_by: [value(k, { referenced_actor_type: 'workspace-member', referenced_actor_id: member(k % 6) }, 'actor-reference')],
    });

  const makeCompany = (k, name = `Company ${k}`) =>
    record('companies', k, {
      name: [value(k, { value: name }, 'text')],
      domains: [value(k, { domain: `company${k}.example.com`, root_domain: 'example.com' }, 'domain')],
      description: [value(k, { value: `Makes thing ${k}` }, 'text')],
      categories: (k % 3 ? ['B2B', 'SaaS'] : ['Retail']).map((title, i) => value(k, { option: { id: { workspace_id: WS, object_id: objectId('companies'), attribute_id: uuid('9999', 1), option_id: uuid('9998', i) }, title, is_archived: false } }, 'select')),
      employee_range: [value(k, { option: { id: { workspace_id: WS, object_id: objectId('companies'), attribute_id: uuid('9999', 2), option_id: uuid('9997', k % 3) }, title: ['1-10', '11-50', '51-250'][k % 3], is_archived: false } }, 'select')],
      estimated_arr_usd: [],
      team: [value(k, { target_object: 'people', target_record_id: uuid('cccc', k) }, 'record-reference')],
      primary_location: [],
    });

  const makeDeal = (k, stage = STAGES[k % 4]) =>
    record('deals', k, {
      name: [value(k, { value: `Deal ${k}` }, 'text')],
      stage: [value(k, { status: { id: { workspace_id: WS, object_id: objectId('deals'), attribute_id: uuid('9999', 3), status_id: uuid('9996', STAGES.indexOf(stage)) }, title: stage, is_archived: false, target_time_in_status: null, celebration_enabled: stage === 'Won 🎉' } }, 'status')],
      value: [value(k, { currency_value: 1000 + 25 * k, currency_code: 'EUR' }, 'currency')],
      owner: [value(k, { referenced_actor_type: 'workspace-member', referenced_actor_id: member(k % 6) }, 'actor-reference')],
      associated_company: [value(k, { target_object: 'companies', target_record_id: uuid('dddd', k) }, 'record-reference')],
      associated_people: [value(k, { target_object: 'people', target_record_id: uuid('cccc', k) }, 'record-reference'), value(k, { target_object: 'people', target_record_id: uuid('cccc', k + 1) }, 'record-reference')],
    });

  const makePartner = (k) => record('partners', k, { name: [value(k, { value: `Partner ${k}` }, 'text')], tier: [value(k, { option: { title: ['Gold', 'Silver'][k % 2] } }, 'select')] });

  const LISTS = [
    { slug: 'sales_pipeline', name: 'Sales pipeline', parent: 'companies', count: 520 },
    { slug: 'hiring', name: 'Hiring', parent: 'people', count: 40 },
    { slug: 'investors', name: 'Investors', parent: 'companies', count: 7 },
  ].map((l, i) => ({
    ...l,
    list: { id: { workspace_id: WS, list_id: uuid('1111', i) }, api_slug: l.slug, name: l.name, parent_object: [l.parent], workspace_access: i === 2 ? null : 'read-and-write', workspace_member_access: i === 2 ? [{ workspace_member_id: member(0), level: 'full-access' }] : [], created_by_actor: actor(0), created_at: ts(T0 - (100 - i) * DAY) },
  }));

  const makeEntry = (li, k) => ({
    id: { workspace_id: WS, list_id: uuid('1111', li), entry_id: uuid(`222${li}`, k) },
    parent_record_id: uuid(LISTS[li].parent === 'people' ? 'cccc' : 'dddd', k),
    parent_object: LISTS[li].parent,
    created_at: ts(T0 + k * 2 * HOUR),
    entry_values: { stage: [value(k, { status: { title: ['Prospect', 'Qualified', 'Closed'][k % 3] } }, 'status')] },
  });

  const makeNote = (k) => ({
    id: { workspace_id: WS, note_id: uuid('3333', k) },
    parent_object: k % 2 ? 'people' : 'companies',
    parent_record_id: uuid(k % 2 ? 'cccc' : 'dddd', k),
    title: `Call ${k}`,
    meeting_id: k % 10 ? null : uuid('4444', k),
    content_plaintext: `Talked about plan ${k}.\nNext step: demo.`,
    content_markdown: `Talked about **plan ${k}**.\n\n- Next step: demo.`,
    tags: k % 3 ? [] : [{ type: 'workspace-member', workspace_member_id: member(k % 6) }],
    created_by_actor: k % 7 ? actor(k) : { type: 'api-token', id: uuid('5555', 1) },
    created_at: ts(T0 + k * 3 * HOUR),
  });

  const makeTask = (k, done = k % 4 === 0) => ({
    id: { workspace_id: WS, task_id: uuid('6666', k) },
    content_plaintext: `Follow up with @Person ${k}`,
    deadline_at: k % 5 ? ts(T0 + (k + 7) * DAY) : null,
    is_completed: done,
    completed_at: done ? ts(T0 + (k + 2) * DAY) : null,
    linked_records: [{ target_object_id: objectId('people'), target_record_id: uuid('cccc', k) }],
    assignees: [{ referenced_actor_type: 'workspace-member', referenced_actor_id: member(k % 6) }],
    created_by_actor: actor(k),
    created_at: ts(T0 + k * DAY),
  });

  const makeMember = (k) => ({ id: { workspace_id: WS, workspace_member_id: member(k) }, first_name: `First${k}`, last_name: `Last${k}`, avatar_url: k % 2 ? null : `https://example.com/a${k}.png`, email_address: `member${k}@example.com`, access_level: k === 0 ? 'admin' : k === 5 ? 'suspended' : 'member', created_at: ts(T0 - (300 - k) * DAY) });

  const build = () => {
    data = {
      members: Array.from({ length: 6 }, (_, k) => makeMember(k)),
      people: Array.from({ length: 1100 }, (_, k) => makePerson(k)),
      companies: Array.from({ length: 640 }, (_, k) => makeCompany(k)),
      deals: Array.from({ length: 120 }, (_, k) => makeDeal(k)),
      partners: Array.from({ length: 30 }, (_, k) => makePartner(k)),
      entries: LISTS.map((l, li) => Array.from({ length: l.count }, (_, k) => makeEntry(li, k))),
      notes: Array.from({ length: 130 }, (_, k) => makeNote(k)),
      tasks: Array.from({ length: 75 }, (_, k) => makeTask(k)),
    };
  };
  build();

  const page = (rows, limit, offset, max) => {
    if (!Number.isInteger(limit) || limit < 1 || limit > max) return fail(400, 'invalid_request_error', 'validation_type', `limit must be between 1 and ${max}`);
    if (!Number.isInteger(offset) || offset < 0) return fail(400, 'invalid_request_error', 'validation_type', 'offset must be 0 or more');
    return { json: { data: rows.slice(offset, offset + limit) } };
  };
  const fromBody = (req, rows, max = 1000) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    return page(rows, body.limit === undefined ? 500 : body.limit, body.offset === undefined ? 0 : body.offset, max);
  };
  const fromQuery = (req, rows, def, max) => page(rows, req.query.has('limit') ? Number(req.query.get('limit')) : def, req.query.has('offset') ? Number(req.query.get('offset')) : 0, max);

  const handler = (req) => {
    const signedIn = req.headers.authorization === `Bearer ${TOKEN}`;
    if (req.path === '/v2/self' && req.method === 'GET') {
      if (!signedIn) return { json: { active: false } };
      return { json: { active: true, scope: 'record_permission:read object_configuration:read list_entry:read list_configuration:read note:read task:read user_management:read', client_id: uuid('7777', 1), token_type: 'Bearer', exp: null, iat: Math.floor(T0 / 1000), sub: WS, aud: uuid('7777', 1), iss: 'attio.com', token_level: 'workspace', authorized_by_workspace_member_id: member(0), workspace_id: WS, workspace_name: 'Rosetta Test', workspace_slug: 'rosetta-test', workspace_logo_url: null } };
    }
    if (!signedIn) return fail(401, 'auth_error', 'unauthorized', 'The access token is invalid or has been revoked.');
    calls += 1;
    if (calls === 9) return { status: 429, headers: { 'retry-after': new Date(Date.now() + 1000).toUTCString() }, json: { status_code: 429, type: 'rate_limit_error', code: 'rate_limit_exceeded', message: 'Rate limit exceeded, please try again later' } };
    const p = req.path.replace(/^\/v2/, '');
    if (req.method === 'GET' && p === '/workspace_members') return { json: { data: data.members } };
    if (req.method === 'GET' && p === '/objects') return { json: { data: OBJECTS } };
    if (req.method === 'GET' && p === '/lists') return { json: { data: LISTS.map((l) => l.list) } };
    if (req.method === 'GET' && p === '/notes') return fromQuery(req, data.notes, 10, 50);
    if (req.method === 'GET' && p === '/tasks') {
      const sort = req.query.get('sort') || 'created_at:asc';
      if (!['created_at:asc', 'created_at:desc', 'completed_at:asc', 'completed_at:desc'].includes(sort)) return fail(400, 'invalid_request_error', 'validation_type', 'Invalid sort');
      const rows = sort === 'created_at:desc' ? data.tasks.slice().reverse() : data.tasks;
      return fromQuery(req, rows, 500, 1000);
    }
    let m = p.match(/^\/objects\/([^/]+)\/records\/query$/);
    if (m && req.method === 'POST') {
      const rows = { people: data.people, companies: data.companies, deals: data.deals, partners: data.partners, users: [], workspaces: [] }[m[1]];
      if (!rows) return fail(404, 'invalid_request_error', 'not_found', `Object with slug/ID "${m[1]}" not found.`);
      return fromBody(req, rows);
    }
    m = p.match(/^\/lists\/([^/]+)\/entries\/query$/);
    if (m && req.method === 'POST') {
      const li = LISTS.findIndex((l) => l.list.id.list_id === m[1] || l.slug === m[1]);
      if (li < 0) return fail(404, 'invalid_request_error', 'not_found', `List with slug/ID "${m[1]}" not found.`);
      return fromBody(req, data.entries[li]);
    }
    return fail(404, 'invalid_request_error', 'not_found', 'Not found');
  };

  return {
    token: TOKEN,
    handler,
    // A new person; a company renamed; a new deal; a new entry in the sales
    // pipeline; two new notes; a task completed and a new one; a new member.
    advance: () => {
      data.people.push(makePerson(1100));
      data.companies[10] = makeCompany(10, 'Company 10 Renamed');
      data.deals.push(makeDeal(120, 'Won 🎉'));
      data.entries[0].push(makeEntry(0, 520));
      data.notes.push(makeNote(130), makeNote(131));
      data.tasks[5] = { ...makeTask(5, true), completed_at: new Date().toISOString().replace('Z', '000000Z') };
      data.tasks.push(makeTask(75));
      data.members.push(makeMember(6));
    },
  };
};

module.exports = { createAttioApi, ORIGIN };
