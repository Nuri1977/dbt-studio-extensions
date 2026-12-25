# Changelog

## 0.1.0 (Dec 25 2026)

- First version: AWeber source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads accounts, lists, the subscribers of each list and the sent broadcasts of each list (full refresh) through the AWeber API 1.0, signed in with an OAuth 2 app and a refresh token. Tested on recorded responses in the API's documented shape, not on a real account yet.
