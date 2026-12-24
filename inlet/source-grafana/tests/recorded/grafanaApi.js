'use strict';
// Recorded Grafana HTTP API for the tests, written by hand from Grafana's own
// HTTP API reference (grafana.com/docs/grafana/latest/developer-resources/
// api-reference/http-api), in the shape it documents. NOT captured from a
// real Grafana: every record here is sample data made up for the tests.
//
// A self-hosted Grafana served under a sub-path (https://grafana.example.com
// /grafana), signed in with a service account token as a Bearer token; a
// wrong token answers 401 { message }, and a Viewer token 403 { message } on
// what needs the Admin role. GET /api/org (the token's organization),
// /api/org/users (a plain list), /api/teams/search and
// /api/serviceaccounts/search (perpage and page from 1; { totalCount, teams
// | serviceAccounts, page, perPage }), /api/search (type dash-folder or
// dash-db, limit at most 5000 and page from 1; a plain list),
// /api/library-elements (kind, perPage and page; { result: { elements } }),
// /api/datasources (a plain list, no secure settings),
// /api/v1/provisioning/alert-rules, /contact-points and /mute-timings
// (plain lists), and /api/annotations (from and to in milliseconds, both
// needed for the time filter, an annotation counted when it starts at or
// before to and ends at or after from; limit, 100 by default; type alert or
// annotation; newest first; no pages). One 429 on the way.

const ORIGIN = 'https://grafana.example.com';
const PREFIX = '/grafana';
const TOKEN = 'glsa_recordedAdminToken0000000000000000_0a1b2c3d';
const VIEWER_TOKEN = 'glsa_recordedViewerToken000000000000000_4e5f6a7b';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const T0 = Date.parse('2025-01-01T00:00:00Z');
const COUNTS = { users: 40, teams: 12, folders: 30, dashboards: 1240, library: 130, datasources: 8, serviceAccounts: 5, rules: 45, contactPoints: 6, annotations: 3000 };

const iso = (t) => new Date(t).toISOString();
const pad = (k, n) => String(k).padStart(n, '0');
const denied = (permission) => ({ status: 403, json: { accessErrorId: 'ACE0000000001', message: `You'll need additional permissions to perform this action. Permissions needed: ${permission}`, title: 'Access denied' } });

