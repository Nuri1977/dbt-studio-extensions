# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Paylocity source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads employees, each employee's job and pay details and earnings, and the company code lists (all full refresh) through the Paylocity Web Link API, signed in with client credentials. Tested on recorded responses in the API's documented shape, not on a real account yet.
