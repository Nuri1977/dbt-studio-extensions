# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Zuora source for Rosetta Inlet, as a config file run by the core's connector engine. Reads accounts, contacts, subscriptions, rate plans, rate plan charges, products, product rate plans and product rate plan charges (read whole the first time) and invoices, invoice items, credit memos, payments, refunds and usage (from an optional start date) of a Zuora tenant through Zuora's Object Query API on any Zuora REST endpoint, every stream incremental on `updated_date`, signed in with an OAuth client (client credentials), with an optional entity for Multi-entity tenants. Tested on recorded responses in the API's documented shape, not on a real tenant yet.
