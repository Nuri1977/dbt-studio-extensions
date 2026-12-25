'use strict';
// Recorded Acuity Scheduling API (v1) for the tests, written by hand in the
// shape of Acuity's API reference (developers.acuityscheduling.com); NOT
// captured from a real account. Every name in it is made up.
//
// Basic sign-in (user ID and API key) on https://acuityscheduling.com/api/v1.
// Lists answer a bare JSON array with no paging; appointments take minDate,
// maxDate (days, both included), max and direction. Times carry an offset
// without a colon (-0700). Errors are { status_code, message, error }; one 429.

const ORIGIN = 'https://acuityscheduling.com';
const USER = '1122';
const KEY = 'acuity_recorded_key';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const local = (t) => `${new Date(t - 7 * HOUR).toISOString().slice(0, 19)}-0700`;

const createAcuityApi = () => {
  let calls = 0;
  const now = Date.now();
  const appointments = [];
  const add = (k, t) => appointments.push({ id: 9000 + k, firstName: 'Dana', lastName: `Cole ${k}`, email: `dana${k}@clients.example`, phone: '', datetime: local(t), date: 'Monday', time: '10:00am', endTime: '11:00am', duration: '60', timezone: 'America/Phoenix', type: 'Consultation', appointmentTypeID: 1, calendar: 'Main', calendarID: 7, location: '', price: '80.00', priceSold: '80.00', paid: k % 3 ? 'yes' : 'no', amountPaid: k % 3 ? '80.00' : '0.00', canceled: false, datetimeCreated: local(t - 10 * DAY), labels: k % 4 ? null : [{ id: 3, name: 'VIP', color: 'green' }], forms: [] });
  // One every 12 hours from 60 days ago to 30 days ahead.
  for (let k = 0; k < 180; k += 1) add(k, now - 60 * DAY + k * 12 * HOUR);
  const calendars = [{ id: 7, name: 'Main', email: 'desk@clinic.example', replyTo: 'desk@clinic.example', description: '', location: 'Phoenix', timezone: 'America/Phoenix' }];
  const types = [{ id: 1, name: 'Consultation', active: true, description: '', duration: 60, price: '80.00', category: '', color: '#ED7087', private: false, type: 'service', schedulingUrl: 'https://app.acuityscheduling.com/schedule.php?owner=1122&appointmentType=1', calendarIDs: [7] }];
  const forms = [{ id: 5, name: 'Intake', description: '', hidden: false, fields: [{ id: 51, name: 'Reason', type: 'textbox', required: true }] }];
  const handler = (req) => {
    if (req.headers.authorization !== `Basic ${Buffer.from(`${USER}:${KEY}`).toString('base64')}`) return { status: 401, json: { status_code: 401, message: 'Unauthorized', error: 'unauthorized' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { status_code: 429, message: 'Too many requests', error: 'too_many_requests' } };
    if (req.path === '/api/v1/me') return { json: { id: Number(USER), email: 'owner@clinic.example', name: 'Clinic' } };
    if (req.path === '/api/v1/calendars') return { json: calendars };
    if (req.path === '/api/v1/appointment-types') return { json: types };
    if (req.path === '/api/v1/forms') return { json: forms };
    if (req.path === '/api/v1/appointments') {
      const min = req.query.get('minDate');
      const max = req.query.get('maxDate');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(min) || !/^\d{4}-\d{2}-\d{2}$/.test(max)) return { status: 400, json: { status_code: 400, message: 'Bad dates', error: 'invalid_date' } };
      return { json: appointments.filter((a) => a.datetime.slice(0, 10) >= min && a.datetime.slice(0, 10) <= max).slice(0, Number(req.query.get('max') || 100)) };
    }
    return { status: 404, json: { status_code: 404, message: 'Not found', error: 'not_found' } };
  };
  return { user: USER, key: KEY, handler, advance: () => add(180, now + 5 * DAY + HOUR) };
};

module.exports = { createAcuityApi, ORIGIN };
