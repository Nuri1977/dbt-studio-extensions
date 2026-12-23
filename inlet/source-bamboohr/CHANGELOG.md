# Changelog

## 0.1.0 (Dec 23 2026)

- First version: BambooHR source for Rosetta Inlet, as a config file run by the core's connector engine with a small hook that turns BambooHR's changed table data (keyed by employee ID) into rows. Reads employees, employee changes, job information, employment status, compensation, time off requests, users and fields of a BambooHR company through API v1, and optionally job openings and applications; employee changes, the three history tables and time off are incremental. Tested on recorded responses in the API's documented shape, not on a real account yet.
