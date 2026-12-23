# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Dropbox source for Rosetta Inlet, as a config file run by the core's connector engine with a few hooks that build the JSON bodies of Dropbox's POST-only API. Reads the account, space usage, shared links, shared folders and file requests (full refresh), files and folders (the whole tree under a folder, incremental on `server_modified`), and, for a team app, the team info, members and groups (full refresh) and the team activity log (incremental on `timestamp`), through Dropbox API v2, signed in with OAuth 2 (app key, secret and refresh token) or a generated access token. Metadata only, never file contents. Tested on recorded responses in the API's documented shape, not on a real account yet.
