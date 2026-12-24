# Changelog

## 0.1.0 (Dec 24 2026)

- First version: NetSuite source for Rosetta Inlet, as a config file run by the core's connector engine, with a hook for the certificate sign-in. Reads customers, vendors, employees, items, accounts and transactions (incremental on `lastmodifieddate`) through the SuiteQL endpoint of NetSuite's REST web services, signed in with OAuth 2.0 client credentials (machine to machine) and a certificate's private key. Tested on recorded responses in the API's documented shape, not on a real account yet.
