# Changelog

## 0.1.0 (Dec 23 2026)

- First version: FreshBooks source for Rosetta Inlet, as a config file run by the core's connector engine with hooks (a sign-in hook that keeps the one-time-use refresh token FreshBooks replaces, and template functions for its times). Reads clients, invoices, payments, expenses and items (incremental on `updated`, with `search[updated_min]`), projects (incremental on `updated_at`, with `updated_since`), and taxes, estimates, credit notes, other income, bills, time entries, team members and services (full refresh) of a FreshBooks business, signed in with an OAuth app and refresh token or a pasted access token. Accounting times, which FreshBooks gives without a zone in US/Eastern time, are written in UTC. Tested on recorded responses in the API's documented shape, not on a real account yet.
