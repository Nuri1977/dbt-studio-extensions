# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Yotpo source for Rosetta Inlet, as a config file run by the core's connector engine, with a hook for Yotpo's sign-in. Reads reviews (incremental on the update time) and products (full refresh) through the Yotpo API v1, signed in with the app key and secret key. Tested on recorded responses in the API's documented shape, not on a real account yet.
