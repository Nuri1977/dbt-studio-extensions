# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Azure DevOps source for Rosetta Inlet, as a config file run by the core's connector engine, with hooks for the organization name, the project list and work items. Reads projects, teams, team iterations, Git repositories, pull requests, build (pipeline) definitions and users (full refresh), and commits, pushes, completed builds and work items (incremental) of an Azure DevOps Services organization through the Azure DevOps REST API 7.1, signed in with a personal access token. Tested on recorded responses in the API's documented shape, not on a real organization yet.
