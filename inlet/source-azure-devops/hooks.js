'use strict';
// Code the Azure DevOps config cannot say on its own.
//
// organization: the organization's name, from the name itself or any address
// of it (https://dev.azure.com/acme, https://dev.azure.com/acme/Project,
// https://acme.visualstudio.com).
//
// names and wanted: the optional "Projects" setting as a list of project
// names, and whether a project is one of them (any case; every project when
// the list is empty).
//
// readWorkItems: Azure DevOps has no list of work items. They are found with
// a WIQL query (POST {project}/_apis/wit/wiql), which answers IDs only, at
// most 20,000 at a time, and read 200 at a time (POST
// {project}/_apis/wit/workitemsbatch). So each project's work items changed
// since where the read starts are asked for oldest change first, with
// timePrecision=true so the start is to the second; when a query reaches the
// limit, the next one starts at the last work item's changed date (the
// range includes it), and the work items read twice are kept once (the
// stream dedupes). If more than the limit share one changed date, no query
// can get past them, and the sync stops with an error rather than skip work
// items.

const limits = { wiql: 20000, batch: 200 };

const organization = (text) => {
  let s = String(text || '').trim();
  if (!s) return null;
  s = s.replace(/^https?:\/\//i, '');
  let m = /^([A-Za-z0-9][A-Za-z0-9-]*)\.visualstudio\.com(\/|$)/i.exec(s);
  if (m) return m[1];
  m = /^(?:dev\.azure\.com\/)?([A-Za-z0-9][A-Za-z0-9-]*)(\/.*)?$/i.exec(s);
  if (m && m[1].toLowerCase() !== 'dev') return m[1];
  return null;
};

const names = (text) => {
  const out = [];
  for (const part of String(text || '').split(/[,\n]+/)) {
    const name = part.trim();
    if (name && !out.some((n) => n.toLowerCase() === name.toLowerCase())) out.push(name);
  }
  return out;
};

const wanted = (name, list) => !Array.isArray(list) || !list.length || list.some((n) => String(n).toLowerCase() === String(name || '').toLowerCase());

// A time as WIQL takes it with timePrecision=true (UTC, to the second).
const wiqlTime = (value) => {
  if (value === null || value === undefined || value === '') return '1970-01-01T00:00:00Z';
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? `${value}T00:00:00Z` : String(value));
  if (!Number.isFinite(t)) return '1970-01-01T00:00:00Z';
  return `${new Date(t).toISOString().slice(0, 19)}Z`;
};

const field = (item, name) => (item && item.fields ? item.fields[name] : undefined);

async function* readWorkItems({ start, slice, send }) {
  const project = slice.parent || {};
  const where = project.id || project.name;
  let from = wiqlTime(start);
  for (;;) {
    const res = await send({ // eslint-disable-line no-await-in-loop
      method: 'POST',
      path: `/${encodeURIComponent(where)}/_apis/wit/wiql`,
      query: { 'api-version': '7.1', timePrecision: 'true', $top: limits.wiql },
      json: { query: `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.ChangedDate] >= '${from}' ORDER BY [System.ChangedDate] ASC, [System.Id] ASC` },
    });
    const ids = ((res.body && res.body.workItems) || []).map((w) => w.id).filter((id) => id !== null && id !== undefined);
    let last = null;
    for (let i = 0; i < ids.length; i += limits.batch) {
      const batch = await send({ // eslint-disable-line no-await-in-loop
        method: 'POST',
        path: `/${encodeURIComponent(where)}/_apis/wit/workitemsbatch`,
        query: { 'api-version': '7.1' },
        json: { ids: ids.slice(i, i + limits.batch), errorPolicy: 'omit' },
      });
      const byId = new Map(((batch.body && batch.body.value) || []).filter(Boolean).map((w) => [w.id, w]));
      // In the order the query gave (oldest change first).
      for (const id of ids.slice(i, i + limits.batch)) {
        const item = byId.get(id);
        if (!item) continue; // eslint-disable-line no-continue
        last = item;
        yield item;
      }
    }
    if (ids.length < limits.wiql) return;
    const next = wiqlTime(field(last, 'System.ChangedDate'));
    if (!last || next <= from) {
      const error = new Error(`Azure DevOps's work item query finds at most ${limits.wiql} work items at a time, and more than that in project ${project.name || where} were changed at ${from}, so the sync stopped rather than skip some. Set a start date after that time.`);
      error.failureType = 'config_error';
      throw error;
    }
    from = next;
  }
}

module.exports = { organization, names, wanted, wiqlTime, readWorkItems, limits };
