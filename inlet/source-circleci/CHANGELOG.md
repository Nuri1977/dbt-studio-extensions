# Changelog

## 0.1.0 (Dec 23 2026)

- First version: CircleCI source for Rosetta Inlet, as a config file run by the core's connector engine, with hooks for the project list and for workflows and jobs (which CircleCI lists per pipeline). Reads projects, schedules, project environment variable names, workflow insights, contexts, context environment variable names and collaborations (full refresh), and pipelines (incremental on `created_at`), workflows (incremental on `created_at`) and jobs (incremental on their workflow's `created_at`), with a look-back for workflows still running, through the CircleCI API v2, signed in with a personal API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
