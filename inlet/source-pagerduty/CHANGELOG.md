# Changelog

## 0.1.0 (Dec 23 2026)

- First version: PagerDuty source for Rosetta Inlet, as a config file run by the core's connector engine. Reads incidents and log entries (incremental on `created_at`, in time windows), services, users, teams, escalation policies, schedules, the current on-calls and priorities (full refresh) of a PagerDuty account through REST API v2, in the US or EU service region. Tested on recorded responses in the API's documented shape, not on a real account yet.
