# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Wrike source for Rosetta Inlet, as a config file run by the core's connector engine, with one hook. Reads the account, contacts, spaces, folders, projects, workflows, custom statuses and custom fields (full refresh), and tasks and time logs (incremental on `updatedDate`) and comments (incremental on `createdDate`, in windows of at most 7 days) of a Wrike account through Wrike's REST API v4, signed in with a permanent access token, on the account's own data center. Tested on recorded responses in the API's documented shape, not on a real account yet.
