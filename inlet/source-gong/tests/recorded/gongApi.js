'use strict';
// Recorded Gong API (v2) for the tests, written by hand in the shape of
// Gong's own API reference (help.gong.io/apidocs); NOT captured from a real
// company. The data is sample data.
//
// https://<company>.api.gong.io/v2, signed in with Basic auth (access key and
// access key secret). Lists answer { requestId, records: { totalRecords,
// currentPageSize, currentPageNumber, cursor }, <list> }, with records.cursor
// only while more follow; a GET takes the cursor as a query parameter, a POST
// beside the filter in its JSON body. 100 records to a page. When nothing
// matches, calls, extensive calls, transcripts, answered scorecards and user
// activity answer 404 with { requestId, errors: [...] }, as Gong documents.
// GET /v2/calls needs fromDateTime and toDateTime; the activity endpoints take
// days (YYYY-MM-DD, toDate not included and not after today). Errors as
// { requestId, errors }, and one 429 on the way with Retry-After.

const ORIGIN = 'https://us-55555.api.gong.io';
const ACCESS_KEY = 'recorded-gong-access-key';
const SECRET = 'recorded-gong-access-key-secret';
const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const PAGE = 100;

const ts = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
const pad = (k, n) => String(k).padStart(n, '0');
const userId = (k) => `70${pad(k, 17)}`;
const callId = (k) => `80${pad(k, 17)}`;
const WORKSPACES = [
  { id: '6000000000000000001', name: 'Sales', description: 'Account executives and SDRs' },
  { id: '6000000000000000002', name: 'Customer Success', description: null },
];
let requestNumber = 0;
const rid = () => `req${pad((requestNumber += 1), 10)}`;
const fail = (status, errors, headers) => ({ status, headers, json: { requestId: rid(), errors } });

