# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Workable source for Rosetta Inlet, as a config file run by the core's connector engine, with small records hooks for lists Workable sends in either shape. Reads jobs and candidates (incremental on `updated_at`), job activities (incremental on `created_at`), members, external recruiters, pipeline stages, disqualification reasons, events and, if chosen, departments and requisitions of a Workable account through the Workable API (SPI v3), signed in with an access token. Tested on recorded responses in the API's documented shape, not on a real account yet.
