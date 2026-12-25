# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Teamtailor source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads candidates and job applications (incremental on the update time) and jobs, stages, users, departments and locations (full refresh) through the Teamtailor JSON:API (version 20240404), signed in with an API key, in the EU or North America region. Tested on recorded responses in the API's documented shape, not on a real account yet.
