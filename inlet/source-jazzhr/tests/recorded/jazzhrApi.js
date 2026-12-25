'use strict';
// Recorded JazzHR API (v1) for the tests, written by hand in the shape of
// JazzHR's API reference (resumatorapi.com); NOT captured from a real
// account. Every name in it is made up.
//
// apikey query parameter. Lists are paths ending in /page/<n> (from 1, up to
// 100 records a page) and answer a list, but a page with one record answers
// that record alone, and an empty page answers []. Applicants also read from
// /applicants/from_apply_date/<yyyy-mm-dd>/page/<n>. Errors are { error }; one
// 429 on the way.

const ORIGIN = 'https://api.resumatorapi.com';
const KEY = 'recorded-jazzhr-key';
const DAY = 86400000;
const day = (t) => new Date(t).toISOString().slice(0, 10);

const createJazzhrApi = () => {
  let calls = 0;
  const TODAY = Math.floor(Date.now() / DAY) * DAY;
  const jobs = Array.from({ length: 14 }, (_, k) => ({ id: `job_2026${String(k).padStart(4, '0')}`, team_id: '', title: `Job ${k}`, department: ['Engineering', 'Warehouse'][k % 2], city: 'Austin', state: 'TX', zip: '73301', country_id: 'United States', type: 'Full Time', status: k % 4 === 3 ? 'Closed' : 'Open', hiring_lead: 'usr_1', board_code: `b${k}`, internal_code: '', minimum_salary: '50000', maximum_salary: '70000', original_open_date: day(TODAY - (200 - k) * DAY), send_to_job_boards: 'Yes', description: '<p>About</p>' }));
  // An applicant every 8 hours, the newest yesterday.
  const applicant = (k, t) => ({ id: `prospect_${100000 + k}`, first_name: `First${k}`, last_name: `Last${k}`, prospect_phone: '', apply_date: day(t), job_id: jobs[k % 14].id, job_title: jobs[k % 14].title });
  const applicants = Array.from({ length: 330 }, (_, k) => applicant(k, TODAY - DAY - Math.floor((329 - k) / 3) * DAY));
  const hires = Array.from({ length: 101 }, (_, k) => ({ id: applicants[k].id, job_id: applicants[k].job_id, workflow_step_id: '7', hired_time: `${day(TODAY - (101 - k) * DAY)} 15:04:05` }));
  const users = Array.from({ length: 6 }, (_, k) => ({ id: `usr_${k + 1}`, first_name: `User${k}`, last_name: 'Smith', email: `u${k}@acme.example`, type: k ? 'User' : 'Super Admin', date_created: `${day(TODAY - 900 * DAY)} 10:00:00` }));
  const activities = Array.from({ length: 250 }, (_, k) => ({ id: `activity_${k}`, user_id: users[k % 6].id, object_id: applicants[k].id, category: 'Applicant', action: 'Moved to Phone Screen', date: day(TODAY - (250 - k) * DAY / 2), time: '09:30:00' }));

  const answer = (rows, n) => {
    const page = rows.slice((n - 1) * 100, n * 100);
    return { json: page.length === 1 ? page[0] : page };
  };
  const handler = (req) => {
    if (req.query.get('apikey') !== KEY) return { status: 401, json: { error: 'Invalid API key' } };
    calls += 1;
    if (calls === 4) return { status: 429, headers: { 'retry-after': '1' }, json: { error: 'Rate limit exceeded' } };
    const p = req.path.replace(/^\/v1/, '');
    if (p === '/users') return answer(users, 1);
    let m = /^\/applicants\/from_apply_date\/(\d{4}-\d\d-\d\d)\/page\/(\d+)$/.exec(p);
    if (m) return answer(applicants.filter((a) => a.apply_date >= m[1]), Number(m[2]));
    m = /^\/(jobs|applicants|hires|users|activities)\/page\/(\d+)$/.exec(p);
    if (m) return answer({ jobs, applicants, hires, users, activities }[m[1]], Number(m[2]));
    return { status: 404, json: { error: 'Not found' } };
  };

  return { key: KEY, handler, advance: () => { applicants.push(applicant(330, TODAY)); hires.push({ id: applicants[101].id, job_id: applicants[101].job_id, workflow_step_id: '7', hired_time: `${day(TODAY)} 08:00:00` }); } };
};

module.exports = { createJazzhrApi, ORIGIN };
