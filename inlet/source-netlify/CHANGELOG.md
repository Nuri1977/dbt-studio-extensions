# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Netlify source for Rosetta Inlet, as a config file run by the core's connector engine. Reads the signed-in user, teams, team members, sites, deploys, builds, forms, form submissions, notification hooks, environment variable names (never their values), DNS zones and DNS records of a Netlify account. Through the Netlify API (`https://api.netlify.com/api/v1`). Tested on recorded responses in the API's documented shape, not on a real account yet.
