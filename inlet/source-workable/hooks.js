'use strict';
// Code the Workable config cannot say on its own.
//
// Workable's API reference names the key of each list for jobs, candidates,
// job activities and requisitions ({ jobs: [...], paging }), but not for
// members, recruiters, stages, disqualification reasons and events, and it
// documents departments as a bare array. These records hooks take the list
// from either shape: a bare array, or the array under the list's own name,
// so the stream reads the same whichever Workable sends.

const listOf = (key) => (body) => {
  if (Array.isArray(body)) return body;
  if (body && Array.isArray(body[key])) return body[key];
  return [];
};

module.exports = {
  members: listOf('members'),
  recruiters: listOf('recruiters'),
  stages: listOf('stages'),
  disqualificationReasons: listOf('disqualification_reasons'),
  events: listOf('events'),
  departments: listOf('departments'),
};
