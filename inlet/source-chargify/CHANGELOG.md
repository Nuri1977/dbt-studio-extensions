# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Chargify (Maxio Advanced Billing) source for Rosetta Inlet, as a config file run by the core's connector engine, with one hook that unwraps list answers. Reads customers, subscriptions and invoices (incremental on `updated_at`), transactions (incremental on `created_at`) and products (full refresh) of a site, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
