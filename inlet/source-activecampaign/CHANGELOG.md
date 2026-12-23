# Changelog

## 0.1.0 (Dec 23 2026)

- First version: ActiveCampaign source for Rosetta Inlet, as a config file run by the core's connector engine. Reads contacts (incremental on `udate`), deals (incremental on `mdate`), and list subscriptions, pipelines, deal stages, accounts, lists, tags, campaigns, automations and users (full refresh) through ActiveCampaign's API v3, signed in with the account's API URL and an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
