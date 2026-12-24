# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Cloudflare source for Rosetta Inlet, as a config file run by the core's connector engine. Reads accounts, zones, DNS records, account members, Workers scripts, Pages projects, R2 buckets, load balancers, zone rulesets and audit logs of the Cloudflare accounts an API token can read. Through the Cloudflare API v4 (`https://api.cloudflare.com/client/v4`). Tested on recorded responses in the API's documented shape, not on a real account yet.
