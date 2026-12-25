# Changelog

## 0.1.0 (Dec 24 2026)

- First version: SmartRecruiters source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads candidates (incremental on when they were updated) and jobs and users (full refresh) through the SmartRecruiters API (`https://api.smartrecruiters.com`), signed in with an API key (SmartToken). Tested on recorded responses in the API's documented shape, not on a real account yet.
