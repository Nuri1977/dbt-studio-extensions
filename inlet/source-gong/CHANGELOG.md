# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Gong source for Rosetta Inlet, as a config file run by the core's connector engine, with read hooks for the lists that Gong answers with HTTP 404 when nothing matches. Reads users, workspaces, scorecards, keyword trackers and AI trackers (full refresh), calls, call details (`POST /v2/calls/extensive`) and call transcripts (incremental by windows of call start time, reading a few days again for calls Gong processes late), answered scorecards (incremental on `reviewTime`) and daily user activity (incremental by day) through the Gong API v2, signed in with an access key and secret (Basic auth) at the company's API base URL. Tested on recorded responses in the API's documented shape, not on a real Gong company yet.
