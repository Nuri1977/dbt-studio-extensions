# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Etsy source for Rosetta Inlet, as a config file run by the core's connector engine with a sign-in hook. Reads the shop, shop sections, shipping profiles, return policies and production partners (full refresh), listings of every state (incremental on `updated_timestamp`, newest change first), receipts and their transactions (incremental on the receipt's `updated_timestamp`, through `min_last_modified`), payment account ledger entries (incremental on `created_timestamp`, in 30-day windows) and reviews (incremental on `created_timestamp`) of an Etsy shop through the Etsy Open API v3, signed in with an app's keystring and shared secret and an OAuth refresh token (a replaced refresh token is kept). Tested on recorded responses in the API's documented shape, not on a real shop yet.
