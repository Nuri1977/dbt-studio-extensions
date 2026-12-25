# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Paystack source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads transactions and customers (incremental on the creation time) and refunds, settlements, subscriptions, plans, transfers and disputes (full refresh) through the Paystack API, signed in with a secret key. Tested on recorded responses in the API's documented shape, not on a real account yet.
