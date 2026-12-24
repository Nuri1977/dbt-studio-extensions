# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Zoho Desk source for Rosetta Inlet, as a config file run by the core's connector engine, with a sign-in hook for Zoho's OAuth. Reads tickets (incremental on `modified_time`, searched by windows of changes), and contacts, accounts, agents, departments, products and tasks (full refresh) through API v1, in every Zoho data center. Tested on recorded responses in the API's documented shape, not on a real organization yet.
