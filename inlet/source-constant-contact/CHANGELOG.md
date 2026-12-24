# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Constant Contact source for Rosetta Inlet, as a config file run by the core's connector engine, with a sign-in hook that keeps the refresh token Constant Contact replaces and a hook for its next-page links. Reads contacts and email campaigns (incremental on `updated_at`), and contact lists, tags, custom fields, segments and email campaign summaries (full refresh) through the V3 API. Tested on recorded responses in the API's documented shape, not on a real account yet.
