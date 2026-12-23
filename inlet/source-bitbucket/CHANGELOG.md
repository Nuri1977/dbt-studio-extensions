# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Bitbucket source for Rosetta Inlet, as a config file run by the core's connector engine. Reads repositories, projects and workspace members (full refresh), pull requests and issues (incremental on `updated_on`), commits and pipelines (incremental, read newest first), and branches of a Bitbucket Cloud workspace through REST API 2.0, signed in with an API token and the Atlassian account email or a Bearer access token. Tested on recorded responses in the API's documented shape, not on a real account yet.
