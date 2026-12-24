# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Paddle source for Rosetta Inlet, as a config file run by the core's connector engine. Reads products, prices, discounts, discount groups, customers, subscriptions, adjustments and notification destinations (full refresh), customers' addresses and businesses (if chosen, full refresh), transactions (incremental on `updated_at`) and events (incremental on `occurred_at`, at most 89 days back) of a Paddle Billing account through the Paddle API (version 1), live or sandbox, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
