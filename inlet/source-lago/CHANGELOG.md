# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Lago source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads invoices (incremental on the issuing date) and customers, subscriptions of every status, credit notes, plans, billable metrics and coupons (full refresh) through the Lago API v1, signed in with an API key, on Lago Cloud or a self-hosted Lago. Tested on recorded responses in the API's documented shape, not on a real account yet.
