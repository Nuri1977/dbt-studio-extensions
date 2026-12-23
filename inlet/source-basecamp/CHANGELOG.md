# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Basecamp source for Rosetta Inlet, as a config file run by the core's connector engine with a sign-in hook. Reads projects (active and archived) and people (full refresh), and to-do lists, to-dos, messages, comments, documents, uploads, schedule entries, card table cards and check-in answers (incremental on `updated_at`, through `GET /projects/recordings.json` sorted by last change, newest first) of a Basecamp account, signed in with an OAuth app and refresh token (Launchpad; a replaced refresh token is kept) or a pasted access token. Tested on recorded responses in the API's documented shape, not on a real account yet.
