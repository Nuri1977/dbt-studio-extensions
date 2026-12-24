# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Remote (remote.com) source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads expenses (incremental on the expense date) and employments, time off and incentives (full refresh) through the Remote API v1, signed in with a company API token, on production or the Remote sandbox. Tested on recorded responses in the API's documented shape, not on a real account yet.
