# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Campaign Monitor source for Rosetta Inlet, as a config file run by the core's connector engine, with a read hook that finds the clients to read (all the key sees, or the Client IDs given) and keeps only their basic details. Reads sent campaigns (incremental on `sent_date`), campaign opens, clicks and bounces (incremental on `date`), active and unsubscribed subscribers (incremental on `date`), and clients, lists, segments, templates, campaign summaries and suppression lists (full refresh) through API v3.3, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
