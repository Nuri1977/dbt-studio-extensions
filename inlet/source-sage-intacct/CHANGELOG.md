# Changelog

## 0.1.0 (Dec 24 2026)

- First version: Sage Intacct source for Rosetta Inlet, as a config file run by the core's connector engine, with a hook for the OAuth sign-in. Reads customers, vendors, general ledger accounts, AR invoices, AP bills and journal entries (incremental on `audit.modifiedDateTime`) through the Sage Intacct REST API's query service, signed in with an app's client credentials as a Web Services user. Tested on recorded responses in the API's documented shape, not on a real account yet.
