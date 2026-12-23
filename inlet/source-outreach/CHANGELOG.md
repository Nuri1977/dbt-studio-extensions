# Changelog

## 0.1.0

- First version: Outreach source for Rosetta Inlet, as a config file run by the core's connector engine with a few hooks. Reads prospects, accounts, opportunities, sequences, sequence states, mailings, calls, tasks, users and stages of an Outreach org; seven of them incremental by last change. Signs in with an OAuth app and a refresh token that Outreach replaces on every use (the newest is kept in Studio's keystore). Tested on recorded responses in the API's documented shape, not on a real org or in the desktop app yet.
