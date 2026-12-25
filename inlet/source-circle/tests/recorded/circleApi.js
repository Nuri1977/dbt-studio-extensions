'use strict';
// Recorded Circle Admin API v2 for the tests, written by hand in the shape of
// Circle's API reference (api.circle.so); NOT captured from a real community.
// Every name in it is made up.
//
// Bearer token. Lists take page and per_page and answer { page, per_page,
// has_next_page, count, records }. Errors are { message }; one 429 on the way.

const ORIGIN = 'https://app.circle.so';
const TOKEN = 'circle_recorded_token';
const HOUR = 3600000;
const iso = (t) => new Date(t).toISOString();

const createCircleApi = () => {
  let calls = 0;
  const T0 = Date.now() - 60 * 24 * HOUR;
  const at = (k) => iso(T0 + k * HOUR);
  const spaces = [1, 2, 3].map((k) => ({ id: 500 + k, name: ['Welcome', 'Ideas', 'Events'][k - 1], slug: `space-${k}`, url: `https://club.example/c/space-${k}`, space_type: k === 3 ? 'event' : 'basic', is_private: k === 2, hide_from_featured_areas: false, space_group_id: 9, space_group_name: 'Main', emoji: null, post_ids: [], created_at: at(0), updated_at: at(k) }));
  const members = Array.from({ length: 130 }, (_, k) => ({ id: 1000 + k, user_id: 2000 + k, community_id: 77, public_uid: `u${k}`, name: `Member ${k}`, first_name: 'Member', last_name: String(k), email: `m${k}@mail.example`, headline: k % 5 ? null : 'Maker', bio: null, location: null, profile_url: `https://club.example/u/u${k}`, avatar_url: null, active: k % 9 !== 0, accepted_invitation: at(k), posts_count: k % 4, comments_count: k % 6, member_tags: k % 3 ? [] : [{ id: 1, name: 'Founding' }], last_seen_at: at(k + 10), created_at: at(k), updated_at: at(k + 1) }));
  const post = (k) => ({ id: 3000 + k, name: `Post ${k}`, slug: `post-${k}`, status: 'published', url: `https://club.example/c/space-1/post-${k}`, space_id: spaces[k % 3].id, space_name: spaces[k % 3].name, user_id: 2000 + k, user_email: `m${k}@mail.example`, user_name: `Member ${k}`, comments_count: 2, likes_count: k % 7, is_pinned: k === 0, is_comments_enabled: true, topics: [], published_at: at(100 + k), created_at: at(100 + k), updated_at: at(100 + k) });
  const posts = Array.from({ length: 40 }, (_, k) => post(k));
  const comments = Array.from({ length: 80 }, (_, k) => ({ id: 4000 + k, post: { id: 3000 + (k % 40), name: `Post ${k % 40}` }, space: { id: spaces[(k % 40) % 3].id }, user: { id: 2000 + k, email: `m${k}@mail.example`, name: `Member ${k}` }, body: { id: k, body: `<p>Comment ${k}</p>` }, parent_comment_id: k % 10 === 9 ? 4000 + k - 1 : null, likes_count: 0, replies_count: 0, url: `https://club.example/c/x#comment_${k}`, created_at: at(200 + k), updated_at: at(200 + k) }));
  const events = [1, 2].map((k) => ({ id: 6000 + k, name: `Live call ${k}`, slug: `call-${k}`, url: `https://club.example/c/events/call-${k}`, space_id: 503, host: 'Member 1', location_type: 'live_stream', event_setting_attributes: { starts_at: at(500 + k * 24), duration_in_seconds: 3600, rsvp_count: 10 + k }, created_at: at(10), updated_at: at(11) }));

  const list = (rows, q) => {
    const page = Number(q.get('page') || 1);
    const per = Number(q.get('per_page') || 10);
    const out = rows.slice((page - 1) * per, page * per);
    return { json: { page, per_page: per, has_next_page: page * per < rows.length, count: rows.length, page_count: Math.ceil(rows.length / per), records: out } };
  };
  const handler = (req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return { status: 401, json: { message: 'Your account could not be authenticated.' } };
    calls += 1;
    if (calls === 3) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    const p = req.path.replace('/api/admin/v2', '');
    if (p === '/community') return { json: { id: 77, name: 'Makers Club' } };
    const rows = { '/community_members': members, '/spaces': spaces, '/posts': posts, '/comments': comments, '/events': events }[p];
    if (rows) return list(rows, req.query);
    return { status: 404, json: { message: 'Not found' } };
  };

  return {
    token: TOKEN,
    handler,
    // A new member and a new post.
    advance: () => { members.push({ ...members[0], id: 1200, user_id: 2200, email: 'new@mail.example', name: 'New member' }); posts.push(post(40)); },
  };
};

module.exports = { createCircleApi, ORIGIN };
