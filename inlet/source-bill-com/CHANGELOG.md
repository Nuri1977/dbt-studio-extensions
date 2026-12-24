# Changelog

## 0.1.0 (Dec 24 2026)

- First version: BILL (Bill.com) source for Rosetta Inlet, as a config file run by the core's connector engine, with a hook for BILL's session sign-in. Reads vendors, customers, bills, invoices and payments (incremental on `updatedTime`) and the chart of accounts (full refresh) through BILL's API v3, signed in with a user, its password, the organization ID and a developer key, in production or a developer sandbox. Tested on recorded responses in the API's documented shape, not on a real account yet.
