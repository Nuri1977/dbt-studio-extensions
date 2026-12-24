# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Rollbar source for Rosetta Inlet, as a config file run by the core's connector engine. Reads items, occurrences, deploys and environments of a Rollbar project and, with an account access token, the account's projects, teams, users and team memberships. Through the Rollbar API v1 (`https://api.rollbar.com/api/1`). Tested on recorded responses in the API's documented shape, not on a real project yet.
