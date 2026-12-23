# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Help Scout source for Rosetta Inlet, as a config file run by the core's connector engine. Reads conversations and their threads (incremental, filtered on Help Scout's change time with `modifiedSince`, cursor on the sync's start time), customers (incremental on `updated_at`), and inboxes, inbox folders, users, teams, tags and workflows (full refresh) through the Inbox API (v3 for conversations and customers, 2.0 for the rest), signed in with an app's ID and secret (OAuth 2.0 client credentials). Tested on recorded responses in the API's documented shape, not on a real account yet.
