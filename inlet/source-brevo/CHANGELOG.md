# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Brevo source for Rosetta Inlet, as a config file run by the core's connector engine. Reads contacts, deals and companies (incremental on their modification time, with Brevo's `modifiedSince`), transactional email events (incremental on `date`, in windows of days), and lists, folders, email campaigns with their statistics, SMS campaigns, email templates and senders (full refresh) through Brevo's API v3, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
