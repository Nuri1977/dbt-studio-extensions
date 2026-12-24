# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Zoho Books source for Rosetta Inlet, as a config file run by the core's connector engine, with a hook for the Zoho sign-in. Reads contacts, invoices, bills, customer payments and expenses (incremental on `last_modified_time`) and items and the chart of accounts (full refresh) of one organization through the Zoho Books API v3, signed in with a Self Client's refresh token, in any Zoho data center. Tested on recorded responses in the API's documented shape, not on a real account yet.
