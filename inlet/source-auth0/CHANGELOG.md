# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Auth0 source for Rosetta Inlet, as a config file run by the core's connector engine, with two read hooks. Reads applications (clients), connections, APIs (resource servers), roles, organizations, organization members and actions (full refresh), users (incremental on `updated_at`, through Auth0's user search in windows of at most 1,000 results) and the tenant log (incremental on `log_id`, by checkpoint) of an Auth0 tenant through the Auth0 Management API v2, signed in as a Machine to Machine application (client credentials). Client secrets, connection options and identity provider tokens are left out. Tested on recorded responses in the API's documented shape, not on a real tenant yet.
