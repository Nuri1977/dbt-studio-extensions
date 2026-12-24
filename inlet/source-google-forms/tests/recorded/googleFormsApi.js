'use strict';
// Recorded Google Forms API (v1) and Google Drive API (v3) for the tests,
// written by hand from Google's API references; sample data, NOT captured
// from a real account. Every name and address is made up (example.com).
//
// Drive, https://www.googleapis.com/drive/v3: files.list (GET /files) with q
// (mimeType = '...' and trashed = false), orderBy, pageSize, pageToken and
// fields (a partial response: without fields only kind, id, name and
// mimeType come back), answered { kind: 'drive#fileList', files,
// nextPageToken, incompleteSearch }. Drive may answer fewer files than
// pageSize while nextPageToken is there, and this one gives at most four a
// page. files.get (GET /files/{id}) gives one file, or 404 notFound.
//
// Forms, https://forms.googleapis.com/v1: forms.get (GET /forms/{formId})
// gives the Form ({ formId, info, settings, items, revisionId, responderUri,
// linkedSheetId, publishSettings }); forms.responses.list (GET
// /forms/{formId}/responses) takes filter (only "timestamp > T" or
// "timestamp >= T", T in RFC 3339 UTC), pageSize (5000 when 0 or left out)
// and pageToken (which must come with the same filter), and answers {
// responses, nextPageToken }; it may answer fewer than pageSize, and this
// one gives at most 500 a page. Responses carry responseId, createTime,
// lastSubmittedTime, respondentEmail (when the form collects it),
// totalScore (quizzes) and answers keyed by question ID ({ questionId,
// textAnswers: { answers: [{ value }] } or fileUploadAnswers, grade }); the
// list leaves out formId. Errors are Google's { error: { code, message,
// status, errors } }, with one 429 on the way. Google's token endpoint
// takes a service account's signed JWT (checked against a key pair made for
// this run) or a refresh token.

const crypto = require('node:crypto');

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const CLIENT = { id: 'recorded-forms.apps.googleusercontent.com', secret: 'recorded-forms-secret', refresh: 'recorded-forms-refresh-token' };
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const SERVICE_ACCOUNT = {
  type: 'service_account',
  project_id: 'rosetta-recorded',
  private_key_id: 'recorded',
  private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  client_email: 'inlet-forms@rosetta-recorded.iam.gserviceaccount.com',
  client_id: '100000000000000000007',
  token_uri: 'https://oauth2.googleapis.com/token',
};
const SCOPES = ['https://www.googleapis.com/auth/forms.body.readonly', 'https://www.googleapis.com/auth/forms.responses.readonly', 'https://www.googleapis.com/auth/drive.metadata.readonly'];
const FORM_MIME = 'application/vnd.google-apps.form';

const ts = (t) => new Date(t).toISOString();
const googleError = (code, status, message, reason) => ({ status: code, json: { error: { code, message, status, errors: [{ message, domain: 'global', reason: reason || status.toLowerCase() }] } } });
const verifyJwt = (assertion) => {
  const [h, c, sig] = String(assertion || '').split('.');
  if (!sig) return null;
  if (!crypto.createVerify('RSA-SHA256').update(`${h}.${c}`).verify(publicKey, Buffer.from(sig, 'base64url'))) return null;
  return JSON.parse(Buffer.from(c, 'base64url').toString());
};
const hex = (n) => crypto.createHash('sha1').update(String(n)).digest('hex').slice(0, 8);

