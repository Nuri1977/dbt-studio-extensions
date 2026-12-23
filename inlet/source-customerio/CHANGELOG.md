# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Customer.io source for Rosetta Inlet, as a config file run by the core's connector engine. Reads campaigns, campaign actions, newsletters, API-triggered broadcasts, segments, segment members, transactional messages, sender identities and snippets (full refresh), message deliveries (incremental on `created`, in time windows) and activities (incremental on `timestamp`, read newest first) of a Customer.io workspace in the US or EU region through the App API, signed in with an App API key. Tested on recorded responses in the API's documented shape, not on a real account yet.
