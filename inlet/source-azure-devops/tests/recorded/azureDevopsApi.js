'use strict';
// Recorded Azure DevOps REST API (7.1) for the tests, written by hand from
// Microsoft's Azure DevOps REST API reference (learn.microsoft.com/rest/api/
// azure/devops), in the shape it documents. NOT captured from a real
// organization: every record here is sample data made up for the tests.
//
// https://dev.azure.com/{organization} (and https://vssps.dev.azure.com/
// {organization} for Graph users), signed in with HTTP basic, an empty user
// name and a personal access token; a wrong token answers 401 with a short
// text page. Lists answer { count, value }. Projects and Graph users page by
// continuationToken, given back in the x-ms-continuationtoken header (Graph
// pages its answers itself, 20 to a page here); builds and build
// definitions by $top and continuationToken; teams, pull requests and pushes
// by $top and $skip; commits by searchCriteria.$top and searchCriteria.$skip,
// newest first, with searchCriteria.fromDate (inclusive). Builds take
// statusFilter, queryOrder and minTime (finished after it). Work items: WIQL
// (POST {project}/_apis/wit/wiql, IDs only, $top, timePrecision) and
// workitemsbatch (POST, at most 200 IDs). Errors in Azure DevOps's shape
// ({ $id, innerException, message, typeName, typeKey, errorCode, eventId }).
// One 429 on the way, with Retry-After.

const ORIGIN = 'https://dev.azure.com';
const VSSPS = 'https://vssps.dev.azure.com';
const ORG = 'rosetta-test';
const PAT = 'recordedsamplepatnotreal0000000000000000000000000000';
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const iso = (t) => new Date(t).toISOString();
const pad = (k, n) => String(k).padStart(n, '0');
const guid = (prefix, k) => `${prefix}-0000-4000-8000-${pad(k, 12)}`;
const list = (value, headers) => ({ json: { count: value.length, value }, ...(headers ? { headers } : {}) });
const adoError = (status, message, typeKey) => ({ status, json: { $id: '1', innerException: null, message, typeName: `Microsoft.TeamFoundation.${typeKey}, Microsoft.TeamFoundation`, typeKey, errorCode: 0, eventId: 3000 } });
const identity = (k) => ({ id: guid('70000000', k), displayName: `Dev ${k}`, uniqueName: `dev${k}@example.com`, descriptor: `aad.${pad(k, 8)}` });

