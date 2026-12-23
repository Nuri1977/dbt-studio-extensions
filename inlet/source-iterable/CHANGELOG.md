# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Iterable source for Rosetta Inlet, as a config file run by the core's connector engine, with a hook for the data export's newline-delimited JSON. Reads campaigns, lists, templates, channels, message types and journeys (full refresh), and exports email sends, opens, clicks, bounces and unsubscribes, push sends, SMS sends, purchases and custom events (incremental on `created_at`, in time windows) and users (incremental on `profile_updated_at`) of an Iterable project in the US or EU data center, signed in with an API key. Tested on recorded responses in the API's documented shape, not on a real project yet.
