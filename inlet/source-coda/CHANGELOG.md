# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Coda source for Rosetta Inlet, as a config file run by the core's connector engine. Reads docs (all the token can see, or chosen IDs), pages, tables and views, columns, formulas, controls and, if chosen, sharing permissions (full refresh), and the rows of every table (incremental on `updated_at`: each sync reads the rows and keeps those changed since the last one) through Coda API v1, signed in with an API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
