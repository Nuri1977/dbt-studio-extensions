# Changelog

## 0.1.0 (Dec 25 2026)

- First version: JazzHR source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads applicants (incremental on the day they applied) and jobs, hires, users and activities (full refresh) through the JazzHR API v1, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
