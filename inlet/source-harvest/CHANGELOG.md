# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Harvest source for Rosetta Inlet, as a config file run by the core's connector engine. Reads time entries, expenses, invoices, estimates, projects, task assignments, clients, contacts, tasks and users of a Harvest account through the Harvest API v2, all incremental on `updated_at`. Tested on recorded responses in the API's documented shape, not on a real account yet.
