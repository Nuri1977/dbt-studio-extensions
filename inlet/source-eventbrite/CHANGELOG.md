# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Eventbrite source for Rosetta Inlet, as a config file run by the core's connector engine with one template hook for its time filter. Reads organizations, events, venues, ticket classes and categories (full refresh) and attendees and orders (incremental on `changed`) of an Eventbrite account through the Eventbrite API v3, signed in with a private token. Tested on recorded responses in the API's documented shape, not on a real account yet.
