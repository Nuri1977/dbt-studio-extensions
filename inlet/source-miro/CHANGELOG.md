# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Miro source for Rosetta Inlet, as a config file run by the core's connector engine with a sign-in hook. Reads boards, board members, board items, frames, tags and connectors (full refresh) of a Miro team through the REST API v2, and, with an organization ID on the Enterprise plan, organization members, teams and team members (full refresh) and audit logs (incremental on `createdAt`, at most 89 days back), signed in with a pasted access token or an app's client ID, secret and refresh token (Miro replaces the refresh token on each use; the newest is kept). Tested on recorded responses in the API's documented shape, not on a real team yet.
