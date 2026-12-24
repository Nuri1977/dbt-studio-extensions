# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Jotform source for Rosetta Inlet, as a config file run by the core's connector engine with template hooks for Jotform's times. Reads the account, forms, form questions and reports (full refresh) and submissions, new and edited (incremental on `changed_at`), of a Jotform account on the standard, EU or HIPAA API, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
