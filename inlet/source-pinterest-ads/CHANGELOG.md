# Changelog

## 0.1.0 (Dec 22 2026)

- First version: Pinterest Ads source for Rosetta Inlet, as a config file run by the core's connector engine with hooks for the sign-in (Pinterest replaces the refresh token on every refresh; the newest is kept in Studio's keystore) and for campaign, ad group and ad analytics (at most 250 IDs a request). Reads ad accounts, campaigns, ad groups, ads and daily ad account, campaign, ad group and ad analytics of your Pinterest ad accounts (Pinterest API v5). Tested on sample data in the API's documented shape, not on a real account yet.
