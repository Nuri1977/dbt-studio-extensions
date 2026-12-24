# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Magento (Adobe Commerce) source for Rosetta Inlet, as a config file run by the core's connector engine, with small template functions that read Magento's times as UTC, write its `updated_at` filter and fill in its error messages. Reads orders, invoices, credit memos, shipments, customers and products (incremental on `updated_at`), and categories, customer groups, websites, store views, CMS pages and blocks, inventory sources (if chosen), cart price rules and coupons (full refresh) of a Magento Open Source or Adobe Commerce store through its REST API (V1), signed in with an integration's access token as a Bearer token. Tested on recorded responses in the API's documented shape, not on a real store yet.