// Partial responses: "a,b(c,d),e" picks fields, also inside lists.
const parseFields = (text) => {
  const out = {};
  let i = 0;
  const read = (into) => {
    let name = '';
    while (i < text.length) {
      const ch = text[i];
      if (ch === ',') { if (name.trim()) into[name.trim()] = true; name = ''; i += 1; } else if (ch === '(') {
        i += 1;
        const sub = {};
        read(sub);
        into[name.trim()] = sub;
        name = '';
      } else if (ch === ')') { i += 1; break; } else { name += ch; i += 1; }
    }
    if (name.trim()) into[name.trim()] = true;
  };
  read(out);
  return out;
};
const pick = (value, fields) => {
  if (fields === true || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((v) => pick(v, fields));
  const out = {};
  for (const [k, sub] of Object.entries(fields)) if (value[k] !== undefined) out[k] = pick(value[k], sub);
  return out;
};

// Question builders, in the Forms API's shape.
let qn = 0;
const question = (kind, body, extra = {}) => ({ questionId: hex(`q${(qn += 1)}`), ...extra, [kind]: body });
const choice = (type, values, other) => ({ type, options: [...values.map((value) => ({ value })), ...(other ? [{ isOther: true }] : [])] });
const item = (n, title, body, description) => ({ itemId: hex(`i${n}`), title, ...(description ? { description } : {}), ...body });

const buildForms = () => {
  qn = 0;
  let n = 0;
  const it = (title, body, description) => item((n += 1), title, body, description);
  return {
    survey: [
      it('Welcome', { textItem: {} }, 'Thank you for taking a few minutes.'),
      it('How satisfied are you with Rosetta Studio?', { questionItem: { question: question('choiceQuestion', choice('RADIO', ['Very satisfied', 'Satisfied', 'Neutral', 'Unsatisfied', 'Very unsatisfied']), { required: true }) } }),
      it('How likely are you to recommend us?', { questionItem: { question: question('scaleQuestion', { low: 1, high: 10, lowLabel: 'Not likely', highLabel: 'Very likely' }, { required: true }) } }),
      it('Which parts do you use?', { questionItem: { question: question('choiceQuestion', choice('CHECKBOX', ['Studio', 'Inlet', 'Analytics'], true)) } }),
      it('Details', { pageBreakItem: {} }),
      it('Anything else?', { questionItem: { question: question('textQuestion', { paragraph: true }) } }),
      it('Region', { questionItem: { question: question('choiceQuestion', choice('DROP_DOWN', ['Europe', 'Americas', 'Asia', 'Africa', 'Oceania']), { required: true }) } }),
    ],
    quiz: [
      it('Which of these is a database?', { questionItem: { question: question('choiceQuestion', choice('RADIO', ['DuckDB', 'A spreadsheet', 'A text editor']), { required: true, grading: { pointValue: 2, correctAnswers: { answers: [{ value: 'DuckDB' }] }, whenRight: { text: 'Right.' }, whenWrong: { text: 'Not quite.' } } }) } }),
      it('Which are file formats for tables?', { questionItem: { question: question('choiceQuestion', choice('CHECKBOX', ['CSV', 'Parquet', 'MP3']), { required: true, grading: { pointValue: 3, correctAnswers: { answers: [{ value: 'CSV' }, { value: 'Parquet' }] } } }) } }),
      it('What does SQL stand for?', { questionItem: { question: question('textQuestion', {}, { grading: { pointValue: 1, correctAnswers: { answers: [{ value: 'Structured Query Language' }] } } }) } }),
      it('A diagram', { imageItem: { image: { contentUri: 'https://lh3.example.com/diagram', altText: 'A diagram' } } }),
    ],
    registration: [
      it('Full name', { questionItem: { question: question('textQuestion', {}, { required: true }) } }),
      it('Arrival date', { questionItem: { question: question('dateQuestion', { includeYear: true }) } }),
      it('Arrival time', { questionItem: { question: question('timeQuestion', { duration: false }) } }),
      it('Upload your ticket', { questionItem: { question: question('fileUploadQuestion', { folderId: 'recorded-upload-folder', types: ['PDF', 'IMAGE'], maxFiles: 2, maxFileSize: '10485760' }) } }),
      it('The venue', { videoItem: { video: { youtubeUri: 'https://www.youtube.com/watch?v=recorded' } } }),
    ],
    empty: [
      it('Your feedback', { questionItem: { question: question('textQuestion', { paragraph: true }) } }),
    ],
    pulse: [
      it('This week', { questionGroupItem: { grid: { columns: choice('RADIO', ['1', '2', '3', '4', '5']) }, questions: ['Workload', 'Team spirit', 'Tools'].map((title) => question('rowQuestion', { title }, { required: true })) } }),
      it('Overall', { questionItem: { question: question('ratingQuestion', { ratingScaleLevel: 5, iconType: 'STAR' }, { required: true }) } }),
      it('What would help?', { questionItem: { question: question('textQuestion', {}) } }),
    ],
    rsvp: [
      it('Are you coming?', { questionItem: { question: question('choiceQuestion', choice('RADIO', ['Yes', 'No']), { required: true }) } }),
      it('Dietary needs', { questionItem: { question: question('textQuestion', {}) } }),
    ],
  };
};

const text = (...values) => ({ textAnswers: { answers: values.map((value) => ({ value })) } });

const createGoogleFormsApi = () => {
  const NOW = Date.now();
  // The forms and their responses are laid out back from today's midnight
  // (UTC), so the counts after a start date are the same whenever the tests
  // run; the changes between syncs are near the time the module loaded.
  const BASE = Math.floor(NOW / DAY) * DAY;
  const tokens = new Set();
  let issued = 0;
  let calls = 0;
  let files;
  let forms;
  let responses; // formId -> list

  // The answers of response k of a form of a kind.
  const answersOf = (kind, items, k) => {
    const qs = items.flatMap((i) => (i.questionItem ? [i.questionItem.question] : i.questionGroupItem ? i.questionGroupItem.questions : []));
    const out = {};
    const put = (q, value) => { out[q.questionId] = { questionId: q.questionId, ...value }; };
    let score = 0;
    if (kind === 'survey') {
      put(qs[0], text(['Very satisfied', 'Satisfied', 'Neutral', 'Unsatisfied', 'Very unsatisfied'][k % 5]));
      put(qs[1], text(String(1 + (k % 10))));
      if (k % 3) put(qs[2], text(...['Studio', 'Inlet', 'Analytics', 'A notebook'].filter((_, j) => (k >> j) & 1 || j === k % 3)));
      if (k % 4 === 0) put(qs[3], text(`Comment number ${k}`));
      put(qs[4], text(['Europe', 'Americas', 'Asia', 'Africa', 'Oceania'][k % 5]));
    } else if (kind === 'quiz') {
      const grade = (q, correct, points) => { score += correct ? points : 0; return { grade: { score: correct ? points : 0, correct, ...(correct ? {} : { feedback: { text: 'Not quite.' } }) } }; };
      const a0 = ['DuckDB', 'A spreadsheet', 'A text editor'][k % 3];
      put(qs[0], { ...text(a0), ...grade(qs[0], a0 === 'DuckDB', 2) });
      const a1 = k % 4 ? ['CSV', 'Parquet'] : ['CSV', 'MP3'];
      put(qs[1], { ...text(...a1), ...grade(qs[1], k % 4 !== 0, 3) });
      if (k % 5) put(qs[2], { ...text(k % 2 ? 'Structured Query Language' : 'Simple Query List'), ...grade(qs[2], k % 2 === 1, 1) });
    } else if (kind === 'registration') {
      put(qs[0], text(`Guest ${k}`));
      put(qs[1], text(`2027-01-${String(10 + (k % 5)).padStart(2, '0')}`));
      put(qs[2], text(`${String(9 + (k % 8)).padStart(2, '0')}:30`));
      if (k % 2 === 0) put(qs[3], { fileUploadAnswers: { answers: [{ fileId: `recorded-upload-${k}`, fileName: `ticket-${k}.pdf`, mimeType: 'application/pdf' }, ...(k % 4 === 0 ? [{ fileId: `recorded-upload-${k}b`, fileName: `id-${k}.png`, mimeType: 'image/png' }] : [])] } });
    } else if (kind === 'pulse') {
      qs.slice(0, 3).forEach((q, j) => put(q, text(String(1 + ((k + j) % 5)))));
      put(qs[3], text(String(1 + (k % 5))));
      if (k % 3 === 0) put(qs[4], text(`More focus time, week ${k}`));
    } else if (kind === 'rsvp') {
      put(qs[0], text(k % 3 ? 'Yes' : 'No'));
      if (k === 1) put(qs[1], text('Vegetarian'));
    }
    return { answers: out, score };
  };

  const makeResponse = (form, k, last, created) => {
    const { answers, score } = answersOf(form.kind, form.items, k);
    return {
      responseId: `ACYDBN${form.n}${String(k).padStart(6, '0')}recorded`,
      createTime: ts(created ?? last),
      lastSubmittedTime: ts(last),
      ...(form.email ? { respondentEmail: `respondent${k}@example.com` } : {}),
      ...(form.kind === 'quiz' ? { totalScore: score } : {}),
      answers,
    };
  };

  // [file ID, name, kind, created, responses: [count, newest, step], form settings]
  const FORMS = [
    ['1recordedFormSurvey000000000000000000000001', 'Customer satisfaction survey', 'survey', BASE - 200 * DAY, [1300, BASE - 2 * HOUR, 20 * MINUTE], { emailCollectionType: 'DO_NOT_COLLECT' }],
    ['1recordedFormQuiz00000000000000000000000002', 'Product quiz', 'quiz', BASE - 120 * DAY, [700, BASE - 3 * HOUR, 30 * MINUTE], { quizSettings: { isQuiz: true }, emailCollectionType: 'VERIFIED' }],
    ['1recordedFormRegistration000000000000000003', 'Event registration', 'registration', BASE - 90 * DAY, [40, BASE - 4 * HOUR, 6 * HOUR], { emailCollectionType: 'RESPONDER_INPUT' }],
    ['1recordedFormEmpty0000000000000000000000004', 'Empty feedback form', 'empty', BASE - 400 * DAY, [0, BASE, HOUR], null],
    ['1recordedFormPulse0000000000000000000000005', 'Team pulse', 'pulse', BASE - 60 * DAY, [250, BASE - 5 * HOUR, 2 * HOUR], {}],
  ];
  const RSVP = ['1recordedFormRsvp00000000000000000000000006', 'Holiday party RSVP', 'rsvp', NOW - 30 * MINUTE, [3, NOW - 10 * MINUTE, 5 * MINUTE], { emailCollectionType: 'VERIFIED' }];

  const addForm = ([id, name, kind, created, [count, newest, step], settings], n, kinds) => {
    files.push({
      kind: 'drive#file',
      id,
      name,
      mimeType: FORM_MIME,
      createdTime: ts(created),
      modifiedTime: ts(created + DAY),
      owners: [{ kind: 'drive#user', displayName: `Owner ${n}`, emailAddress: `owner${n}@example.com`, me: n === 1 }],
      lastModifyingUser: { kind: 'drive#user', displayName: `Editor ${n}`, emailAddress: `editor${n}@example.com` },
      webViewLink: `https://docs.google.com/forms/d/${id}/edit`,
      shared: n !== 1,
      starred: n === 2,
      trashed: false,
      parents: ['0recordedFolder'],
      ...(n === 5 ? { driveId: '0recordedSharedDrive' } : {}),
    });
    const form = { n, kind, items: kinds[kind], email: settings && settings.emailCollectionType && settings.emailCollectionType !== 'DO_NOT_COLLECT' };
    forms.set(id, {
      formId: id,
      info: { title: name, documentTitle: name, ...(kind === 'survey' ? { description: 'Tell us how we are doing.' } : {}) },
      ...(settings ? { settings } : {}),
      items: kinds[kind],
      revisionId: `00000${n}`,
      responderUri: `https://docs.google.com/forms/d/e/1FAIpQLSrecorded${n}/viewform`,
      ...(n === 1 ? { linkedSheetId: '1recordedLinkedSheet' } : {}),
      ...(settings ? { publishSettings: { publishState: { isPublished: true, isAcceptingResponses: n !== 3 } } } : {}),
      _form: form,
    });
    responses.set(id, Array.from({ length: count }, (_, k) => {
      const last = newest - k * step;
      // Every 50th response was edited a day after it was first sent.
      return makeResponse(form, k, last, k % 50 === 7 ? last - DAY : last);
    }));
  };

  const build = () => {
    calls = 0;
    files = [];
    forms = new Map();
    responses = new Map();
    const kinds = buildForms();
    FORMS.forEach((f, i) => addForm(f, i + 1, kinds));
    // Not read: a form in the trash and a spreadsheet.
    files.push({ kind: 'drive#file', id: '1recordedFormTrashed', name: 'Old draft', mimeType: FORM_MIME, createdTime: ts(BASE - 300 * DAY), modifiedTime: ts(BASE - 299 * DAY), owners: [], trashed: true });
    files.push({ kind: 'drive#file', id: '1recordedSheet', name: 'Survey results', mimeType: 'application/vnd.google-apps.spreadsheet', createdTime: ts(BASE - 200 * DAY), modifiedTime: ts(BASE - DAY), owners: [], trashed: false });
    build.kinds = kinds;
  };
  build();

  const token = (req) => {
    const b = req.body || {};
    if (req.method !== 'POST' || req.path !== '/token') return { status: 404, text: 'Not found' };
    if (b.grant_type === 'urn:ietf:params:oauth:grant-type:jwt-bearer') {
      const claims = verifyJwt(b.assertion);
      if (!claims) return { status: 400, json: { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' } };
      const asked = String(claims.scope).split(' ');
      if (claims.iss !== SERVICE_ACCOUNT.client_email || !SCOPES.every((s) => asked.includes(s))) return { status: 400, json: { error: 'invalid_scope', error_description: 'Invalid OAuth scope or ID token audience provided.' } };
    } else if (b.grant_type === 'refresh_token') {
      if (b.client_id !== CLIENT.id || b.client_secret !== CLIENT.secret) return { status: 401, json: { error: 'invalid_client', error_description: 'Unauthorized' } };
      if (b.refresh_token !== CLIENT.refresh) return { status: 400, json: { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' } };
    } else return { status: 400, json: { error: 'unsupported_grant_type' } };
    issued += 1;
    const t = `recorded-forms-access-${issued}`;
    tokens.add(t);
    return { json: { access_token: t, expires_in: 3599, token_type: 'Bearer', scope: SCOPES.join(' ') } };
  };

  const signedIn = (req) => {
    const bearer = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    return bearer && tokens.has(bearer[1]);
  };
  const unauthenticated = () => googleError(401, 'UNAUTHENTICATED', 'Request had invalid authentication credentials. Expected OAuth 2 access token, login cookie or other valid authentication credential.');

  const DEFAULT_FILE_FIELDS = { kind: true, id: true, name: true, mimeType: true };
  const drive = (req) => {
    if (!signedIn(req)) return unauthenticated();
    const fields = req.query.get('fields') ? parseFields(req.query.get('fields')) : null;
    const one = /^\/drive\/v3\/files\/([^/]+)$/.exec(req.path);
    if (one) {
      const file = files.find((f) => f.id === one[1]);
      if (!file) return googleError(404, 'NOT_FOUND', `File not found: ${one[1]}.`, 'notFound');
      return { json: pick(file, fields || DEFAULT_FILE_FIELDS) };
    }
    if (req.path !== '/drive/v3/files') return googleError(404, 'NOT_FOUND', 'Not found');
    const q = req.query.get('q') || '';
    if (q && !/^(mimeType = '[^']+'|trashed = (true|false))( and (mimeType = '[^']+'|trashed = (true|false)))*$/.test(q)) return googleError(400, 'INVALID_ARGUMENT', 'Invalid Value', 'invalid');
    const mime = /mimeType = '([^']+)'/.exec(q);
    const trashed = /trashed = (true|false)/.exec(q);
    let list = files.filter((f) => (!mime || f.mimeType === mime[1]) && (!trashed || String(!!f.trashed) === trashed[1]));
    if (req.query.get('orderBy') === 'createdTime') list = [...list].sort((a, b) => Date.parse(a.createdTime) - Date.parse(b.createdTime));
    const size = Math.min(Number(req.query.get('pageSize') || 100), 1000, 4);
    const offset = req.query.get('pageToken') ? Number(Buffer.from(req.query.get('pageToken'), 'base64url').toString().split('|')[1]) : 0;
    const page = list.slice(offset, offset + size);
    const out = { kind: 'drive#fileList', incompleteSearch: false, files: page.map((f) => pick(f, DEFAULT_FILE_FIELDS)) };
    if (offset + size < list.length) out.nextPageToken = Buffer.from(`${q}|${offset + size}`).toString('base64url');
    if (fields) {
      const wanted = pick({ ...out, files: page }, fields);
      return { json: wanted };
    }
    return { json: out };
  };

  const FILTER = /^timestamp (>=|>) (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?Z)$/;
  const formsApi = (req) => {
    if (!signedIn(req)) return unauthenticated();
    calls += 1;
    if (calls === 15) return { status: 429, headers: { 'retry-after': '0' }, json: { error: { code: 429, message: "Quota exceeded for quota metric 'Read requests' and limit 'Read requests per minute per user' of service 'forms.googleapis.com'.", status: 'RESOURCE_EXHAUSTED' } } };
    const m = /^\/v1\/forms\/([^/]+)(\/responses)?$/.exec(req.path);
    if (!m) return googleError(404, 'NOT_FOUND', 'Not found');
    const form = forms.get(m[1]);
    if (!form) return googleError(404, 'NOT_FOUND', 'Requested entity was not found.');
    if (!m[2]) {
      const { _form, ...out } = form;
      return { json: out };
    }
    const filter = req.query.get('filter');
    let list = [...responses.get(m[1])].sort((a, b) => Date.parse(a.lastSubmittedTime) - Date.parse(b.lastSubmittedTime));
    if (filter) {
      const f = FILTER.exec(filter);
      if (!f) return googleError(400, 'INVALID_ARGUMENT', `Invalid filter: ${filter}`);
      const t = Date.parse(f[2]);
      list = list.filter((r) => (f[1] === '>' ? Date.parse(r.lastSubmittedTime) > t : Date.parse(r.lastSubmittedTime) >= t));
    }
    const size = Math.min(Number(req.query.get('pageSize') || 0) || 5000, 500);
    let offset = 0;
    if (req.query.get('pageToken')) {
      const [tf, to] = Buffer.from(req.query.get('pageToken'), 'base64url').toString().split('\n');
      if (tf !== (filter || '')) return googleError(400, 'INVALID_ARGUMENT', 'The page token does not match the request.');
      offset = Number(to);
    }
    const page = list.slice(offset, offset + size).map(({ formId, ...r }) => r);
    const out = page.length ? { responses: page } : {};
    if (offset + size < list.length) out.nextPageToken = Buffer.from(`${filter || ''}\n${offset + size}`).toString('base64url');
    return { json: out };
  };

  const countOf = (id, since) => (responses.get(id) || []).filter((r) => !since || Date.parse(r.lastSubmittedTime) > since);

  return {
    NOW,
    BASE,
    client: CLIENT,
    serviceAccountKey: JSON.stringify(SERVICE_ACCOUNT),
    otherServiceAccountKey: () => {
      const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
      return JSON.stringify({ ...SERVICE_ACCOUNT, private_key: other.export({ type: 'pkcs8', format: 'pem' }) });
    },
    driveHandler: drive,
    formsHandler: formsApi,
    tokenHandler: token,
    reset: build,
    formIds: () => files.filter((f) => f.mimeType === FORM_MIME && !f.trashed).map((f) => f.id),
    forms: () => [...forms.values()],
    responses: (id) => responses.get(id) || [],
    // Responses sent after a time, and their answers, over every form.
    counts: (since) => {
      const list = [...responses.keys()].flatMap((id) => countOf(id, since));
      return { responses: list.length, answers: list.reduce((n, r) => n + Object.keys(r.answers).length, 0) };
    },
    // Five new responses on the survey, one quiz response edited (sent
    // again), and a new form with three responses.
    advance: () => {
      const survey = forms.get(FORMS[0][0])._form;
      const list = responses.get(FORMS[0][0]);
      for (let j = 0; j < 5; j += 1) list.push(makeResponse(survey, 1300 + j, NOW - 50 * MINUTE + j * 10 * MINUTE));
      const quiz = forms.get(FORMS[1][0])._form;
      const quizList = responses.get(FORMS[1][0]);
      const k = 3;
      const old = quizList[k];
      quizList[k] = { ...makeResponse(quiz, k + 1, NOW - 40 * MINUTE, Date.parse(old.createTime)), responseId: old.responseId };
      addForm(RSVP, 6, build.kinds);
    },
  };
};

module.exports = { createGoogleFormsApi, SCOPES };
