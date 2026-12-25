'use strict';
// Recorded Cal.com API v2 for the tests, written by hand in the shape of
// Cal.com's API reference (cal.com/docs/api-reference/v2); NOT captured from
// a real account. Every name in it is made up.
//
// "Authorization: Bearer <key>"; bookings, event types and schedules want a
// cal-api-version header. Answers are { status: 'success', data }. Bookings
// take take (at most 250), skip, afterUpdatedAt and sortUpdatedAt and add
// pagination { hasNextPage }. Errors are { status: 'error', error: { message } };
// one 429 on the way.

const ORIGIN = 'https://api.cal.com';
const KEY = 'cal_live_recordedkey';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();

const createCalComApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const booking = (k, t) => ({ id: 1000 + k, uid: `bk${k}`, title: `Intro call with Guest ${k}`, description: '', status: k % 7 === 3 ? 'cancelled' : 'accepted', start: iso(t + 2 * DAY), end: iso(t + 2 * DAY + 30 * 60000), duration: 30, eventTypeId: 10 + (k % 2), eventType: { id: 10 + (k % 2), slug: k % 2 ? 'demo' : 'intro' }, meetingUrl: `https://cal.example/video/bk${k}`, location: 'integrations:daily', cancellationReason: k % 7 === 3 ? 'Moved' : null, rescheduledFromUid: null, hosts: [{ id: 1, name: 'Host', email: 'host@company.example', timeZone: 'Europe/Skopje' }], attendees: [{ name: `Guest ${k}`, email: `guest${k}@mail.example`, timeZone: 'America/New_York', absent: false }], guests: [], bookingFieldsResponses: { notes: 'Hi' }, absentHost: false, metadata: {}, createdAt: iso(t - HOUR), updatedAt: iso(t) });
  // 160 bookings, changed one every 12 hours over the last 80 days.
  const bookings = Array.from({ length: 160 }, (_, k) => booking(k, MIDNIGHT - (159 - k) * 12 * HOUR + HOUR));
  const eventTypes = [10, 11].map((id, k) => ({ id, title: k ? 'Demo' : 'Intro', slug: k ? 'demo' : 'intro', description: '', lengthInMinutes: 30, hidden: false, scheduleId: 5, ownerId: 1, locations: [{ type: 'integration', integration: 'cal-video' }], bookingFields: [], price: 0, currency: 'usd', minimumBookingNotice: 120, beforeEventBuffer: 0, afterEventBuffer: 5, bookingUrl: `https://cal.com/host/${k ? 'demo' : 'intro'}` }));
  const schedules = [{ id: 5, ownerId: 1, name: 'Working hours', timeZone: 'Europe/Skopje', isDefault: true, availability: [{ days: ['Monday', 'Tuesday'], startTime: '09:00', endTime: '17:00' }], overrides: [] }];
  const teams = [{ id: 3, name: 'Sales', slug: 'sales', parentId: null, isOrganization: false, timeZone: 'Europe/Skopje', weekStart: 'Monday', hideBranding: false }];
  const webhooks = [{ id: 7, subscriberUrl: 'https://hooks.example/cal', triggers: ['BOOKING_CREATED'], active: true, payloadTemplate: null, userId: 1 }];

  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${KEY}`) return { status: 401, json: { status: 'error', error: { code: 'UnauthorizedException', message: 'Invalid API key' } } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { status: 'error', error: { message: 'Too many requests' } } };
    const version = req.headers['cal-api-version'];
    if (req.path === '/v2/me') return { json: { status: 'success', data: { id: 1, username: 'host', email: 'host@company.example' } } };
    if (req.path === '/v2/bookings') {
      if (version !== '2024-08-13') return { status: 400, json: { status: 'error', error: { message: 'cal-api-version 2024-08-13 needed' } } };
      const take = Number(req.query.get('take') || 100);
      const skip = Number(req.query.get('skip') || 0);
      if (take > 250) return { status: 400, json: { status: 'error', error: { message: 'take must be 250 or less' } } };
      let kept = bookings;
      const after = req.query.get('afterUpdatedAt');
      if (after) {
        if (Number.isNaN(Date.parse(after))) return { status: 400, json: { status: 'error', error: { message: 'afterUpdatedAt is not a date' } } };
        kept = kept.filter((b) => b.updatedAt >= iso(Date.parse(after)));
      }
      const data = kept.slice(skip, skip + take);
      return { json: { status: 'success', data, pagination: { totalItems: kept.length, remainingItems: Math.max(0, kept.length - skip - take), hasNextPage: skip + take < kept.length } } };
    }
    if (req.path === '/v2/event-types') return version === '2024-06-14' ? { json: { status: 'success', data: eventTypes } } : { status: 400, json: { status: 'error', error: { message: 'cal-api-version needed' } } };
    if (req.path === '/v2/schedules') return version === '2024-06-11' ? { json: { status: 'success', data: schedules } } : { status: 400, json: { status: 'error', error: { message: 'cal-api-version needed' } } };
    if (req.path === '/v2/teams') return { json: { status: 'success', data: teams } };
    if (req.path === '/v2/webhooks') return { json: { status: 'success', data: webhooks.slice(Number(req.query.get('skip') || 0), Number(req.query.get('skip') || 0) + Number(req.query.get('take') || 10)) } };
    return { status: 404, json: { status: 'error', error: { message: 'Not found' } } };
  };

  return {
    key: KEY,
    handler,
    // A booking is made.
    advance: () => { bookings.push(booking(160, MIDNIGHT + 2 * HOUR)); },
  };
};

module.exports = { createCalComApi, ORIGIN };
