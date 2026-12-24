# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Google Forms source for Rosetta Inlet, as a config file run by the core's connector engine, with small template functions for form IDs, questions and answers. Reads the forms' Drive files (found with the Drive API v3, or given by ID or edit link), forms, items and questions (full refresh), and responses and one row per answer (incremental on `last_submitted_time`, with the API's `timestamp >` filter) through the Google Forms API v1, signed in with a service account key or an OAuth refresh token and read-only scopes. Tested on recorded responses in the API's documented shape, not on a real account yet.
