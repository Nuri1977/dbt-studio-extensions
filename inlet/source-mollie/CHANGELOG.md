# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Mollie source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads payments, refunds, chargebacks, customers and subscriptions (full refresh) through the Mollie API v2 (`https://api.mollie.com/v2`), signed in with a live_ or test_ API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
