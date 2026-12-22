'use strict';
// The Jira source of Rosetta Inlet: reads issues, issue comments,
// worklogs, projects, users and sprints of a Jira Cloud site through its
// REST API (https://<site>.atlassian.net/rest/api/3 and /rest/agile/1.0).
//
// Issues are read with the JQL search (/rest/api/3/search/jql, paged with
// nextPageToken), `ORDER BY updated ASC`. JQL takes times to the minute in
// the signed-in user's time zone, so an incremental read asks for issues
// updated at or after the saved time's minute in that zone; the issues of
// that minute are read again and kept once by id. Comments come with their
// issue (the rest of a long list from the issue's comment endpoint), so
// they are read again whenever their issue changes. Worklogs come from the
// worklog change list (/worklog/updated) and are fetched in batches of
// 1,000.
//
// Sign-in is an Atlassian account's email with an API token.

const T = { type: ['null', 'string'], format: 'date-time', 'x-inlet-type': 'timestamp_with_timezone' };
const S = { type: ['null', 'string'] };
const I = { type: ['null', 'integer'] };
const B = { type: ['null', 'boolean'] };
const J = { type: ['null', 'object', 'array'], 'x-inlet-type': 'json' };
const D = { type: ['null', 'string'], format: 'date' };

// Jira writes times as 2025-03-01T10:00:00.000+0100; written here as ISO text with Z.
const isoTime = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const t = Date.parse(String(value).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isFinite(t) ? new Date(t).toISOString() : String(value);
};
const or = (v) => (v === undefined ? null : v);
const acct = (u) => (u && u.accountId ? u.accountId : null);

// A time as JQL takes it: "YYYY-MM-DD HH:mm" in the given time zone, rounded down to the minute.
const jqlTime = (iso, timeZone) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timeZone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((p) => [p.type, p.value]));
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
};

const ISSUE_COLUMNS = { id: { type: 'string' }, key: S, project_id: S, project_key: S, issue_type: S, is_subtask: B, parent_key: S, summary: S, status: S, status_category: S, priority: S, resolution: S, assignee_account_id: S, assignee_name: S, reporter_account_id: S, creator_account_id: S, labels: J, components: J, fix_versions: J, created: T, updated: T, resolution_date: T, due_date: D, time_original_estimate: I, time_estimate: I, time_spent: I, description: J, custom_fields: J };
const issueRow = (issue) => {
  const f = issue.fields || {};
  const custom = {};
  for (const [k, v] of Object.entries(f)) if (k.startsWith('customfield_') && v !== null && v !== undefined) custom[k] = v;
  return {
    id: String(issue.id), key: or(issue.key), project_id: f.project ? String(f.project.id) : null, project_key: f.project ? or(f.project.key) : null, issue_type: f.issuetype ? or(f.issuetype.name) : null, is_subtask: f.issuetype ? !!f.issuetype.subtask : null, parent_key: f.parent ? or(f.parent.key) : null,
    summary: or(f.summary), status: f.status ? or(f.status.name) : null, status_category: f.status && f.status.statusCategory ? or(f.status.statusCategory.key) : null, priority: f.priority ? or(f.priority.name) : null, resolution: f.resolution ? or(f.resolution.name) : null,
    assignee_account_id: acct(f.assignee), assignee_name: f.assignee ? or(f.assignee.displayName) : null, reporter_account_id: acct(f.reporter), creator_account_id: acct(f.creator),
    labels: f.labels || [], components: (f.components || []).map((c) => c.name), fix_versions: (f.fixVersions || []).map((v) => v.name),
    created: isoTime(f.created), updated: isoTime(f.updated), resolution_date: isoTime(f.resolutiondate), due_date: or(f.duedate),
    time_original_estimate: or(f.timeoriginalestimate), time_estimate: or(f.timeestimate), time_spent: or(f.timespent), description: or(f.description), custom_fields: custom,
  };
};

