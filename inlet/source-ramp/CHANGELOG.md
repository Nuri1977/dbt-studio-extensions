# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Ramp source for Rosetta Inlet, as a config file run by the core's connector engine. Reads the business, users, departments, locations, cards, funds, spend programs, bills, vendors, receipts, statements and transfers (full refresh), and transactions and reimbursements (incremental on `updated_at`) of a Ramp account through the Ramp Developer API, signed in with an app's client credentials. Tested on recorded responses in the API's documented shape, not on a real account yet.