const createGrafanaApi = () => {
  let data;
  let calls = 0;
  // Annotations: one every 20 minutes from five days before 2025-01-01, so
  // 360 are older than the start date; every tenth is a 10-minute region,
  // every fourth an alert state change.
  const A0 = T0 - 5 * DAY;

  const folderUid = (k) => `fold${pad(k, 4)}`;
  const folder = (k) => ({
    id: 100 + k,
    uid: folderUid(k),
    orgId: 1,
    title: `Team folder ${k}`,
    uri: `db/team-folder-${k}`,
    url: `/grafana/dashboards/f/${folderUid(k)}/team-folder-${k}`,
    slug: '',
    type: 'dash-folder',
    tags: [],
    isStarred: false,
    sortMeta: 0,
    // Folders 20 to 29 are inside folders 0 to 9 (nested folders).
    ...(k >= 20 ? { folderUid: folderUid(k - 20), folderTitle: `Team folder ${k - 20}`, folderUrl: `/grafana/dashboards/f/${folderUid(k - 20)}/` } : {}),
  });

  const dashboard = (k) => ({
    id: 1000 + k,
    uid: `dash-${pad(k, 5)}`,
    orgId: 1,
    title: `Service ${k} overview`,
    uri: `db/service-${k}-overview`,
    url: `/grafana/d/dash-${pad(k, 5)}/service-${k}-overview`,
    slug: '',
    type: 'dash-db',
    tags: k % 3 ? ['prod', `team-${k % 5}`] : [],
    isStarred: k % 50 === 0,
    sortMeta: 0,
    // Every eighth dashboard is in the root (General) folder.
    ...(k % 8 === 0 ? {} : { folderId: 100 + (k % COUNTS.folders), folderUid: folderUid(k % COUNTS.folders), folderTitle: `Team folder ${k % COUNTS.folders}`, folderUrl: `/grafana/dashboards/f/${folderUid(k % COUNTS.folders)}/` }),
  });

  const annotation = (k, at) => {
    const alert = k % 4 === 0;
    return {
      id: 50000 + k,
      ...(alert ? { alertUID: `rule-${pad(k % COUNTS.rules, 3)}`, alertName: `High error rate ${k % COUNTS.rules}`, newState: k % 8 ? 'Alerting' : 'Normal', prevState: k % 8 ? 'Normal' : 'Alerting' } : {}),
      dashboardUID: `dash-${pad(k % COUNTS.dashboards, 5)}`,
      dashboardId: 1000 + (k % COUNTS.dashboards),
      panelId: 1 + (k % 6),
      userId: alert ? 0 : 1 + (k % COUNTS.users),
      login: alert ? '' : `user${k % COUNTS.users}`,
      email: alert ? '' : `user${k % COUNTS.users}@example.com`,
      avatarUrl: '/grafana/avatar/0',
      time: at,
      timeEnd: k % 10 === 0 ? at + 10 * MINUTE : at,
      created: at + MINUTE,
      updated: at + MINUTE,
      text: alert ? '' : `Deployed release ${k}`,
      tags: alert ? [] : ['deploy', `service-${k % 7}`],
      data: alert ? { values: { B: 3.2 } } : {},
    };
  };

  const build = () => {
    data = {
      org: { id: 1, name: 'Acme Observability', address: { address1: '', address2: '', city: 'Skopje', zipCode: '', state: '', country: 'MK' } },
      users: Array.from({ length: COUNTS.users }, (_, k) => ({
        orgId: 1,
        userId: 1 + k,
        uid: `u${pad(k, 6)}`,
        email: `user${k}@example.com`,
        name: `User ${k}`,
        avatarUrl: `/grafana/avatar/${pad(k, 32)}`,
        login: `user${k}`,
        role: k === 0 ? 'Admin' : k % 4 === 0 ? 'Editor' : 'Viewer',
        lastSeenAt: iso(T0 + k * HOUR),
        lastSeenAtAge: `${k + 1}d`,
        accessControl: {},
        isDisabled: k % 13 === 12,
        authLabels: k % 2 ? ['Google'] : [],
        isExternallySynced: k % 2 === 1,
      })),
      teams: Array.from({ length: COUNTS.teams }, (_, k) => ({ id: 1 + k, uid: `team${pad(k, 4)}`, orgId: 1, name: `Team ${k}`, email: k % 2 ? `team${k}@example.com` : '', avatarUrl: '/grafana/avatar/0', memberCount: 2 + k, permission: 0, accessControl: {} })),
      folders: Array.from({ length: COUNTS.folders }, (_, k) => folder(k)),
      dashboards: Array.from({ length: COUNTS.dashboards }, (_, k) => dashboard(k)),
      library: Array.from({ length: COUNTS.library }, (_, k) => ({
        id: 300 + k,
        orgId: 1,
        folderId: k % 4 ? 100 + (k % COUNTS.folders) : 0,
        folderUid: k % 4 ? folderUid(k % COUNTS.folders) : '',
        uid: `lib-${pad(k, 4)}`,
        name: `Request rate ${k}`,
        kind: 1,
        type: ['timeseries', 'stat', 'table', 'text'][k % 4],
        description: k % 3 ? `Requests per second of service ${k}` : '',
        model: { type: ['timeseries', 'stat', 'table', 'text'][k % 4], title: `Request rate ${k}`, targets: [{ refId: 'A', expr: `sum(rate(http_requests_total{service="svc-${k}"}[5m]))` }] },
        version: 1 + (k % 3),
        meta: {
          folderName: k % 4 ? `Team folder ${k % COUNTS.folders}` : 'General',
          folderUid: k % 4 ? folderUid(k % COUNTS.folders) : '',
          connectedDashboards: k % 5,
          created: '2025-01-02T09:56:17+01:00',
          updated: iso(T0 + k * HOUR),
          createdBy: { id: 1, name: 'admin', avatarUrl: '/grafana/avatar/0' },
          updatedBy: { id: 2, name: k % 2 ? 'user1' : 'admin', avatarUrl: '/grafana/avatar/0' },
        },
      })),
      datasources: Array.from({ length: COUNTS.datasources }, (_, k) => {
        const type = ['prometheus', 'loki', 'tempo', 'grafana-postgresql-datasource', 'cloudwatch', 'elasticsearch', 'prometheus', 'loki'][k];
        return {
          id: 1 + k,
          uid: `ds${pad(k, 6)}`,
          orgId: 1,
          name: `${type}-${k}`,
          type,
          typeName: type,
          typeLogoUrl: `public/app/plugins/datasource/${type}/img/logo.svg`,
          access: 'proxy',
          url: type === 'cloudwatch' ? '' : `http://${type}.internal:${9000 + k}`,
          user: type.includes('postgres') ? 'grafana_reader' : '',
          database: type.includes('postgres') ? 'metrics' : '',
          basicAuth: k === 1,
          isDefault: k === 0,
          jsonData: type.includes('postgres') ? { sslmode: 'require', postgresVersion: 1500 } : { httpMethod: 'POST' },
          readOnly: k > 5,
        };
      }),
      serviceAccounts: Array.from({ length: COUNTS.serviceAccounts }, (_, k) => ({ id: 100 + k, uid: `sa${pad(k, 6)}`, name: `svc-${k}`, login: `sa-1-svc-${k}`, orgId: 1, isDisabled: k === 4, role: k === 0 ? 'Admin' : 'Viewer', tokens: k % 3, avatarUrl: '/grafana/avatar/0', accessControl: {} })),
      rules: Array.from({ length: COUNTS.rules }, (_, k) => ({
        id: 1 + k,
        uid: `rule-${pad(k, 3)}`,
        orgID: 1,
        folderUID: folderUid(k % 10),
        ruleGroup: `group-${k % 6}`,
        title: `High error rate ${k}`,
        condition: 'C',
        data: [
          { refId: 'A', queryType: '', relativeTimeRange: { from: 600, to: 0 }, datasourceUid: 'ds000000', model: { expr: `sum(rate(errors_total{service="svc-${k}"}[5m]))`, refId: 'A' } },
          { refId: 'C', queryType: '', relativeTimeRange: { from: 0, to: 0 }, datasourceUid: '__expr__', model: { type: 'threshold', expression: 'A', conditions: [{ evaluator: { params: [3], type: 'gt' } }], refId: 'C' } },
        ],
        updated: iso(T0 + k * DAY),
        noDataState: k % 5 ? 'NoData' : 'OK',
        execErrState: 'Error',
        for: ['5m', '1m', '0s'][k % 3],
        keepFiringFor: k % 9 ? '0s' : '10m',
        annotations: { summary: `Error rate of service ${k} is high` },
        labels: { team: `team-${k % 4}`, severity: k % 2 ? 'warning' : 'critical' },
        provenance: k % 7 === 0 ? 'api' : '',
        isPaused: k % 11 === 0,
        notification_settings: k % 3 === 0 ? { receiver: 'oncall-slack' } : null,
        record: null,
      })),
      contactPoints: Array.from({ length: COUNTS.contactPoints }, (_, k) => {
        const type = ['email', 'slack', 'webhook', 'pagerduty', 'email', 'teams'][k];
        return { uid: `cp${pad(k, 6)}`, name: k === 1 ? 'oncall-slack' : `${type}-${k}`, type, settings: type === 'slack' ? { url: '[REDACTED]', recipient: '#oncall' } : type === 'email' ? { addresses: `ops${k}@example.com` } : { url: '[REDACTED]' }, disableResolveMessage: k === 3, provenance: '' };
      }),
      muteTimings: [
        { name: 'weekends', time_intervals: [{ weekdays: ['saturday', 'sunday'] }], version: 'a1b2c3', provenance: '' },
        { name: 'nightly-maintenance', time_intervals: [{ times: [{ start_time: '02:00', end_time: '03:00' }], location: 'Europe/Skopje' }], version: 'd4e5f6', provenance: 'api' },
        { name: 'holidays', time_intervals: [{ days_of_month: ['25'], months: ['december'] }], version: '0a9b8c', provenance: '' },
      ],
      annotations: Array.from({ length: COUNTS.annotations }, (_, k) => annotation(k, A0 + k * 20 * MINUTE)),
    };
  };
  build();

  const intParam = (req, name, def) => {
    if (!req.query.has(name)) return def;
    const v = Number(req.query.get(name));
    return Number.isInteger(v) && v >= 0 ? v : null;
  };
  const searchPage = (req, rows, key) => {
    const perpage = intParam(req, 'perpage', 1000) || 1000;
    const page = intParam(req, 'page', 1) || 1;
    return { json: { totalCount: rows.length, [key]: rows.slice((page - 1) * perpage, page * perpage), page, perPage: perpage } };
  };

  const handler = (req) => {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
    if (token !== TOKEN && token !== VIEWER_TOKEN) return { status: 401, json: { message: 'Invalid API key', traceID: '' } };
    calls += 1;
    if (calls === 6) return { status: 429, headers: { 'retry-after': '1' }, json: { message: 'Too many requests' } };
    if (req.method !== 'GET') return { status: 405, json: { message: 'Method not allowed' } };
    if (!req.path.startsWith(`${PREFIX}/`)) return { status: 404, text: '404 page not found' };
    const p = req.path.slice(PREFIX.length);
    const admin = token === TOKEN;

    if (p === '/api/org') return { json: { id: data.org.id, name: data.org.name, address: data.org.address } };
    if (p === '/api/org/users') return admin ? { json: data.users } : denied('org.users:read');
    if (p === '/api/teams/search') return admin ? searchPage(req, data.teams, 'teams') : denied('teams:read');
    if (p === '/api/serviceaccounts/search') return admin ? searchPage(req, data.serviceAccounts, 'serviceAccounts') : denied('serviceaccounts:read');
    if (p === '/api/search') {
      let limit = intParam(req, 'limit', 1000);
      if (!limit || limit > 5000) limit = 1000;
      const page = intParam(req, 'page', 1) || 1;
      const type = req.query.get('type');
      const rows = type === 'dash-folder' ? data.folders : type === 'dash-db' ? data.dashboards : data.folders.filter((f) => !f.folderUid).concat(data.dashboards);
      return { json: rows.slice((page - 1) * limit, page * limit) };
    }
    if (p === '/api/library-elements') {
      const perPage = intParam(req, 'perPage', 100) || 100;
      const page = intParam(req, 'page', 1) || 1;
      const rows = req.query.get('kind') === '1' || !req.query.has('kind') ? data.library : [];
      return { json: { result: { totalCount: rows.length, page, perPage, elements: rows.slice((page - 1) * perPage, page * perPage) } } };
    }
    if (p === '/api/datasources') return admin ? { json: data.datasources } : denied('datasources:read');
    if (p === '/api/v1/provisioning/alert-rules') return admin ? { json: data.rules } : denied('alert.provisioning:read');
    if (p === '/api/v1/provisioning/contact-points') return admin ? { json: data.contactPoints } : denied('alert.provisioning:read');
    if (p === '/api/v1/provisioning/mute-timings') return admin ? { json: data.muteTimings } : denied('alert.provisioning:read');
    if (p === '/api/annotations') {
      const from = intParam(req, 'from', 0);
      const to = intParam(req, 'to', 0);
      const limit = intParam(req, 'limit', 100) || 100;
      if (from === null || to === null) return { status: 400, json: { message: 'bad request data' } };
      let rows = data.annotations;
      if (from > 0 && to > 0) rows = rows.filter((a) => a.time <= to && a.timeEnd >= from);
      const type = req.query.get('type');
      if (type === 'alert') rows = rows.filter((a) => a.alertUID);
      if (type === 'annotation') rows = rows.filter((a) => !a.alertUID);
      rows = rows.slice().sort((a, b) => b.time * 1000 + b.timeEnd - (a.time * 1000 + a.timeEnd));
      return { json: rows.slice(0, limit) };
    }
    return { status: 404, json: { message: 'Not found' } };
  };

  return {
    token: TOKEN,
    viewerToken: VIEWER_TOKEN,
    origin: ORIGIN,
    handler,
    data: () => data,
    // A new user, dashboard, alert rule and five new annotations; one
    // dashboard moved to another folder and one rule paused.
    advance: () => {
      const now = Date.now();
      data.users.push({ ...data.users[1], userId: 1 + COUNTS.users, uid: `u${pad(COUNTS.users, 6)}`, login: `user${COUNTS.users}`, email: `user${COUNTS.users}@example.com`, name: `User ${COUNTS.users}`, lastSeenAt: iso(now - MINUTE) });
      data.dashboards.push(dashboard(COUNTS.dashboards));
      Object.assign(data.dashboards[1], { folderUid: folderUid(29), folderTitle: 'Team folder 29' });
      data.rules.push({ ...data.rules[1], id: 1 + COUNTS.rules, uid: `rule-${pad(COUNTS.rules, 3)}`, title: `High error rate ${COUNTS.rules}`, updated: iso(now - HOUR) });
      Object.assign(data.rules[2], { isPaused: true, updated: iso(now - 10 * MINUTE) });
      for (let k = 0; k < 5; k += 1) data.annotations.push(annotation(COUNTS.annotations + k + 1, now - (5 - k) * 5 * MINUTE));
    },
  };
};

module.exports = { createGrafanaApi, ORIGIN };