const COMMENT_COLUMNS = { id: { type: 'string' }, issue_id: S, issue_key: S, issue_updated: T, author_account_id: S, update_author_account_id: S, body: J, created: T, updated: T, jsd_public: B, visibility: J };
const commentRow = (c, issue) => ({ id: String(c.id), issue_id: String(issue.id), issue_key: or(issue.key), issue_updated: isoTime(issue.fields && issue.fields.updated), author_account_id: acct(c.author), update_author_account_id: acct(c.updateAuthor), body: or(c.body), created: isoTime(c.created), updated: isoTime(c.updated), jsd_public: c.jsdPublic === undefined ? null : c.jsdPublic, visibility: or(c.visibility) });

const WORKLOG_COLUMNS = { id: { type: 'string' }, issue_id: S, author_account_id: S, update_author_account_id: S, comment: J, started: T, time_spent_seconds: I, created: T, updated: T, visibility: J };
const worklogRow = (w) => ({ id: String(w.id), issue_id: w.issueId ? String(w.issueId) : null, author_account_id: acct(w.author), update_author_account_id: acct(w.updateAuthor), comment: or(w.comment), started: isoTime(w.started), time_spent_seconds: or(w.timeSpentSeconds), created: isoTime(w.created), updated: isoTime(w.updated), visibility: or(w.visibility) });

const PROJECT_COLUMNS = { id: { type: 'string' }, key: S, name: S, project_type: S, style: S, simplified: B, is_private: B, archived: B, lead_account_id: S, category: S, description: S, url: S };
const projectRow = (p) => ({ id: String(p.id), key: or(p.key), name: or(p.name), project_type: or(p.projectTypeKey), style: or(p.style), simplified: or(p.simplified), is_private: or(p.isPrivate), archived: p.archived === undefined ? false : p.archived, lead_account_id: acct(p.lead), category: p.projectCategory ? or(p.projectCategory.name) : null, description: or(p.description), url: or(p.url) });

const USER_COLUMNS = { account_id: { type: 'string' }, account_type: S, display_name: S, email_address: S, active: B, time_zone: S, locale: S };
const userRow = (u) => ({ account_id: u.accountId, account_type: or(u.accountType), display_name: or(u.displayName), email_address: or(u.emailAddress), active: or(u.active), time_zone: or(u.timeZone), locale: or(u.locale) });

const SPRINT_COLUMNS = { id: { type: 'integer' }, board_id: I, origin_board_id: I, name: S, state: S, goal: S, start_date: T, end_date: T, complete_date: T, created_date: T };
const sprintRow = (s, boardId) => ({ id: s.id, board_id: boardId, origin_board_id: or(s.originBoardId), name: or(s.name), state: or(s.state), goal: or(s.goal), start_date: isoTime(s.startDate), end_date: isoTime(s.endDate), complete_date: isoTime(s.completeDate), created_date: isoTime(s.createdDate) });

