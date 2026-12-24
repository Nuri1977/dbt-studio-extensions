# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Qualtrics source for Rosetta Inlet, as a config file run by the core's connector engine with hooks for the sign-in (API token or OAuth client credentials) and the response export. Reads surveys, survey questions and distributions (full refresh), survey responses through Qualtrics' asynchronous response export (incremental on the last modified date) and, if chosen, users, groups, XM Directory directories, mailing lists and contacts through the Qualtrics API v3 on any datacenter. Tested on recorded responses in the API's documented shape, not on a real account yet.
