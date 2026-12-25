# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Factorial source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads employees, teams, locations, leave types, leaves and attendance shifts (all full refresh) through Factorial's dated API, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
