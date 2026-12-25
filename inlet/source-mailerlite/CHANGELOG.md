# Changelog

## 0.1.0 (Dec 24 2026)

- First version: MailerLite source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads subscribers, groups, segments, campaigns (sent, draft and ready) and automations through the MailerLite API (`https://connect.mailerlite.com/api`), signed in with an API token. Tested on recorded responses in the API's documented shape, not on a real account yet.
