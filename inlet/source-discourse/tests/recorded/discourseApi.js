'use strict';
// Recorded Discourse API for the tests, written by hand in the shape of
// Discourse's API reference (docs.discourse.org); NOT captured from a real
// forum. Every name in it is made up.
//
// "Api-Key" and "Api-Username" headers. /latest.json pages from 0, 30 topics
// a page, with topic_list.more_topics_url while there are more. /posts.json
// gives the newest 50 posts, then older ones with before=<post id>. The admin
// user list pages from 1, 100 a page, as a bare list. Errors are
// { errors: [...], error_type }; one 429 on the way.

const ORIGIN = 'https://forum.example.com';
const KEY = 'discourse_recorded_key';
const HOUR = 3600000;
const DAY = 24 * HOUR;
const iso = (t) => new Date(t).toISOString();

const createDiscourseApi = () => {
  let calls = 0;
  const MIDNIGHT = Math.floor(Date.now() / DAY) * DAY;
  const topics = Array.from({ length: 70 }, (_, k) => ({ id: 70 - k, title: `Question ${70 - k}`, slug: `question-${70 - k}`, category_id: 1 + (k % 3), posts_count: 4, reply_count: 3, views: 100 + k, like_count: k % 5, created_at: iso(MIDNIGHT - (70 - k) * DAY), last_posted_at: iso(MIDNIGHT - k * HOUR), bumped_at: iso(MIDNIGHT - k * HOUR), pinned: k === 0, closed: false, archived: false, visible: true, has_accepted_answer: k % 4 === 0, tags: k % 2 ? ['help'] : [], posters: [{ user_id: 1, description: 'Original Poster' }] }));
  const post = (id, t) => ({ id, topic_id: 1 + (id % 70), post_number: 1 + (id % 4), post_type: 1, username: `member${id % 9}`, user_id: 10 + (id % 9), created_at: iso(t), updated_at: iso(t + HOUR), reply_to_post_number: id % 4 ? id % 4 : null, reply_count: 0, reads: 5, score: 1.2, raw: `Post ${id}`, cooked: `<p>Post ${id}</p>`, category_id: 1, topic_title: 'Question', topic_slug: 'question', hidden: false, wiki: false });
  // 240 posts, one every 12 hours over the last 120 days (ids grow with time).
  const posts = Array.from({ length: 240 }, (_, k) => post(k + 1, MIDNIGHT - (239 - k) * 12 * HOUR + HOUR));
  const categories = ['General', 'Help', 'Announcements'].map((name, k) => ({ id: k + 1, name, slug: name.toLowerCase(), color: '0088CC', description_text: `${name} talk`, parent_category_id: null, position: k, topic_count: 20, post_count: 80, read_restricted: false, subcategory_ids: [] }));
  const users = Array.from({ length: 130 }, (_, k) => ({ id: k + 1, username: `member${k}`, name: `Member ${k}`, email: `member${k}@mail.example`, active: true, admin: k === 0, moderator: k === 1, trust_level: k % 5, suspended_till: null, silenced_till: null, staged: false, created_at: iso(MIDNIGHT - 300 * DAY), last_seen_at: iso(MIDNIGHT - k * HOUR), last_emailed_at: null, post_count: k, topics_entered: k, days_visited: k, time_read: 60 * k }));
  const groups = ['admins', 'moderators', 'staff', 'trust_level_0', 'beta_testers'].map((name, k) => ({ id: k + 1, name, full_name: null, display_name: name, automatic: k < 4, user_count: 10 - k, visibility_level: 0, mentionable_level: 0, messageable_level: 0, public_admission: false, allow_membership_requests: k === 4, title: null, bio_raw: null }));
  const tags = ['help', 'bug', 'feature'].map((t, k) => ({ id: t, text: t, name: t, count: 10 - k, pm_count: 0, target_tag: null }));

  const handler = (req) => {
    if (req.headers['api-key'] !== KEY || req.headers['api-username'] !== 'system') return { status: 403, json: { errors: ['You are not permitted to view the requested resource. The API username or key is invalid.'], error_type: 'invalid_access' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { errors: ['Slow down'], error_type: 'rate_limit' } };
    const page = Number(req.query.get('page') || 0);
    if (req.path === '/session/current.json') return { json: { current_user: { id: -1, username: 'system' } } };
    if (req.path === '/latest.json') {
      const slice = topics.slice(page * 30, page * 30 + 30);
      return { json: { users: [], topic_list: { per_page: 30, topics: slice, more_topics_url: (page + 1) * 30 < topics.length ? `/latest?page=${page + 1}` : undefined } } };
    }
    if (req.path === '/posts.json') {
      const before = req.query.get('before');
      const older = [...posts].reverse().filter((p) => !before || p.id < Number(before));
      return { json: { latest_posts: older.slice(0, 50) } };
    }
    if (req.path === '/categories.json') return { json: { category_list: { categories } } };
    if (req.path === '/admin/users/list/all.json') return { json: users.slice((Math.max(page, 1) - 1) * 100, Math.max(page, 1) * 100) };
    if (req.path === '/groups.json') return { json: { groups: groups.slice(page * 36, page * 36 + 36), total_rows_groups: groups.length, load_more_groups: (page + 1) * 36 < groups.length } };
    if (req.path === '/tags.json') return { json: { tags } };
    return { status: 404, json: { errors: ['The requested URL or resource could not be found.'], error_type: 'not_found' } };
  };

  return {
    key: KEY,
    handler,
    // A new post comes in.
    advance: () => { posts.push(post(241, MIDNIGHT + 2 * HOUR)); },
  };
};

module.exports = { createDiscourseApi, ORIGIN };
