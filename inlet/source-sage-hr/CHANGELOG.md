# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Sage HR source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads employees, terminated employees, teams, positions, leave policies and leave requests (all full refresh; leave requests from the start date to a year ahead) through the Sage HR API, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
