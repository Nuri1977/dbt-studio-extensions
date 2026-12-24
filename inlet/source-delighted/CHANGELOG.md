# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Delighted source for Rosetta Inlet, as a config file run by the core's connector engine. Reads people (full refresh, cursor paging by the `Link` header), survey responses (incremental on the later of `created_at` and `updated_at`: new responses by `since` and changed ones by `updated_since`, each bounded by the time the sync started), unsubscribes (incremental on `unsubscribed_at`) and bounces (incremental on `bounced_at`) of a Delighted account through the Delighted REST API v1, signed in with the API key (HTTP basic auth). Tested on recorded responses in the API's documented shape, not on a real account yet.