const createAzureDevopsApi = () => {
  let calls = 0;
  let limited = false;
  const NOW = Date.now();
  const DAY0 = Math.floor((NOW - 30 * DAY) / DAY) * DAY;

  const projects = [
    { id: guid('a0000000', 1), name: 'Payments', description: 'Payment services', url: `${ORIGIN}/${ORG}/_apis/projects/${guid('a0000000', 1)}`, state: 'wellFormed', revision: 41, visibility: 'private', lastUpdateTime: iso(DAY0 - 3 * DAY) },
    { id: guid('a0000000', 2), name: 'Web', description: 'Web site', url: `${ORIGIN}/${ORG}/_apis/projects/${guid('a0000000', 2)}`, state: 'wellFormed', revision: 12, visibility: 'private', lastUpdateTime: iso(DAY0 - 9 * DAY) },
    { id: guid('a0000000', 3), name: 'Archive', description: null, url: `${ORIGIN}/${ORG}/_apis/projects/${guid('a0000000', 3)}`, state: 'wellFormed', revision: 3, visibility: 'private', lastUpdateTime: iso(DAY0 - 400 * DAY) },
  ];
  const P = Object.fromEntries(projects.map((p) => [p.id, p]));
  const projectOf = (key) => projects.find((p) => p.id === key || p.name.toLowerCase() === String(key).toLowerCase());

  const teams = [
    ['Payments', 'Payments Team'], ['Payments', 'Payments Ops'], ['Web', 'Web Team'], ['Archive', 'Archive Team'],
  ].map(([pname, name], i) => { const p = projectOf(pname); return { id: guid('b0000000', i + 1), name, url: `${ORIGIN}/${ORG}/_apis/projects/${p.id}/teams/${guid('b0000000', i + 1)}`, description: `The ${name}`, identityUrl: `${VSSPS}/${ORG}/_apis/Identities/${guid('b0000000', i + 1)}`, projectName: p.name, projectId: p.id }; });
  const iterations = Object.fromEntries(teams.map((t, ti) => [t.id, [0, 1, 2, 3].map((k) => {
    const s = DAY0 - 14 * DAY + k * 14 * DAY;
    return { id: guid('c0000000', ti * 10 + k), name: `Sprint ${k + 1}`, path: `${t.projectName}\\Sprint ${k + 1}`, attributes: { startDate: iso(s), finishDate: iso(s + 13 * DAY), timeFrame: s + 14 * DAY < NOW ? 'past' : s <= NOW ? 'current' : 'future' }, url: `${ORIGIN}/${ORG}/${t.projectId}/${t.id}/_apis/work/teamsettings/iterations/${guid('c0000000', ti * 10 + k)}` };
  })]));

  const repoOf = (k, pname, name, extra = {}) => { const p = projectOf(pname); return { id: guid('d0000000', k), name, url: `${ORIGIN}/${ORG}/${p.id}/_apis/git/repositories/${guid('d0000000', k)}`, project: { id: p.id, name: p.name, state: 'wellFormed', visibility: 'private' }, defaultBranch: 'refs/heads/main', size: 1048576 * k, remoteUrl: `https://${ORG}@dev.azure.com/${ORG}/${p.name}/_git/${name}`, sshUrl: `git@ssh.dev.azure.com:v3/${ORG}/${p.name}/${name}`, webUrl: `https://dev.azure.com/${ORG}/${p.name}/_git/${name}`, isDisabled: false, isInMaintenance: false, ...extra }; };
  const repos = [
    repoOf(1, 'Payments', 'payments-api'),
    repoOf(2, 'Payments', 'payments-old', { isDisabled: true }),
    (() => { const r = repoOf(3, 'Payments', 'payments-empty', { size: 0 }); delete r.defaultBranch; return r; })(),
    repoOf(4, 'Web', 'web-app', { isFork: false }),
    repoOf(5, 'Archive', 'legacy'),
  ];

  let commitSeq = 0;
  const commits = { [repos[0].id]: [], [repos[3].id]: [], [repos[4].id]: [] };
  const addCommit = (repo, t) => {
    commitSeq += 1;
    const who = identity(commitSeq % 6);
    commits[repo.id].unshift({ commitId: `${pad(commitSeq.toString(16), 8)}${'0'.repeat(32)}`, author: { name: who.displayName, email: who.uniqueName, date: iso(t - 10 * MINUTE) }, committer: { name: who.displayName, email: who.uniqueName, date: iso(t) }, comment: `Commit ${commitSeq}`, ...(commitSeq % 17 === 0 ? { commentTruncated: true } : {}), changeCounts: { Add: commitSeq % 3, Edit: 1 + (commitSeq % 5), Delete: commitSeq % 2 }, url: `${repo.url}/commits/${commitSeq}`, remoteUrl: `${repo.webUrl}/commit/${commitSeq}` });
  };
  for (let k = 0; k < 180; k += 1) addCommit(repos[0], DAY0 - 5 * DAY + k * 4 * HOUR);
  for (let k = 0; k < 60; k += 1) addCommit(repos[3], DAY0 - 3 * DAY + k * 12 * HOUR);
  for (let k = 0; k < 10; k += 1) addCommit(repos[4], DAY0 - 300 * DAY + k * DAY);

  const pushes = { [repos[0].id]: [], [repos[3].id]: [], [repos[4].id]: [] };
  const addPush = (repo, t) => {
    const list0 = pushes[repo.id];
    const pushId = list0.length + 1;
    list0.unshift({ pushId, date: iso(t), pushedBy: identity(pushId % 6), repository: { id: repo.id, name: repo.name }, url: `${repo.url}/pushes/${pushId}` });
  };
  for (let k = 0; k < 70; k += 1) addPush(repos[0], DAY0 - 4 * DAY + k * 10 * HOUR);
  for (let k = 0; k < 25; k += 1) addPush(repos[3], DAY0 - 2 * DAY + k * 24 * HOUR);

  let prSeq = 0;
  const prs = [];
  const addPr = (repo, t) => {
    prSeq += 1;
    const status = prSeq % 5 === 0 ? 'abandoned' : prSeq % 3 === 0 ? 'active' : 'completed';
    prs.unshift({
      repository: { id: repo.id, name: repo.name, project: repo.project }, pullRequestId: prSeq, codeReviewId: prSeq, status, createdBy: identity(prSeq % 6), creationDate: iso(t),
      ...(status !== 'active' ? { closedDate: iso(t + 6 * HOUR), closedBy: identity((prSeq + 1) % 6) } : {}),
      title: `Change ${prSeq}`, description: `Does change ${prSeq}`, sourceRefName: `refs/heads/feature/${prSeq}`, targetRefName: 'refs/heads/main', mergeStatus: 'succeeded', isDraft: prSeq % 7 === 0, mergeId: guid('e0000000', prSeq),
      lastMergeSourceCommit: { commitId: `src${pad(prSeq, 6)}` }, lastMergeTargetCommit: { commitId: `tgt${pad(prSeq, 6)}` }, ...(status === 'completed' ? { lastMergeCommit: { commitId: `mrg${pad(prSeq, 6)}` } } : {}),
      reviewers: [{ ...identity((prSeq + 2) % 6), vote: status === 'completed' ? 10 : 0, isRequired: true }], ...(prSeq % 4 === 0 ? { labels: [{ id: guid('f0000000', 1), name: 'needs-docs', active: true }] } : {}),
      ...(status === 'completed' ? { completionOptions: { mergeStrategy: 'squash', deleteSourceBranch: true } } : {}),
      url: `${repo.url}/pullRequests/${prSeq}`, supportsIterations: true,
    });
  };
  for (let k = 0; k < 130; k += 1) addPr(repos[0], DAY0 - 60 * DAY + k * 12 * HOUR);
  for (let k = 0; k < 20; k += 1) addPr(repos[3], DAY0 - 40 * DAY + k * 2 * DAY);
  addPr(repos[4], DAY0 - 500 * DAY);

  const defs = [['Payments', 'payments-ci', '\\'], ['Payments', 'payments-release', '\\release'], ['Payments', 'payments-nightly', '\\'], ['Web', 'web-ci', '\\'], ['Web', 'web-deploy', '\\']].map(([pname, name, path], i) => {
    const p = projectOf(pname);
    return { id: i + 1, name, path, type: 'build', queueStatus: i === 2 ? 'paused' : 'enabled', revision: 3 + i, createdDate: iso(DAY0 - (200 - i) * DAY), project: { id: p.id, name: p.name }, authoredBy: identity(i), quality: 'definition', url: `${ORIGIN}/${ORG}/${p.id}/_apis/build/Definitions/${i + 1}?revision=${3 + i}` };
  });

  let buildSeq = 0;
  const builds = [];
  const addBuild = (pname, defName, t, { running = false } = {}) => {
    buildSeq += 1;
    const p = projectOf(pname);
    const def = defs.find((d) => d.name === defName);
    const result = buildSeq % 13 === 0 ? 'failed' : buildSeq % 29 === 0 ? 'canceled' : buildSeq % 31 === 0 ? 'partiallySucceeded' : 'succeeded';
    const b = {
      id: buildSeq, buildNumber: `2026${pad(buildSeq, 5)}.1`, status: running ? 'inProgress' : 'completed', ...(running ? {} : { result, finishTime: iso(t) }), queueTime: iso(t - 20 * MINUTE), startTime: iso(t - 15 * MINUTE),
      url: `${ORIGIN}/${ORG}/${p.id}/_apis/build/Builds/${buildSeq}`, definition: { id: def.id, name: def.name, path: def.path, type: 'build', queueStatus: def.queueStatus }, project: { id: p.id, name: p.name },
      reason: buildSeq % 4 === 0 ? 'pullRequest' : 'individualCI', sourceBranch: buildSeq % 4 === 0 ? `refs/pull/${buildSeq}/merge` : 'refs/heads/main', sourceVersion: `${pad(buildSeq.toString(16), 8)}${'f'.repeat(32)}`,
      requestedFor: identity(buildSeq % 6), repository: { id: repos[pname === 'Payments' ? 0 : 3].id, type: 'TfsGit', name: repos[pname === 'Payments' ? 0 : 3].name }, priority: 'normal', retainedByRelease: false, tags: buildSeq % 10 === 0 ? ['release'] : [], triggerInfo: {},
    };
    builds.push(b);
    return b;
  };
  for (let k = 0; k < 250; k += 1) addBuild('Payments', k % 3 === 0 ? 'payments-nightly' : 'payments-ci', DAY0 - 2 * DAY + k * 3 * HOUR);
  const running = addBuild('Payments', 'payments-ci', NOW - 10 * MINUTE, { running: true });
  for (let k = 0; k < 40; k += 1) addBuild('Web', 'web-ci', DAY0 - DAY + k * 15 * HOUR);

  let wiSeq = 0;
  const workItems = [];
  const addWorkItem = (pname, t) => {
    wiSeq += 1;
    const type = wiSeq % 10 === 0 ? 'Epic' : wiSeq % 3 === 0 ? 'Bug' : wiSeq % 2 === 0 ? 'Task' : 'User Story';
    const fields = {
      'System.AreaPath': `${pname}\\Team ${wiSeq % 2}`, 'System.TeamProject': pname, 'System.IterationPath': `${pname}\\Sprint ${1 + (wiSeq % 4)}`, 'System.WorkItemType': type,
      'System.State': wiSeq % 4 === 0 ? 'Closed' : wiSeq % 4 === 1 ? 'New' : 'Active', 'System.Reason': wiSeq % 4 === 0 ? 'Completed' : 'New', 'System.CreatedDate': iso(t - 5 * DAY), 'System.CreatedBy': identity(wiSeq % 6),
      'System.ChangedDate': iso(t), 'System.ChangedBy': identity((wiSeq + 1) % 6), 'System.CommentCount': wiSeq % 3, 'System.Title': `Work item ${wiSeq}`,
      'Microsoft.VSTS.Common.Priority': 1 + (wiSeq % 4), ...(wiSeq % 4 === 0 ? { 'Microsoft.VSTS.Common.ClosedDate': iso(t) } : {}), ...(type === 'User Story' ? { 'Microsoft.VSTS.Scheduling.StoryPoints': (wiSeq % 8) + 0.5 } : {}),
      ...(wiSeq % 5 === 0 ? {} : { 'System.AssignedTo': identity((wiSeq + 2) % 6) }), ...(wiSeq % 6 === 0 ? { 'System.Tags': 'backend; urgent' } : {}), ...(wiSeq > 10 && type === 'Task' ? { 'System.Parent': wiSeq - 1 } : {}),
    };
    const p = projectOf(pname);
    workItems.push({ id: wiSeq, rev: 1 + (wiSeq % 7), fields, url: `${ORIGIN}/${ORG}/${p.id}/_apis/wit/workItems/${wiSeq}`, project: p.name });
  };
  for (let k = 0; k < 260; k += 1) addWorkItem('Payments', DAY0 - 4 * DAY + k * 2 * HOUR);
  for (let k = 0; k < 50; k += 1) addWorkItem('Web', DAY0 - 2 * DAY + k * 10 * HOUR);
  for (let k = 0; k < 5; k += 1) addWorkItem('Archive', DAY0 - 200 * DAY + k * DAY);

  const users = [];
  const addUser = (k) => users.push({ subjectKind: 'user', metaType: k % 9 === 0 ? 'guest' : 'member', directoryAlias: `dev${k}`, domain: k % 9 === 0 ? 'Windows Live ID' : guid('11111111', 1), principalName: `dev${k}@example.com`, mailAddress: `dev${k}@example.com`, origin: k % 9 === 0 ? 'msa' : 'aad', originId: guid('22222222', k), displayName: `Dev ${k}`, url: `${VSSPS}/${ORG}/_apis/Graph/Users/aad.${pad(k, 8)}`, descriptor: `aad.${pad(k, 8)}` });
  for (let k = 1; k <= 50; k += 1) addUser(k);

  const offsetPage = (rows, top, skip) => list(rows.slice(skip, skip + top));
  const tokenPage = (rows, top, token) => {
    const from = token ? Number(token) : 0;
    const page = rows.slice(from, from + top);
    return list(page, from + top < rows.length ? { 'x-ms-continuationtoken': String(from + top) } : undefined);
  };
  const intOf = (req, name, dflt) => (req.query.has(name) ? Number(req.query.get(name)) : dflt);

  const authorized = (req) => req.headers.authorization === `Basic ${Buffer.from(`:${PAT}`).toString('base64')}`;

  const handler = (req) => {
    calls += 1;
    if (!authorized(req)) return { status: 401, text: 'Access Denied: The Personal Access Token used has expired.' };
    if (calls === 7) {
      limited = true;
      return { status: 429, headers: { 'retry-after': '1', 'x-ratelimit-resource': 'ATCPU' }, json: { $id: '1', message: 'Request was blocked due to exceeding usage of resource ATCPU in namespace User.' } };
    }
    const p = decodeURIComponent(req.path);
    if (!p.startsWith(`/${ORG}/`)) return adoError(404, `VS800075: The project with id 'vstfs:///Classification/TeamProject/${p.split('/')[1]}' does not exist, or you do not have permission to access it.`, 'ProjectDoesNotExistException');
    const rest = p.slice(ORG.length + 1);
    if (rest === '/_apis/connectionData') return { json: { authenticatedUser: { id: guid('70000000', 1), descriptor: 'Microsoft.IdentityModel.Claims.ClaimsIdentity;dev1@example.com', subjectDescriptor: 'aad.00000001', providerDisplayName: 'Dev 1', isActive: true, properties: {} }, authorizedUser: { id: guid('70000000', 1), providerDisplayName: 'Dev 1' }, instanceId: guid('33333333', 1), deploymentId: guid('44444444', 1), deploymentType: 'hosted' } };
    if (req.method === 'GET' && !req.query.get('api-version')) return adoError(400, 'VS800003: This request expects an api-version.', 'VssVersionNotSpecifiedException');
    if (rest === '/_apis/graph/users') return tokenPage(users, 20, req.query.get('continuationToken'));
    if (rest === '/_apis/projects') return tokenPage(projects, intOf(req, '$top', 100), req.query.get('continuationToken'));
    let m = /^\/_apis\/projects\/([^/]+)\/teams$/.exec(rest);
    if (m) return offsetPage(teams.filter((t) => t.projectId === m[1]), intOf(req, '$top', 100), intOf(req, '$skip', 0));
    if (rest === '/_apis/git/repositories') return list(repos);
    m = /^\/([^/]+)(\/.*)$/.exec(rest);
    if (!m) return adoError(404, 'Not found', 'NotFound');
    const project = projectOf(m[1]);
    if (!project) return adoError(404, `VS800075: The project with id '${m[1]}' does not exist, or you do not have permission to access it.`, 'ProjectDoesNotExistException');
    const sub = m[2];
    m = /^\/([^/]+)\/_apis\/work\/teamsettings\/iterations$/.exec(sub);
    if (m) return iterations[m[1]] ? list(iterations[m[1]]) : adoError(404, 'The team does not exist.', 'TeamNotFoundException');
    if (sub === '/_apis/git/pullrequests') {
      const status = req.query.get('searchCriteria.status') || 'active';
      const rows = prs.filter((x) => x.repository.project.id === project.id && (status === 'all' || x.status === status));
      return offsetPage(rows, intOf(req, '$top', 101), intOf(req, '$skip', 0));
    }
    m = /^\/_apis\/git\/repositories\/([^/]+)\/(commits|pushes)$/.exec(sub);
    if (m) {
      const repo = repos.find((r) => r.id === m[1]);
      if (!repo || repo.project.id !== project.id) return adoError(404, `TF401019: The Git repository with name or identifier ${m[1]} does not exist or you do not have permissions for the operation you are attempting.`, 'GitRepositoryNotFoundException');
      if (repo.isDisabled) return adoError(403, `TF401019: The Git repository with name or identifier ${repo.name} is disabled.`, 'GitRepositoryDisabledException');
      const from = req.query.get('searchCriteria.fromDate');
      if (m[2] === 'commits') {
        const rows = (commits[repo.id] || []).filter((c) => !from || Date.parse(c.committer.date) >= Date.parse(from));
        return offsetPage(rows, intOf(req, 'searchCriteria.$top', 100), intOf(req, 'searchCriteria.$skip', 0));
      }
      const rows = (pushes[repo.id] || []).filter((x) => !from || Date.parse(x.date) >= Date.parse(from));
      return offsetPage(rows, intOf(req, '$top', 100), intOf(req, '$skip', 0));
    }
    if (sub === '/_apis/build/definitions') return tokenPage(defs.filter((d) => d.project.id === project.id), intOf(req, '$top', 100), req.query.get('continuationToken'));
    if (sub === '/_apis/build/builds') {
      if (req.query.get('queryOrder') !== 'finishTimeAscending' || req.query.get('statusFilter') !== 'completed') return adoError(400, 'Only the order and filter these tests use are recorded.', 'InvalidQuery');
      const min = req.query.get('minTime');
      const rows = builds.filter((b) => b.project.id === project.id && b.status === 'completed' && (!min || Date.parse(b.finishTime) > Date.parse(min))).sort((a, b) => Date.parse(a.finishTime) - Date.parse(b.finishTime));
      return tokenPage(rows, intOf(req, '$top', 1000), req.query.get('continuationToken'));
    }
    if (sub === '/_apis/wit/wiql' && req.method === 'POST') {
      const q = (req.body && req.body.query) || '';
      const mm = /\[System\.TeamProject\] = @project AND \[System\.ChangedDate\] >= '([^']+)' ORDER BY \[System\.ChangedDate\] ASC/.exec(q);
      if (!mm) return adoError(400, 'TF51006: The query statement is not recorded.', 'WiqlParseException');
      if (req.query.get('timePrecision') !== 'true' && mm[1].includes('T')) return adoError(400, "VS402625: Dates and times in WIQL need timePrecision to have a time; '" + mm[1] + "'", 'WorkItemTrackingQueryResultSizeLimitExceededException');
      const top = intOf(req, '$top', 20000);
      const rows = workItems.filter((w) => w.project === project.name && Date.parse(w.fields['System.ChangedDate']) >= Date.parse(mm[1])).sort((a, b) => Date.parse(a.fields['System.ChangedDate']) - Date.parse(b.fields['System.ChangedDate']) || a.id - b.id);
      if (rows.length > 20000 && top > 20000) return adoError(400, 'VS402337: The number of work items returned exceeds the size limit of 20000.', 'WorkItemTrackingQueryResultSizeLimitExceededException');
      return { json: { queryType: 'flat', queryResultType: 'workItem', asOf: iso(Date.now()), columns: [{ referenceName: 'System.Id', name: 'ID', url: `${ORIGIN}/${ORG}/_apis/wit/fields/System.Id` }], workItems: rows.slice(0, top).map((w) => ({ id: w.id, url: w.url })) } };
    }
    if (sub === '/_apis/wit/workitemsbatch' && req.method === 'POST') {
      const ids = (req.body && req.body.ids) || [];
      if (ids.length > 200) return adoError(400, 'VS403474: The maximum number of work items in a batch is 200.', 'InvalidArgumentValueException');
      return list(ids.map((id) => workItems.find((w) => w.id === id)).filter(Boolean).map(({ project: _p, ...w }) => w));
    }
    return adoError(404, `Route ${sub} is not recorded.`, 'NotFound');
  };

  return {
    org: ORG,
    pat: PAT,
    origin: ORIGIN,
    vssps: VSSPS,
    day0: DAY0,
    handler,
    rateLimited: () => limited,
    // New commits, pushes, a pull request, two finished builds (one of them
    // the build that was running), five work items changed and two new, and
    // a new user.
    advance: () => {
      const now = Date.now();
      for (let k = 3; k >= 1; k -= 1) addCommit(repos[0], now - k * 10 * MINUTE);
      addCommit(repos[3], now - 5 * MINUTE);
      addPush(repos[0], now - 9 * MINUTE);
      addPush(repos[3], now - 4 * MINUTE);
      addPr(repos[3], now - HOUR);
      Object.assign(running, { status: 'completed', result: 'succeeded', finishTime: iso(now - 2 * MINUTE) });
      addBuild('Web', 'web-deploy', now - 3 * MINUTE);
      for (const id of [3, 40, 100, 270, 290]) {
        const w = workItems.find((x) => x.id === id);
        w.rev += 1;
        w.fields = { ...w.fields, 'System.State': 'Closed', 'System.ChangedDate': iso(now - id * 1000) };
      }
      addWorkItem('Payments', now - 30 * MINUTE);
      addWorkItem('Web', now - 20 * MINUTE);
      addUser(51);
    },
  };
};

module.exports = { createAzureDevopsApi, ORIGIN, VSSPS, ORG };
