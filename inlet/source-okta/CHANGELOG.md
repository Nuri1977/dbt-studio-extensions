# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Okta source for Rosetta Inlet, as a config file run by the core's connector engine. Reads group members, group rules, applications, application group assignments and user types (full refresh), users (incremental on `lastUpdated`, with Okta's search so deprovisioned users come too), groups (incremental on the later of `lastUpdated` and `lastMembershipUpdated`) and the System Log (incremental on `published`, bounded requests, at most 89 days back) of an Okta org through the Okta Management API v1, signed in with an API token (`SSWS`). Tested on recorded responses in the API's documented shape, not on a real org yet.
