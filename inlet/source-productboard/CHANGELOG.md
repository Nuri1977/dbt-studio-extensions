# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Productboard source for Rosetta Inlet, as a config file run by the core's connector engine with three small template hooks. Reads products, components, features, subfeatures, initiatives, objectives, key results, releases, release groups, users and companies (each incremental on `updatedAt`, through the entity search's `updatedAt` filter), notes (incremental on `updatedAt`, with `updatedFrom`), and members, teams and team members (full refresh) of a Productboard workspace through the Productboard REST API v2, signed in with an API token (bearer). Built on v2 because Productboard sunset its v1 API on July 8, 2026. Tested on recorded responses in the API's documented shape, not on a real workspace yet.
