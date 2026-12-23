# Changelog

## 0.1.0 (Dec 23 2026)

- First version: SurveyMonkey source for Rosetta Inlet, as a config file run by the core's connector engine. Reads the signed-in user, survey folders, surveys, their questions and collectors, contact lists and contacts (full refresh), and survey responses (incremental on `date_modified`) through SurveyMonkey's API v3, in the US, EU or Canada data center. Tested on recorded responses in the API's documented shape, not on a real account yet.
