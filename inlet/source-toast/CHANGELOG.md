# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Toast source for Rosetta Inlet, as a config file run by the core's connector engine, with its sign-in in hooks.js. Reads orders (incremental on the change time, a week at a time) and employees, jobs, dining options and revenue centers (full refresh) through the Toast API, signed in with an API access client ID and secret, in production or the sandbox. Tested on recorded responses in the API's documented shape, not on a real account yet.
