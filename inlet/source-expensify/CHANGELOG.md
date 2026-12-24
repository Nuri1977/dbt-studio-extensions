# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Expensify source for Rosetta Inlet, as a config file run by the core's connector engine, with hooks for the Integration Server's jobs. Reads policies (full refresh), and expense reports and their expenses (incremental on the report's creation date, reading the last 30 days again) by exporting them through a template, signed in with partner credentials. Tested on recorded responses in the API's documented shape, not on a real account yet.
