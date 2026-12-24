# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Adyen source for Rosetta Inlet, as a config file run by the core's connector engine. Reads companies, merchant accounts, stores, terminals, terminal actions, company and merchant webhooks, payment method settings and, if chosen, users and API credentials (full refresh) through the Adyen Management API v3, and, for a balance platform, transactions (incremental on `creation_date`) and transfers (incremental on `created_at`) through the Adyen Transfers API v4, in the test or live environment, signed in with an API key (and optionally the balance platform's own key). Adyen's APIs do not list payments. Tested on recorded responses in the APIs' documented shape, not on a real account yet.
