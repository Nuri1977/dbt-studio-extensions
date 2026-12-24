'use strict';
// Recorded Qualtrics API (v3) for the tests, written by hand in the shape of
// Qualtrics' own API reference (api.qualtrics.com); NOT captured from a real
// account. Every name, address and answer in it is made up.
//
// https://fra1.qualtrics.com/API/v3, signed in with the X-API-TOKEN header
// (or a bearer token from POST /oauth2/token, client credentials). Answers
// are { result, meta: { httpStatus, requestId } }; lists are result.elements
// with result.nextPage, a whole URL, or null on the last page. Errors are
// meta.error { errorCode, errorMessage }. Responses come only as an export:
// POST /surveys/{id}/export-responses (format, compress, startDate inclusive
// and endDate exclusive on the last modified date when sortByLastModifiedDate)
// gives a progressId; GET .../export-responses/{progressId} gives status
// inProgress, then complete with a fileId; GET .../{fileId}/file gives a zip
// holding one JSON file, { responses: [{ responseId, values, labels,
// displayedFields, displayedValues }] }. One 429 on the way.

const zlib = require('node:zlib');

const HOST = 'fra1.qualtrics.com';
const ORIGIN = `https://${HOST}`;
const TOKEN = 'recorded-qualtrics-api-token-0000000000';
const CLIENT = { id: 'recorded-client-id', secret: 'recorded-client-secret' };
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const COUNTS = { surveys: 105, withResponses: 5, responses: 600, questions: 8, users: 30, groups: 4, contacts: 250, lists: 3 };

const iso = (t) => new Date(t).toISOString();
const sec = (t) => `${new Date(Math.floor(t / 1000) * 1000).toISOString().slice(0, 19)}Z`;
const ok = (result) => ({ json: { result, meta: { httpStatus: '200 - OK', requestId: 'req-0000' } } });
const fail = (status, code, message) => ({ status, json: { meta: { httpStatus: `${status}`, error: { errorCode: code, errorMessage: message }, requestId: 'req-err' } } });

// A zip archive with one deflated entry.
const zip = (name, text) => {
  const data = Buffer.from(text);
  const packed = zlib.deflateRawSync(data);
  const crc = zlib.crc32(data);
  const n = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc, 14); local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc, 16); central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(n.length, 28);
  central.writeUInt32LE(0, 42);
  const end = Buffer.alloc(22);
  const cdOffset = 30 + n.length + packed.length;
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + n.length, 12); end.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, n, packed, central, n, end]);
};

