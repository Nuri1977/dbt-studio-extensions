# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Razorpay source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads payments, orders and refunds (incremental on the creation time) and customers, settlements, invoices, plans and subscriptions (full refresh) through the Razorpay API v1, signed in with a key id and secret. Tested on recorded responses in the API's documented shape, not on a real account yet.
