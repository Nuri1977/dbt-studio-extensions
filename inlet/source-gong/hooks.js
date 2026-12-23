'use strict';
// Code the Gong config cannot say on its own.
//
// Gong answers HTTP 404 when nothing matches a list of calls, transcripts,
// answered scorecards or user activity (for example a month with no calls),
// where most APIs answer an empty list. The engine treats every 404 as an
// error, so these streams are read here: the same requests the config would
// send (its address, sign-in and retries, through `send`), page by page with
// Gong's records.cursor, and a 404 that Gong itself sent (a JSON body with
// requestId and errors) ends the list instead of failing the sync. A 404
// without Gong's body (a wrong address) is still an error.
//
// The windows come from the streams' time_windows slices in connector.json:
// calls, call details and transcripts by call start time, user activity by
// day (Gong's days, in the company's time zone).
//
// Template functions for columns: gongId (an ID as text, since Gong sends
// some IDs as numbers), overallScore (the score of a scorecard's overall
// question) and activityCallIds (the call ID lists of a day of activity).

// ISO time to the second, as Gong's examples write it.
const gongTime = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const t = typeof value === 'number' ? value : Date.parse(value);
  return Number.isFinite(t) ? new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z') : null;
};

// A YYYY-MM-DD day.
const gongDay = (value) => {
  const t = gongTime(value);
  return t ? t.slice(0, 10) : null;
};

const isGongNotFound = (error) => !!(error && error.status === 404 && error.body && typeof error.body === 'object' && (error.body.requestId || Array.isArray(error.body.errors)));

// Every record of a Gong list: `request` without the cursor, and the key of
// the list in the answer. GET requests take the cursor as a query parameter,
// POST requests in the JSON body beside the filter.
async function* pages(send, request, key, signal) {
  let cursor = null;
  for (;;) {
    if (signal && signal.aborted) return;
    const req = !cursor ? request
      : request.json ? { ...request, json: { ...request.json, cursor: '{{ page.token }}' } }
        : { ...request, query: { ...(request.query || {}), cursor: '{{ page.token }}' } };
    let res;
    try {
      res = await send(req, { page: { token: cursor } }); // eslint-disable-line no-await-in-loop
    } catch (error) {
      if (isGongNotFound(error)) return;
      throw error;
    }
    const body = res.body || {};
    for (const record of body[key] || []) yield record;
    const next = body.records && body.records.cursor;
    if (!next) return;
    if (next === cursor) throw new Error(`Gong answered the same cursor twice for ${request.path}; stopped to avoid reading the same page forever.`);
    cursor = next;
  }
}

// A window of call start times as Gong's filter.
const callWindow = (slice, config) => {
  const filter = {};
  const from = gongTime(slice && slice.start);
  const to = gongTime(slice && slice.end);
  if (from) filter.fromDateTime = from;
  if (to) filter.toDateTime = to;
  const ws = String((config && config.workspace_id) || '').trim();
  if (ws) filter.workspaceId = ws;
  return filter;
};

// The parts of a call that POST /v2/calls/extensive is asked for. Media URLs
// are left out: they need their own scope and expire after 8 hours.
const CONTENT_SELECTOR = {
  context: 'Extended',
  exposedFields: {
    parties: true,
    content: { structure: true, topics: true, trackers: true, brief: true, outline: true, highlights: true, callOutcome: true, keyPoints: true },
    interaction: { speakers: true, video: true, personInteractionStats: true, questions: true },
    collaboration: { publicComments: true },
  },
};

// GET /v2/calls for one window.
async function* readCalls({ slice, config, send, signal }) {
  const filter = callWindow(slice, config);
  if (!filter.fromDateTime || !filter.toDateTime || filter.fromDateTime >= filter.toDateTime) return;
  yield* pages(send, { path: '/calls', query: filter }, 'calls', signal);
}

// POST /v2/calls/extensive for one window.
async function* readCallDetails({ slice, config, send, signal }) {
  const filter = callWindow(slice, config);
  if (filter.fromDateTime && filter.toDateTime && filter.fromDateTime >= filter.toDateTime) return;
  yield* pages(send, { method: 'POST', path: '/calls/extensive', json: { filter, contentSelector: CONTENT_SELECTOR } }, 'calls', signal);
}

// POST /v2/calls/transcript for one window.
async function* readTranscripts({ slice, config, send, signal }) {
  const filter = callWindow(slice, config);
  if (filter.fromDateTime && filter.toDateTime && filter.fromDateTime >= filter.toDateTime) return;
  yield* pages(send, { method: 'POST', path: '/calls/transcript', json: { filter } }, 'callTranscripts', signal);
}

// POST /v2/stats/activity/scorecards: scorecards filled in from a day on
// (one day earlier than where the read starts, since Gong's days are in the
// company's time zone), manual answers only or Gong AI's too.
async function* readAnsweredScorecards({ start, config, send, signal }) {
  const filter = { reviewMethod: config && config.include_ai_scorecards ? 'BOTH' : 'MANUAL' };
  const t = start ? Date.parse(start) : NaN;
  if (Number.isFinite(t)) filter.reviewFromDate = gongDay(t - 86400000);
  yield* pages(send, { method: 'POST', path: '/stats/activity/scorecards', json: { filter } }, 'answeredScorecards', signal);
}

// POST /v2/stats/activity/day-by-day for one window of days: one record per
// user and day, with the user's ID and email address.
async function* readDailyActivity({ slice, send, signal }) {
  const fromDate = gongDay(slice && slice.start);
  const toDate = gongDay(slice && slice.end);
  if (!fromDate || !toDate || fromDate >= toDate) return;
  for await (const user of pages(send, { method: 'POST', path: '/stats/activity/day-by-day', json: { filter: { fromDate, toDate } } }, 'usersDetailedActivities', signal)) {
    for (const day of user.userDailyActivityStats || []) yield { ...day, userId: user.userId, userEmailAddress: user.userEmailAddress };
  }
}

// An ID as text (Gong sends some as numbers), or null.
const gongId = (value) => (value === null || value === undefined || value === '' ? null : String(value));

// The score of a filled-in scorecard's overall question, or null.
const overallScore = (answers) => {
  const overall = (Array.isArray(answers) ? answers : []).find((a) => a && a.isOverall);
  return overall && overall.score !== undefined && overall.score !== null && !overall.notApplicable ? Number(overall.score) : null;
};

// The lists of call IDs in a day of user activity, by activity name.
const ACTIVITIES = ['callsAsHost', 'callsAttended', 'callsGaveFeedback', 'callsReceivedFeedback', 'callsRequestedFeedback', 'callsScorecardsFilled', 'callsScorecardsReceived', 'ownCallsListenedTo', 'othersCallsListenedTo', 'callsSharedInternally', 'callsSharedExternally', 'callsCommentsGiven', 'callsCommentsReceived', 'callsMarkedAsFeedbackGiven', 'callsMarkedAsFeedbackReceived'];
const activityCallIds = (day) => Object.fromEntries(ACTIVITIES.map((k) => [k, Array.isArray(day && day[k]) ? day[k] : []]));

module.exports = { gongId, overallScore, activityCallIds, readCalls, readCallDetails, readTranscripts, readAnsweredScorecards, readDailyActivity, gongTime, gongDay, CONTENT_SELECTOR };