const siteOf = (text) => {
  const v = String(text || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (/^[a-z0-9][a-z0-9-]*\.(atlassian\.net|jira\.com)$/.test(v)) return v;
  if (/^[a-z0-9][a-z0-9-]*$/.test(v)) return `${v}.atlassian.net`;
  return null;
};

const spec = () => ({
  documentationUrl: 'https://github.com/Nuri1977/rosetta-studio-extensions/tree/main/inlet/source-jira',
  supportsIncremental: true,
  connectionSpecification: {
    type: 'object',
    title: 'Jira',
    required: ['site', 'email', 'api_token'],
    properties: {
      site: { type: 'string', title: 'Site', description: 'Your Jira Cloud address or its first part: rosetta or rosetta.atlassian.net.', examples: ['rosetta.atlassian.net'], order: 0 },
      email: { type: 'string', title: 'Email', description: 'The email of the Atlassian account the API token belongs to.', order: 1 },
      api_token: { type: 'string', title: 'API token', description: 'Made at id.atlassian.com → Security → API tokens (a token without scopes).', secret: true, order: 2 },
      projects: { type: 'array', items: { type: 'string' }, title: 'Projects', description: 'Project keys to read issues, comments and worklogs of. Empty for every project the account can browse.', default: [], order: 3 },
      start_date: { type: 'string', title: 'Start date', description: 'Issues and worklogs changed on or after this day (YYYY-MM-DD). Empty for all.', format: 'date', pattern: '^(\\d{4}-\\d{2}-\\d{2})?$', order: 4 },
      sprints: { type: 'boolean', title: 'Read sprints', description: 'Sprints of every scrum board (needs Jira Software).', default: true, order: 5 },
    },
  },
});

const JIRA_ERROR = (status, body) => {
  if (!body || typeof body !== 'object') return typeof body === 'string' ? body.slice(0, 200) : '';
  const parts = [...(body.errorMessages || []), ...Object.values(body.errors || {})];
  return parts.join('; ') || body.message || '';
};

const createJiraSource = (inlet) => {
  const { Source, Stream } = inlet.kit;
  const http = inlet.kit.http;
  const sessions = new WeakMap();

  const session = (config) => {
    if (sessions.has(config)) return sessions.get(config);
    const site = siteOf(config.site);
    if (!site) throw http.configError('The site is your Jira Cloud address, for example rosetta.atlassian.net.');
    const base = `https://${site}`;
    const authorization = `Basic ${Buffer.from(`${config.email}:${config.api_token}`).toString('base64')}`;
    const call = async (method, path, { query, json, signal } = {}) => (await http.request({ method, url: `${base}${path}`, query, json, signal, headers: { authorization }, errorText: JIRA_ERROR })).body;
    const s = { call, site, me: null };
    s.myself = async () => {
      if (!s.me) s.me = await call('GET', '/rest/api/3/myself');
      return s.me;
    };
    sessions.set(config, s);
    return s;
  };

  // The project keys asked for that the account can browse (JQL refuses a key it does not know).
  const projectClause = async (s, config, signal) => {
    const keys = (config.projects || []).map((k) => String(k).trim().toUpperCase()).filter((k) => /^[A-Z][A-Z0-9_]*$/.test(k));
    if (!keys.length) return null;
    if (!s.projectKeys) {
      s.projectKeys = new Set();
      for await (const p of listProjects(s, signal)) s.projectKeys.add(p.key);
    }
    const known = keys.filter((k) => s.projectKeys.has(k));
    if (!known.length) throw http.configError(`None of the projects can be browsed: ${keys.join(', ')}.`);
    return `project in (${known.join(', ')})`;
  };

  // Issues changed at or after `since` (ISO), oldest change first.
  async function* searchIssues(s, config, since, fields, signal) {
    const me = await s.myself();
    const clauses = [await projectClause(s, config, signal)];
    const from = since || (config.start_date ? `${config.start_date}T00:00:00Z` : null);
    if (from) clauses.push(`updated >= "${jqlTime(from, me.timeZone)}"`);
    const jql = `${clauses.filter(Boolean).join(' AND ')}${clauses.some(Boolean) ? ' ' : ''}ORDER BY updated ASC`;
    let token;
    for (;;) {
      const page = await s.call('POST', '/rest/api/3/search/jql', { json: { jql, fields, maxResults: 100, ...(token ? { nextPageToken: token } : {}) }, signal }); // eslint-disable-line no-await-in-loop
      for (const issue of page.issues || []) yield issue;
      if (page.isLast || !page.nextPageToken || !(page.issues || []).length) return;
      token = page.nextPageToken;
    }
  }

  class JiraStream extends Stream {
    constructor(name, config, def) {
      super({ name, primaryKey: def.key || 'id', cursorField: def.cursor ? [def.cursor] : [], sourceDefinedCursor: !!def.cursor, incremental: !!def.cursor, recordsSortedByCursor: !!def.sorted, stateCheckpointInterval: 500, jsonSchema: { type: 'object', properties: def.columns } });
      this.config = config;
      this.def = def;
    }

    async *readRecords({ syncMode, streamState, signal }) {
      const saved = syncMode === 'incremental' && streamState && this.def.cursor ? streamState[this.def.cursor] : null;
      yield* this.def.read(session(this.config), this.config, saved, signal);
    }
  }

  const DEFS = {
    issues: {
      cursor: 'updated',
      sorted: true,
      columns: ISSUE_COLUMNS,
      async *read(s, config, saved, signal) {
        for await (const issue of searchIssues(s, config, saved, ['*navigable', '-comment'], signal)) yield issueRow(issue);
      },
    },
    issue_comments: {
      cursor: 'issue_updated',
      sorted: true,
      columns: COMMENT_COLUMNS,
      async *read(s, config, saved, signal) {
        for await (const issue of searchIssues(s, config, saved, ['comment', 'updated'], signal)) {
          const c = (issue.fields && issue.fields.comment) || { comments: [], total: 0 };
          const list = c.comments || [];
          for (const comment of list) yield commentRow(comment, issue);
          let at = list.length;
          while (at < (c.total || 0)) {
            const page = await s.call('GET', `/rest/api/3/issue/${issue.id}/comment`, { query: { startAt: at, maxResults: 100, orderBy: 'created' }, signal }); // eslint-disable-line no-await-in-loop
            const more = page.comments || [];
            for (const comment of more) yield commentRow(comment, issue);
            if (!more.length) break;
            at += more.length;
          }
        }
      },
    },
    worklogs: {
      cursor: 'updated',
      columns: WORKLOG_COLUMNS,
      async *read(s, config, saved, signal) {
        const from = saved || (config.start_date ? `${config.start_date}T00:00:00Z` : null);
        // `since` is exclusive; a millisecond earlier, so the saved one is read again.
        let since = from ? Date.parse(from) - 1 : 0;
        const keys = new Set((config.projects || []).map((k) => String(k).trim().toUpperCase()));
        let projectIds = null;
        if (keys.size) {
          projectIds = new Set();
          for await (const p of listProjects(s, signal)) if (keys.has(p.key)) projectIds.add(String(p.id));
        }
        // A page ends at a time and the next starts after it; worklogs that
        // share that time could fall between pages, so the next page starts
        // a millisecond earlier and the ones already read are skipped.
        let atEnd = new Set();
        for (;;) {
          const page = await s.call('GET', '/rest/api/3/worklog/updated', { query: { since }, signal }); // eslint-disable-line no-await-in-loop
          const values = page.values || [];
          const ids = values.filter((v) => !atEnd.has(v.worklogId)).map((v) => v.worklogId);
          const nextEnd = new Set(values.filter((v) => v.updatedTime === page.until).map((v) => v.worklogId));
          for (let k = 0; k < ids.length; k += 1000) {
            const batch = await s.call('POST', '/rest/api/3/worklog/list', { json: { ids: ids.slice(k, k + 1000) }, signal }); // eslint-disable-line no-await-in-loop
            for (const w of batch || []) {
              if (projectIds && w.issueId && !(await issueInProjects(s, w.issueId, projectIds, signal))) continue; // eslint-disable-line no-await-in-loop
              yield worklogRow(w);
            }
          }
          if (page.lastPage || !page.until || page.until - 1 <= since) return;
          atEnd = nextEnd;
          since = page.until - 1;
        }
      },
    },
    projects: {
      columns: PROJECT_COLUMNS,
      async *read(s, config, saved, signal) {
        for await (const p of listProjects(s, signal)) yield projectRow(p);
      },
    },
    users: {
      key: 'account_id',
      columns: USER_COLUMNS,
      async *read(s, config, saved, signal) {
        for (let at = 0; ; ) {
          const page = await s.call('GET', '/rest/api/3/users/search', { query: { startAt: at, maxResults: 1000 }, signal }); // eslint-disable-line no-await-in-loop
          const list = Array.isArray(page) ? page : [];
          for (const u of list) yield userRow(u);
          if (!list.length) return;
          at += list.length;
        }
      },
    },
    sprints: {
      columns: SPRINT_COLUMNS,
      async *read(s, config, saved, signal) {
        const seen = new Set();
        for (let at = 0; ; ) {
          const boards = await s.call('GET', '/rest/agile/1.0/board', { query: { startAt: at, maxResults: 50, type: 'scrum' }, signal }); // eslint-disable-line no-await-in-loop
          for (const board of boards.values || []) {
            for (let k = 0; ; ) {
              const page = await s.call('GET', `/rest/agile/1.0/board/${board.id}/sprint`, { query: { startAt: k, maxResults: 50 }, signal }); // eslint-disable-line no-await-in-loop
              for (const sp of page.values || []) {
                if (seen.has(sp.id)) continue;
                seen.add(sp.id);
                yield sprintRow(sp, board.id);
              }
              if (page.isLast !== false || !(page.values || []).length) break;
              k += page.values.length;
            }
          }
          if (boards.isLast !== false || !(boards.values || []).length) return;
          at += boards.values.length;
        }
      },
    },
  };

  async function* listProjects(s, signal) {
    for (let at = 0; ; ) {
      const page = await s.call('GET', '/rest/api/3/project/search', { query: { startAt: at, maxResults: 50, expand: 'description,lead' }, signal }); // eslint-disable-line no-await-in-loop
      for (const p of page.values || []) yield p;
      if (page.isLast !== false || !(page.values || []).length) return;
      at += page.values.length;
    }
  }

  // Whether a worklog's issue is in one of the projects (cached per issue).
  const issueProject = new Map();
  async function issueInProjects(s, issueId, projectIds, signal) {
    if (!issueProject.has(issueId)) {
      const issue = await s.call('GET', `/rest/api/3/issue/${issueId}`, { query: { fields: 'project' }, signal });
      issueProject.set(issueId, issue.fields && issue.fields.project ? String(issue.fields.project.id) : null);
    }
    return projectIds.has(issueProject.get(issueId));
  }

  class JiraSource extends Source {
    constructor() {
      super({
        type: 'source-jira',
        displayName: 'Jira',
        description: 'Reads issues, comments, worklogs, projects, users and sprints from a Jira Cloud site.',
        icon: inlet.kit.badgeIcon('JI', '#0c66e4'),
        documentationUrl: spec().documentationUrl,
      });
    }

    spec() {
      return spec();
    }

    async checkConnection(config) {
      const s = session(config);
      let me;
      try {
        me = await s.myself();
      } catch (error) {
        if (error.status === 401) return [false, `Jira refused the sign-in to ${s.site}: check the email and API token.`];
        if (error.status === 404) return [false, `There is no Jira Cloud site at ${s.site}.`];
        throw error;
      }
      const keys = (config.projects || []).map((k) => String(k).trim().toUpperCase()).filter(Boolean);
      const found = [];
      for await (const p of listProjects(s)) found.push(p.key);
      const missing = keys.filter((k) => !found.includes(k));
      if (keys.length && missing.length === keys.length) return [false, `Signed in to ${s.site} as ${me.displayName}, but none of the projects can be browsed: ${missing.join(', ')}.`];
      return [true, `Signed in to ${s.site} as ${me.displayName} (time zone ${me.timeZone || 'UTC'}). ${keys.length ? keys.length - missing.length : found.length} project${(keys.length ? keys.length - missing.length : found.length) === 1 ? '' : 's'} to read${missing.length ? `; cannot browse: ${missing.join(', ')}` : ''}.`];
    }

    async streams(config) {
      return Object.entries(DEFS)
        .filter(([name]) => name !== 'sprints' || config.sprints !== false)
        .map(([name, def]) => new JiraStream(name, config, def));
    }
  }

  return new JiraSource();
};

module.exports = { createJiraSource, isoTime, jqlTime, siteOf, issueRow, spec };
