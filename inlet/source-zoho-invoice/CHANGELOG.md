# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Zoho Invoice source for Rosetta Inlet, as a config file run by the core's connector engine, with a sign-in hook. Reads contacts, invoices, estimates, customer payments and expenses (incremental on when they last changed) and items (full refresh) through the Zoho Invoice API v3, signed in with a Self Client's refresh token. Tested on recorded responses in the API's documented shape, not on a real account yet.
