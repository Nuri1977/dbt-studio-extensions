# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Smartsheet source for Rosetta Inlet, as a config file run by the core's connector engine with a small hook for cells keyed by column title. Reads sheet rows (incremental on `modified_at`, with `rowsModifiedSince`), sheets, columns, workspaces, reports, dashboards, users and groups (full refresh) through Smartsheet API 2.0 in the US, EU, Australia or Gov region, signed in with an API access token. Tested on recorded responses in the API's documented shape, not on a real account yet.
