# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Segment source for Rosetta Inlet, as a config file run by the core's connector engine. Reads a workspace's sources, destinations, warehouses, tracking plans, users and audit trail through the Segment Public API (`https://api.segmentapis.com`, or the EU host). Connection settings and write keys are never read into the warehouse. Tested on recorded responses in the API's documented shape, not on a real workspace yet.
