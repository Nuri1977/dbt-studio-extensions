# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Thinkific source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads enrollments (incremental on when they changed) and users, courses, orders and products (full refresh) through the Thinkific Admin API (`https://api.thinkific.com/api/public/v1`), signed in with the school's API key and subdomain. Tested on recorded responses in the API's documented shape, not on a real account yet.
