# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Calendly source for Rosetta Inlet, as a config file run by the core's connector engine. Reads the signed-in user, organization memberships, groups, event types, scheduled events and their invitees, routing forms and their submissions (full refresh), and the Enterprise activity log (incremental on `occurred_at`) through Calendly's API v2, for a whole organization or one user. Tested on recorded responses in the API's documented shape, not on a real account yet.
