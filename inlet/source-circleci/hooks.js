'use strict';
// Code the CircleCI config cannot say on its own.
//
// slugs: the "Projects" setting as a list of project slugs. A slug is
// vcs/org/repo (gh/acme/api, bb/acme/api) or, for projects that sign in
// through the CircleCI GitHub App or GitLab, circleci/<org id>/<project id>.
// Commas, spaces or new lines separate them; a project's address in the
// CircleCI web app (app.circleci.com/pipelines/github/acme/api) is read as
// its slug too.
//
// readWorkflows and readJobs: CircleCI's API v2 lists workflows per pipeline
// (GET /pipeline/{id}/workflow) and jobs per workflow (GET /workflow/{id}/job),
// and pipelines per project newest first, with no filter on time. So both
// streams page through each project's pipelines (GET /project/{slug}/pipeline)
// until the pipelines are older than where the read starts, and ask for the
// workflows (and their jobs) of each pipeline from then on. Each page is
// followed with its next_page_token.

const VCS = { github: 'gh', gh: 'gh', bitbucket: 'bb', bb: 'bb', circleci: 'circleci', gitlab: 'circleci' };

const slugOf = (text) => {
  let s = String(text || '').trim();
  if (!s) return null;
  s = s.replace(/^https?:\/\/(app\.)?circleci\.com\//i, '').replace(/^pipelines\//i, '').replace(/^\/+|\/+$/g, '');
  const parts = s.split('/').filter(Boolean);
  if (parts.length < 3) return null;
  const vcs = VCS[parts[0].toLowerCase()];
  if (!vcs) return null;
  return `${vcs}/${parts[1]}/${parts[2]}`;
};

const slugs = (text) => {
  const out = [];
  for (const part of String(text || '').split(/[\s,]+/)) {
    const slug = slugOf(part);
    if (slug && !out.includes(slug)) out.push(slug);
  }
  return out;
};

const timeOf = (value) => {
  if (value === null || value === undefined || value === '') return null;
  const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(String(value)) ? `${value}T00:00:00Z` : String(value));
  return Number.isFinite(t) ? t : null;
};

// Every item of a paged list, following next_page_token.
async function* pages(send, path, query = {}) {
  let token = null;
  for (;;) {
    const res = await send({ path, query: { ...query, ...(token ? { 'page-token': token } : {}) } }); // eslint-disable-line no-await-in-loop
    const items = res.body && Array.isArray(res.body.items) ? res.body.items : [];
    yield items;
    const next = res.body ? res.body.next_page_token : null;
    if (!next || next === token || !items.length) return;
    token = next;
  }
}

// The pipelines of a project created at or after `from`, newest first.
async function* pipelinesSince(send, slug, from) {
  for await (const items of pages(send, `/project/${slug}/pipeline`)) {
    for (const p of items) {
      const t = timeOf(p.created_at);
      if (from !== null && t !== null && t < from) return;
      yield p;
    }
  }
}

async function* workflowsOf(send, pipeline, slug) {
  for await (const items of pages(send, `/pipeline/${pipeline.id}/workflow`)) {
    for (const w of items) yield { ...w, pipeline_id: w.pipeline_id || pipeline.id, pipeline_number: w.pipeline_number ?? pipeline.number, project_slug: w.project_slug || pipeline.project_slug || slug };
  }
}

async function* readWorkflows({ start, slice, send }) {
  const from = timeOf(start);
  for await (const pipeline of pipelinesSince(send, slice.value, from)) {
    yield* workflowsOf(send, pipeline, slice.value);
  }
}

async function* readJobs({ start, slice, send }) {
  const from = timeOf(start);
  for await (const pipeline of pipelinesSince(send, slice.value, from)) {
    for await (const w of workflowsOf(send, pipeline, slice.value)) {
      for await (const items of pages(send, `/workflow/${w.id}/job`)) {
        for (const job of items) {
          yield { ...job, project_slug: job.project_slug || w.project_slug, workflow_id: w.id, workflow_name: w.name, workflow_created_at: w.created_at, pipeline_id: w.pipeline_id, pipeline_number: w.pipeline_number };
        }
      }
    }
  }
}

module.exports = { slugs, slugOf, readWorkflows, readJobs };