const createQualtricsApi = () => {
  let calls = 0;
  let jobs = 0;
  const exportsById = new Map();
  const NOW = Date.now();
  const surveyId = (k) => `SV_${String(k).padStart(4, '0')}abcdefghij`;
  const survey = (k) => ({ id: surveyId(k), name: `Survey ${k}`, ownerId: `UR_owner${k % 3}`, lastModified: iso(T0 + k * DAY), creationDate: iso(T0 - 100 * DAY + k * DAY), isActive: k % 7 !== 0 });
  // Responses of the first five surveys, the newest an hour before now.
  const response = (s, k, modified) => ({
    responseId: `R_${s}x${String(k).padStart(5, '0')}`,
    values: {
      startDate: iso(modified - 600000), endDate: iso(modified - 60000), recordedDate: iso(modified - 60000), lastModifiedDate: iso(modified), status: k % 40 === 0 ? 1 : 0,
      ipAddress: `198.51.100.${k % 250}`, progress: k % 9 === 0 ? 60 : 100, duration: 540, finished: k % 9 === 0 ? 0 : 1,
      locationLatitude: '50.1109', locationLongitude: '8.6821', distributionChannel: k % 2 ? 'anonymous' : 'email', userLanguage: 'EN',
      ...(k % 2 ? {} : { recipientEmail: `person${k}@example.com`, recipientFirstName: 'Person', recipientLastName: String(k), externalDataReference: `ext-${k}` }),
      QID1: (k % 5) + 1, QID2_TEXT: `Comment ${k}`,
    },
    labels: { status: 'IP Address', finished: k % 9 === 0 ? 'False' : 'True', QID1: ['Very poor', 'Poor', 'Fair', 'Good', 'Very good'][k % 5] },
    displayedFields: ['QID1', 'QID2_TEXT'],
    displayedValues: { QID1: [1, 2, 3, 4, 5] },
  });
  const span = NOW - HOUR - T0;
  const data = {
    surveys: Array.from({ length: COUNTS.surveys }, (_, k) => survey(k)),
    responses: new Map(Array.from({ length: COUNTS.withResponses }, (_, s) => [surveyId(s), Array.from({ length: COUNTS.responses }, (__, k) => response(s, k, T0 + Math.floor((k * span) / (COUNTS.responses - 1))))])),
    users: Array.from({ length: COUNTS.users }, (_, k) => ({ id: `UR_user${k}`, username: `user${k}#acme`, email: `user${k}@example.com`, firstName: 'User', lastName: String(k), userType: 'UT_BRANDADMIN', divisionId: k % 2 ? 'DV_one' : null, accountStatus: k % 10 === 9 ? 'disabled' : 'active' })),
    groups: Array.from({ length: COUNTS.groups }, (_, k) => ({ id: `GR_group${k}`, name: `Group ${k}` })),
    contacts: Array.from({ length: COUNTS.contacts }, (_, k) => ({ contactId: `CID_${k}`, firstName: 'Contact', lastName: String(k), email: `contact${k}@example.com`, phone: k % 3 ? null : '+10000000000', extRef: `crm-${k}`, language: 'EN', unsubscribed: k % 25 === 0 })),
  };
  const distribution = (s, k) => ({ id: `EMD_${s}x${k}`, parentDistributionId: null, ownerId: 'UR_owner0', organizationId: 'acme', requestStatus: 'Done', requestType: k ? 'Reminder' : 'Invite', sendDate: iso(T0 + s * DAY), createdDate: iso(T0 + s * DAY - HOUR), modifiedDate: iso(T0 + s * DAY), headers: { fromEmail: 'noreply@example.com', fromName: 'Acme', replyToEmail: 'reply@example.com', subject: `Tell us, ${s}` }, recipients: { mailingListId: 'CG_list0', contactId: null, libraryId: 'UR_owner0', sampleId: null }, message: { libraryId: 'UR_owner0', messageId: 'MS_x', messageText: null }, surveyLink: { surveyId: surveyId(s), expirationDate: iso(T0 + 365 * DAY), linkType: 'Individual' }, embeddedData: null, stats: { sent: 100, failed: 0, started: 40, bounced: 1, opened: 60, skipped: 0, finished: 30, complaints: 0, blocked: 0 } });

  const page = (rows, query, url, size = 100) => {
    const offset = Number(query.get('offset') || 0);
    const next = offset + size < rows.length ? `${ORIGIN}${url}${url.includes('?') ? '&' : '?'}offset=${offset + size}` : null;
    return ok({ elements: rows.slice(offset, offset + size), nextPage: next });
  };

  const handler = (req) => {
    calls += 1;
    if (req.path === '/oauth2/token') {
      const auth = `Basic ${Buffer.from(`${CLIENT.id}:${CLIENT.secret}`).toString('base64')}`;
      if (req.headers.authorization !== auth) return { status: 401, json: { error: 'invalid_client', error_description: 'Client authentication failed' } };
      return { json: { access_token: 'recorded-bearer', token_type: 'Bearer', expires_in: 3599, scope: 'read:surveys' } };
    }
    const signedIn = req.headers['x-api-token'] === TOKEN || req.headers.authorization === 'Bearer recorded-bearer';
    if (!signedIn) return fail(401, 'AUTH_6.0', 'Authentication failed.');
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, ...fail(429, 'TOO_MANY', 'Too many requests') };
    const p = req.path.replace(/^\/API\/v3/, '');
    if (p === '/whoami') return ok({ userName: 'reader#acme', userId: 'UR_reader', email: 'reader@example.com', brandId: 'acme', datacenter: 'fra1' });
    if (p === '/surveys') return page(data.surveys, req.query, '/API/v3/surveys');
    if (p === '/users') return page(data.users, req.query, '/API/v3/users');
    if (p === '/groups') return page(data.groups, req.query, '/API/v3/groups');
    if (p === '/directories') return ok({ elements: [{ directoryId: 'POOL_main', name: 'Main directory', contactCount: data.contacts.length, isDefault: true, deduplicationCriteria: { email: true } }], nextPage: null });
    if (p === '/directories/POOL_main/mailinglists') return ok({ elements: Array.from({ length: COUNTS.lists }, (_, k) => ({ mailingListId: `CG_list${k}`, name: `List ${k}`, ownerId: 'UR_owner0', contactCount: 80, creationDate: T0 + k * DAY, lastModifiedDate: T0 + k * DAY })), nextPage: null });
    if (p === '/directories/POOL_main/contacts') {
      if (req.query.get('pageSize') !== '100') return fail(400, 'BAD', 'pageSize');
      return page(data.contacts, req.query, '/API/v3/directories/POOL_main/contacts?pageSize=100');
    }
    if (p === '/distributions') {
      const s = data.surveys.findIndex((x) => x.id === req.query.get('surveyId'));
      if (s < 0) return fail(400, 'BAD_SURVEY', 'Invalid surveyId');
      return ok({ elements: s < 10 ? [distribution(s, 0), distribution(s, 1)] : [], nextPage: null });
    }
    let m = /^\/survey-definitions\/(SV_\w+)\/questions$/.exec(p);
    if (m) {
      if (!data.surveys.some((x) => x.id === m[1])) return fail(404, 'NOT_FOUND', 'Survey not found');
      return ok({ elements: Array.from({ length: COUNTS.questions }, (_, q) => ({ QuestionID: `QID${q + 1}`, DataExportTag: `Q${q + 1}`, QuestionType: q % 2 ? 'TE' : 'MC', Selector: q % 2 ? 'SL' : 'SAVR', SubSelector: q % 2 ? null : 'TX', QuestionText: `Question ${q + 1}`, QuestionDescription: `Question ${q + 1}`, ...(q % 2 ? {} : { Choices: { 1: { Display: 'Yes' }, 2: { Display: 'No' } }, ChoiceOrder: ['1', '2'] }), Validation: { Settings: { ForceResponse: 'OFF' } }, Configuration: { QuestionDescriptionOption: 'UseText' } })) });
    }
    m = /^\/surveys\/(SV_\w+)\/export-responses(?:\/([^/]+))?(\/file)?$/.exec(p);
    if (m) {
      const [, sid, id, file] = m;
      if (!data.surveys.some((x) => x.id === sid)) return fail(404, 'NOT_FOUND', 'Survey not found');
      if (req.method === 'POST' && !id) {
        const b = req.body || {};
        if (b.format !== 'json') return fail(400, 'BAD_FORMAT', 'format');
        if (b.endDate && !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(b.endDate)) return fail(400, 'BAD_DATE', 'endDate');
        jobs += 1;
        const progressId = `ES_job${jobs}`;
        const fileId = `file-${jobs}`;
        const rows = (data.responses.get(sid) || []).filter((r) => (!b.startDate || r.values.lastModifiedDate >= iso(Date.parse(b.startDate))) && (!b.endDate || r.values.lastModifiedDate < iso(Date.parse(b.endDate))));
        exportsById.set(progressId, { polls: 0, fileId, sid });
        exportsById.set(fileId, { body: zip(`${sid}.json`, JSON.stringify({ responses: rows })), compress: b.compress !== false, sid });
        return ok({ progressId, percentComplete: 0, status: 'inProgress' });
      }
      if (id && !file) {
        const job = exportsById.get(id);
        if (!job || job.sid !== sid) return fail(404, 'NOT_FOUND', 'No such export');
        job.polls += 1;
        return ok(job.polls < 2 ? { percentComplete: 50, status: 'inProgress' } : { percentComplete: 100, status: 'complete', fileId: job.fileId });
      }
      if (id && file) {
        const f = exportsById.get(id);
        if (!f || f.sid !== sid) return fail(404, 'NOT_FOUND', 'No such file');
        return { text: f.body, headers: { 'content-type': 'application/zip' } };
      }
    }
    return fail(404, 'NOT_FOUND', `Not found: ${p}`);
  };

  return {
    token: TOKEN,
    client: CLIENT,
    handler,
    data: () => data,
    surveyId,
    // Five new responses in survey 0, two edited in survey 1, a new survey,
    // a new contact.
    advance: () => {
      const now = Date.now();
      const r0 = data.responses.get(surveyId(0));
      for (let j = 0; j < 5; j += 1) r0.push(response(0, COUNTS.responses + j, now - (5 - j) * 5 * MINUTE));
      const r1 = data.responses.get(surveyId(1));
      for (const k of [10, 20]) r1[k].values.lastModifiedDate = iso(now - 10 * MINUTE);
      data.surveys.push(survey(COUNTS.surveys));
      data.contacts.push({ contactId: `CID_${COUNTS.contacts}`, firstName: 'Contact', lastName: 'new', email: 'new@example.com', phone: null, extRef: null, language: 'EN', unsubscribed: false });
    },
  };
};

module.exports = { createQualtricsApi, ORIGIN, HOST, sec };
