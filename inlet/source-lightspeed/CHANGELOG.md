# Changelog

## 0.1.0 (Dec 25 2026)

- First version: Lightspeed Retail (X-Series) source for Rosetta Inlet, as a config file run by the core's connector engine; it has no code of its own. Reads sales, products, customers, inventory, outlets and users through the X-Series API 2.0, signed in with a personal token; every stream is incremental on the object version, deleted objects included. Tested on recorded responses in the API's documented shape, not on a real account yet.
