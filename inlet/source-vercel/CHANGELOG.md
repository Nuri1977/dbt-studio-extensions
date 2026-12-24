# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Vercel source for Rosetta Inlet, as a config file run by the core's connector engine. Reads the signed-in user, teams, projects, deployments, project environment variable names (never their values), domains, aliases, webhooks and, for a team, its members from Vercel. Through the Vercel REST API (`https://api.vercel.com`). Tested on recorded responses in the API's documented shape, not on a real account yet.