const createGongApi = () => {
  let data;
  let calls = 0;
  // Calls are laid out back from when this module was loaded: the newest 5
  // hours before, then one every 4 hours.
  const NOW = Date.now();

  const user = (k) => ({
    id: userId(k),
    emailAddress: `rep${k}@example.com`,
    created: ts(Date.parse('2024-01-01T00:00:00Z') + k * DAY),
    active: k % 17 !== 5,
    emailAliases: k % 10 === 0 ? [`alias${k}@example.org`] : [],
    trustedEmailAddress: `rep${k}@example.com`,
    firstName: `Rep${k}`,
    lastName: `Example${k}`,
    title: k % 3 ? 'Account Executive' : 'Sales Development Representative',
    phoneNumber: k % 4 ? `+1-555-01${pad(k % 100, 2)}` : null,
    extension: null,
    personalMeetingUrls: [`https://zoom.us/my/rep${k}`],
    settings: { webConferencesRecorded: true, preventWebConferenceRecording: false, telephonyCallsImported: k % 2 === 0, emailsImported: true, preventEmailImport: false, nonRecordedMeetingsImported: false, gongConnectEnabled: k % 5 === 0 },
    managerId: k > 9 ? userId(k % 10) : null,
    meetingConsentPageUrl: null,
    conferencingProviders: [{ provider: 'zoom', isDefault: true }],
    spokenLanguages: [{ language: k % 7 ? 'en-US' : 'es-ES', primary: true }],
  });

  const meta = (k, started) => ({
    id: callId(k),
    url: `https://app.gong.io/call?id=${callId(k)}`,
    title: `Discovery call ${k}`,
    scheduled: ts(started - 5 * 60 * 1000),
    started: ts(started),
    duration: 600 + (k % 40) * 60,
    primaryUserId: userId(k % 120),
    direction: ['Conference', 'Outbound', 'Inbound'][k % 3],
    system: ['Zoom', 'Outreach', 'Google Meet'][k % 3],
    scope: k % 9 === 0 ? 'Internal' : 'External',
    media: k % 3 === 1 ? 'Audio' : 'Video',
    language: 'eng',
    workspaceId: WORKSPACES[k % 4 === 3 ? 1 : 0].id,
    sdrDisposition: k % 3 === 1 ? 'Connected' : null,
    clientUniqueId: null,
    customData: null,
    purpose: k % 3 === 0 ? 'Discovery' : null,
    meetingUrl: k % 3 === 1 ? null : `https://zoom.us/j/9${pad(k, 9)}`,
    isPrivate: k % 25 === 0,
    calendarEventId: k % 3 === 1 ? null : `evt${k}`,
  });

  // A call as POST /v2/calls/extensive gives it, with what was asked for.
  const extensive = (c, selector) => {
    const k = Number(c.id.slice(2));
    const ex = (selector && selector.exposedFields) || {};
    const content = ex.content || {};
    const interaction = ex.interaction || {};
    const out = { metaData: c };
    if (selector && selector.context && selector.context !== 'None') out.context = k % 2 ? [] : [{ system: 'Salesforce', objects: [{ objectType: 'Opportunity', objectId: `006${pad(k, 12)}`, fields: selector.context === 'Extended' ? [{ name: 'StageName', value: 'Discovery' }, { name: 'Amount', value: 1000 * (k % 50) }] : [] }] }];
    if (ex.parties) {
      out.parties = [
        { id: `p${k}a`, emailAddress: `rep${k % 120}@example.com`, name: `Rep${k % 120} Example${k % 120}`, title: 'Account Executive', userId: c.primaryUserId, speakerId: `s${k}a`, context: [], affiliation: 'Internal', phoneNumber: null, methods: ['Invitee', 'Attendee'] },
        { id: `p${k}b`, emailAddress: `buyer${k}@customer.example`, name: `Buyer ${k}`, title: 'VP Sales', userId: null, speakerId: `s${k}b`, context: [{ system: 'Salesforce', objects: [{ objectType: 'Contact', objectId: `003${pad(k, 12)}`, fields: [] }] }], affiliation: 'External', phoneNumber: null, methods: ['Invitee', 'Attendee'] },
        ...(k % 4 === 0 ? [{ id: `p${k}c`, emailAddress: `cto${k}@customer.example`, name: `CTO ${k}`, title: 'CTO', userId: null, speakerId: null, context: [], affiliation: 'External', phoneNumber: null, methods: ['Invitee'] }] : []),
      ];
    }
    out.content = {
      ...(content.structure ? { structure: [{ name: 'Intro', duration: 60 }, { name: 'Demo', duration: c.duration - 60 }] } : {}),
      ...(content.trackers ? { trackers: [{ id: '1', name: 'Pricing', count: k % 4, type: 'KEYWORD', occurrences: [], phrases: [] }] } : {}),
      ...(content.topics ? { topics: [{ name: 'Pricing', duration: 120 }, { name: 'Next Steps', duration: 60 }] } : {}),
      ...(content.brief ? { brief: `The customer asked about pricing on call ${k}.` } : {}),
      ...(content.outline ? { outline: [{ section: 'Introduction', startTime: 0, duration: 60, items: [{ text: 'Greetings', startTime: 0 }] }] } : {}),
      ...(content.highlights ? { highlights: [{ title: 'Next steps', items: [{ text: 'Send a proposal', startTimes: [480] }] }] } : {}),
      ...(content.callOutcome ? { callOutcome: { id: 'o1', category: 'Answered', name: k % 2 ? 'Interested' : 'Follow-up' } } : {}),
      ...(content.keyPoints ? { keyPoints: [{ text: 'Budget approved for Q3' }] } : {}),
    };
    out.interaction = {
      ...(interaction.speakers ? { speakers: [{ id: `s${k}a`, userId: c.primaryUserId, talkTime: 300 }, { id: `s${k}b`, userId: null, talkTime: 240 }] } : {}),
      ...(interaction.personInteractionStats ? { interactionStats: [{ name: 'Talk Ratio', value: 0.55 }, { name: 'Interactivity', value: 6.1 }] } : {}),
      ...(interaction.video ? { video: c.media === 'Video' ? [{ name: 'Presentation', duration: 300 }] : [] } : {}),
      ...(interaction.questions ? { questions: { companyCount: 4, nonCompanyCount: 2 } } : {}),
    };
    if (ex.collaboration && ex.collaboration.publicComments) out.collaboration = { publicComments: k % 6 === 0 ? [{ id: `c${k}`, audioStartTime: 30, audioEndTime: 35, commenterUserId: userId(1), comment: 'Nice handling', posted: c.started, duringCall: false }] : [] };
    if (ex.media) out.media = { audioUrl: 'https://example.invalid/a', videoUrl: null };
    return out;
  };

  const transcript = (c) => ({
    callId: c.id,
    transcript: [
      { speakerId: `${c.id}a`, topic: 'Introduction', sentences: [{ start: 0, end: 4200, text: 'Hi, thanks for joining.' }, { start: 4300, end: 9000, text: 'Shall we start?' }] },
      { speakerId: `${c.id}b`, topic: 'Pricing', sentences: [{ start: 9100, end: 15000, text: 'What does it cost?' }] },
    ],
  });
  // Calls without a recording have no transcript.
  const hasTranscript = (k) => k % 5 !== 4;

  const scorecards = [
    { scorecardId: 684315292907540, scorecardName: 'Discovery call', workspaceId: 6000000000000001, enabled: true, updaterUserId: 700000000000001, created: '2024-03-01T10:00:00Z', updated: '2025-06-01T10:00:00Z', reviewMethod: 'MANUAL', questions: [
      { questionId: 1001, questionRevisionId: 2001, questionText: 'Overall', isOverall: true, questionType: 'RANGE', answerGuide: null, minRange: 1, maxRange: 5, answerOptions: [] },
      { questionId: 1002, questionRevisionId: 2002, questionText: 'Did the rep set next steps?', isOverall: false, questionType: 'BOOLEAN', answerGuide: 'Yes when a date was agreed', minRange: null, maxRange: null, answerOptions: [] },
      { questionId: 1003, questionRevisionId: 2003, questionText: 'Notes', isOverall: false, questionType: 'OPEN', answerGuide: null, minRange: null, maxRange: null, answerOptions: [] },
    ] },
    { scorecardId: 684315292907541, scorecardName: 'Demo', workspaceId: 6000000000000001, enabled: true, updaterUserId: 700000000000002, created: '2024-04-01T10:00:00Z', updated: '2024-04-01T10:00:00Z', reviewMethod: 'MANUAL', questions: [
      { questionId: 1101, questionRevisionId: 2101, questionText: 'Overall', isOverall: true, questionType: 'RANGE', answerGuide: null, minRange: 1, maxRange: 10, answerOptions: [] },
      { questionId: 1102, questionRevisionId: 2102, questionText: 'Which features were shown?', isOverall: false, questionType: 'MULTI_SELECT', answerGuide: null, minRange: null, maxRange: null, answerOptions: [{ id: 1, text: 'Dashboards' }, { id: 2, text: 'Reports' }] },
    ] },
    { scorecardId: 684315292907542, scorecardName: 'AI call review', workspaceId: 6000000000000001, enabled: true, updaterUserId: null, created: '2025-01-15T10:00:00Z', updated: '2025-01-15T10:00:00Z', reviewMethod: 'AUTOMATIC', questions: [
      { questionId: 1201, questionRevisionId: 2201, questionText: 'Did the rep ask about budget?', isOverall: false, questionType: 'BOOLEAN', answerGuide: null, minRange: null, maxRange: null, answerOptions: [] },
    ] },
    { scorecardId: 684315292907543, scorecardName: 'Old renewal card', workspaceId: 6000000000000002, enabled: false, updaterUserId: 700000000000003, created: '2023-01-01T10:00:00Z', updated: '2023-02-01T10:00:00Z', reviewMethod: 'MANUAL', questions: [] },
  ];

  // An answered scorecard; every sixth is Gong AI's.
  const answered = (k, reviewTime, automatic = k % 6 === 0) => ({
    answeredScorecardId: 900000000000000 + k,
    scorecardId: automatic ? 684315292907542 : 684315292907540 + (k % 2),
    scorecardName: automatic ? 'AI call review' : k % 2 ? 'Demo' : 'Discovery call',
    callId: 800000000000000 + k,
    callStartTime: ts(reviewTime - DAY),
    reviewedUserId: 700000000000000 + (k % 30),
    reviewerUserId: automatic ? null : 700000000000000 + 100 + (k % 5),
    reviewMethod: automatic ? 'AUTOMATIC' : 'MANUAL',
    editorUserId: k % 10 === 0 ? 700000000000000 + 101 : null,
    reviewTime: ts(reviewTime),
    visibilityType: 'PUBLIC',
    answers: automatic
      ? [{ questionId: 1201, questionRevisionId: 2201, isOverall: false, score: null, answerText: null, notApplicable: false, selectedOptions: ['yes'] }]
      : k % 2
        ? [{ questionId: 1101, questionRevisionId: 2101, isOverall: true, score: 1 + (k % 10), answerText: null, notApplicable: false, selectedOptions: null }, { questionId: 1102, questionRevisionId: 2102, isOverall: false, score: null, answerText: null, notApplicable: false, selectedOptions: ['1'] }]
        : [{ questionId: 1001, questionRevisionId: 2001, isOverall: true, score: 1 + (k % 5), answerText: null, notApplicable: false, selectedOptions: null }, { questionId: 1003, questionRevisionId: 2003, isOverall: false, score: null, answerText: `Good call ${k}`, notApplicable: false, selectedOptions: null }],
  });

  const keywordTracker = (k) => ({
    trackerId: String(500 + k),
    trackerName: ['Pricing', 'Competitors', 'Budget', 'Security', 'Timeline', 'Legal'][k],
    workspaceId: WORKSPACES[k === 5 ? 1 : 0].id,
    languageKeywords: [{ language: 'eng', keywords: ['price', 'cost'], includeRelatedForms: true }],
    affiliation: ['Anyone', 'Company', 'NonCompany'][k % 3],
    partOfQuestion: k % 2 === 0,
    saidAt: k === 4 ? 'First' : 'Anytime',
    saidAtInterval: k === 4 ? 5 : null,
    saidAtUnit: k === 4 ? 'Minutes' : null,
    saidInTopics: [],
    filterQuery: '{}',
    created: '2024-05-01T10:00:00Z',
    creatorUserId: userId(1),
    updated: ts(Date.parse('2025-01-01T00:00:00Z') + k * DAY),
    updaterUserId: userId(2),
  });
  const aiTracker = (k) => ({ trackerId: `ai${k}`, trackerName: ['Objection handling', 'Champion identified', 'Next steps agreed'][k], workspaceId: WORKSPACES[0].id, createdBy: ['GONG', 'COMPANY', 'PARTNER'][k], description: 'Finds the moment', creatorUserId: k === 1 ? userId(3) : null, partnerName: k === 2 ? 'Example Partner' : null, status: k === 2 ? 'DRAFT' : 'PUBLISHED' });

  // User activity is sample data in absolute days (2025-02-10 to
  // 2025-04-20): user u is active on day d when (u + d) % 3 == 0.
  const ACT_FIRST = Date.parse('2025-02-10T00:00:00Z');
  const ACT_DAYS = 70;
  const ACTIVITY_USERS = 12;

  const build = () => {
    const callsList = Array.from({ length: 600 }, (_, k) => meta(k, NOW - 5 * HOUR - k * 4 * HOUR));
    const answeredList = Array.from({ length: 150 }, (_, k) => answered(k, NOW - 6 * HOUR - k * 36 * HOUR));
    const activity = {}; // userIndex -> Set of day indexes (from ACT_FIRST)
    for (let u = 0; u < ACTIVITY_USERS; u += 1) {
      activity[u] = new Set();
      for (let d = 0; d < ACT_DAYS; d += 1) if ((u + d) % 3 === 0) activity[u].add(d);
    }
    data = {
      users: Array.from({ length: 150 }, (_, k) => user(k)),
      calls: callsList,
      transcripts: new Set(callsList.map((c, k) => (hasTranscript(k) ? c.id : null)).filter(Boolean)),
      answered: answeredList,
      activity,
      keywordTrackers: Array.from({ length: 6 }, (_, k) => keywordTracker(k)),
      aiTrackers: Array.from({ length: 3 }, (_, k) => aiTracker(k)),
    };
  };
  build();

  // A page of a list: the cursor is the offset, base64.
  const page = (rows, key, cursor) => {
    let offset = 0;
    if (cursor) {
      const text = Buffer.from(String(cursor), 'base64url').toString();
      if (!/^o\d+$/.test(text)) return fail(400, ['cursor: Invalid or expired cursor']);
      offset = Number(text.slice(1));
    }
    const slice = rows.slice(offset, offset + PAGE);
    const records = { totalRecords: rows.length, currentPageSize: slice.length, currentPageNumber: Math.floor(offset / PAGE) };
    if (offset + PAGE < rows.length) records.cursor = Buffer.from(`o${offset + PAGE}`).toString('base64url');
    return { json: { requestId: rid(), records, [key]: slice } };
  };

  const isoOk = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/.test(v);
  const dayOk = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v);

  // Calls in a filter: started in [fromDateTime, toDateTime), a workspace.
  const callsIn = (filter) => {
    const from = filter.fromDateTime ? Date.parse(filter.fromDateTime) : -Infinity;
    const to = filter.toDateTime ? Date.parse(filter.toDateTime) : Infinity;
    return data.calls
      .filter((c) => Date.parse(c.started) >= from && Date.parse(c.started) < to && (!filter.workspaceId || c.workspaceId === filter.workspaceId))
      .sort((a, b) => a.started.localeCompare(b.started));
  };

  const NO_CALLS = 'No calls found corresponding to the provided filters';

  const handler = (req) => {
    const expected = `Basic ${Buffer.from(`${ACCESS_KEY}:${SECRET}`).toString('base64')}`;
    if (req.headers.authorization !== expected) return fail(401, ['Invalid credentials']);
    calls += 1;
    if (calls === 6) return fail(429, ['Too many requests'], { 'retry-after': '1' });
    const p = req.path;
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (req.method === 'GET' && p === '/v2/workspaces') return { json: { requestId: rid(), workspaces: WORKSPACES } };
    if (req.method === 'GET' && p === '/v2/users') return page(data.users, 'users', req.query.get('cursor'));
    if (req.method === 'GET' && p === '/v2/calls') {
      const filter = { fromDateTime: req.query.get('fromDateTime'), toDateTime: req.query.get('toDateTime'), workspaceId: req.query.get('workspaceId') };
      if (!isoOk(filter.fromDateTime) || !isoOk(filter.toDateTime)) return fail(400, ['fromDateTime and toDateTime are required, in ISO-8601 format']);
      const rows = callsIn(filter);
      if (!rows.length) return fail(404, [NO_CALLS]);
      return page(rows, 'calls', req.query.get('cursor'));
    }
    if (req.method === 'POST' && p === '/v2/calls/extensive') {
      const filter = body.filter;
      if (!filter || typeof filter !== 'object') return fail(400, ['filter is required']);
      if (filter.callIds && filter.workspaceId) return fail(400, ['callIds and workspaceId cannot be used together']);
      if ((filter.fromDateTime && !isoOk(filter.fromDateTime)) || (filter.toDateTime && !isoOk(filter.toDateTime))) return fail(400, ['Invalid date format']);
      const rows = callsIn(filter);
      if (!rows.length) return fail(404, [NO_CALLS]);
      const out = page(rows, 'calls', body.cursor);
      if (out.json.calls) out.json.calls = out.json.calls.map((c) => extensive(c, body.contentSelector));
      return out;
    }
    if (req.method === 'POST' && p === '/v2/calls/transcript') {
      const filter = body.filter;
      if (!filter || typeof filter !== 'object') return fail(400, ['filter is required']);
      const rows = callsIn(filter).filter((c) => data.transcripts.has(c.id));
      if (!rows.length) return fail(404, [NO_CALLS]);
      const out = page(rows, 'callTranscripts', body.cursor);
      if (out.json.callTranscripts) out.json.callTranscripts = out.json.callTranscripts.map(transcript);
      return out;
    }
    if (req.method === 'GET' && p === '/v2/settings/scorecards') return { json: { requestId: rid(), scorecards } };
    if (req.method === 'POST' && p === '/v2/stats/activity/scorecards') {
      const filter = body.filter;
      if (!filter || typeof filter !== 'object') return fail(400, ['filter is required']);
      if (filter.reviewFromDate !== undefined && !dayOk(filter.reviewFromDate)) return fail(400, ['reviewFromDate must be YYYY-MM-DD']);
      const method = filter.reviewMethod || 'MANUAL';
      const rows = data.answered
        .filter((a) => method === 'BOTH' || a.reviewMethod === method)
        .filter((a) => !filter.reviewFromDate || a.reviewTime.slice(0, 10) >= filter.reviewFromDate)
        .sort((a, b) => a.reviewTime.localeCompare(b.reviewTime));
      if (!rows.length) return fail(404, ['No answered scorecards found']);
      return page(rows, 'answeredScorecards', body.cursor);
    }
    if (req.method === 'GET' && p === '/v2/settings/trackers') {
      const ws = req.query.get('workspaceId');
      if (ws && !/^\d+$/.test(ws)) return fail(400, ['workspaceId must be a number']);
      if (ws && !WORKSPACES.some((w) => w.id === ws)) return fail(404, [`Workspace ${ws} not found`]);
      return { json: { requestId: rid(), keywordTrackers: data.keywordTrackers.filter((t) => !ws || t.workspaceId === ws), aiTrackers: data.aiTrackers.filter((t) => !ws || t.workspaceId === ws) } };
    }
    if (req.method === 'POST' && p === '/v2/stats/activity/day-by-day') {
      const filter = body.filter || {};
      if (!dayOk(filter.fromDate) || !dayOk(filter.toDate)) return fail(400, ['fromDate and toDate are required, as YYYY-MM-DD']);
      if (filter.fromDate >= filter.toDate) return fail(400, ['fromDate must be before toDate']);
      if (filter.toDate > new Date().toISOString().slice(0, 10)) return fail(400, ['toDate cannot be in the future']);
      const from = Math.round((Date.parse(`${filter.fromDate}T00:00:00Z`) - ACT_FIRST) / DAY);
      const to = Math.round((Date.parse(`${filter.toDate}T00:00:00Z`) - ACT_FIRST) / DAY);
      const users = Object.keys(data.activity).map(Number).filter((u) => [...data.activity[u]].some((d) => d >= from && d < to));
      if (!users.length) return fail(404, ['No activity found for the requested users and dates']);
      const rows = users.map((u) => ({
        userId: userId(u),
        userEmailAddress: `rep${u}@example.com`,
        userDailyActivityStats: Array.from({ length: to - from }, (_, i) => {
          const d = from + i;
          const day = new Date(ACT_FIRST + d * DAY).toISOString().slice(0, 10);
          const active = data.activity[u].has(d);
          const ids = (n) => (active ? Array.from({ length: n }, (_, j) => callId(1000 + d * 10 + j)) : []);
          return {
            callsAsHost: ids(2), callsGaveFeedback: [], callsRequestedFeedback: [], callsReceivedFeedback: ids(1), ownCallsListenedTo: ids(1), othersCallsListenedTo: ids(3), callsSharedInternally: [], callsSharedExternally: [], callsAttended: ids(3), callsCommentsGiven: ids(1), callsCommentsReceived: [], callsMarkedAsFeedbackGiven: [], callsMarkedAsFeedbackReceived: [], callsScorecardsFilled: ids(1), callsScorecardsReceived: [],
            fromDate: `${day}T00:00:00-08:00`,
            toDate: `${new Date(ACT_FIRST + (d + 1) * DAY).toISOString().slice(0, 10)}T00:00:00-08:00`,
          };
        }),
      }));
      return page(rows, 'usersDetailedActivities', body.cursor);
    }
    return fail(404, [`No such endpoint ${req.method} ${p}`]);
  };

  return {
    accessKey: ACCESS_KEY,
    secret: SECRET,
    handler,
    data: () => data,
    reset: build,
    NOW,
    // Two new users; a call that Gong finished processing late (started 40
    // hours ago, inside the days read again) and three new calls (one with
    // no recording, so no transcript); two new manual answered scorecards and
    // one by Gong AI; a new user active on 2025-04-29 and 2025-04-30 and user
    // 1 active on 2025-05-01 (days the incremental sync reads again).
    advance: () => {
      const now = Date.now();
      data.users.push(user(150), user(151));
      const late = meta(600, NOW - 40 * HOUR);
      const fresh = [meta(601, now - 3 * HOUR), meta(602, now - 2 * HOUR), meta(603, now - HOUR)];
      data.calls.push(late, ...fresh);
      data.transcripts.add(late.id);
      data.transcripts.add(fresh[0].id);
      data.transcripts.add(fresh[2].id);
      data.answered.push(answered(1001, now - 2 * HOUR, false), answered(1003, now - HOUR, false), answered(1002, now - 30 * 60 * 1000, true));
      data.activity[ACTIVITY_USERS] = new Set([78, 79]);
      data.activity[1].add(80);
    },
  };
};

module.exports = { createGongApi, ORIGIN };
