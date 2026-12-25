# Changelog

## 0.1.0 (Dec 24 2026)

- First version: GoCardless source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads payments (incremental on when they were created) and customers, mandates, payouts and subscriptions (full refresh) through the GoCardless API (`https://api.gocardless.com`, version 2015-07-06, or the sandbox), signed in with a read-only access token. Tested on recorded responses in the API's documented shape, not on a real account yet.
