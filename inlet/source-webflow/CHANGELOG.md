# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Webflow source for Rosetta Inlet, as a config file run by the core's connector engine. Reads sites, pages, components, CMS collections, collection fields, assets, forms, webhooks (full refresh), CMS items (incremental on `last_updated`) and form submissions (incremental on `date_submitted`) and, if chosen, ecommerce products, product SKUs and orders, of every Webflow site a token can see or the sites you pick, through the Webflow Data API v2, signed in with a site token. Tested on recorded responses in the API's documented shape, not on a real site yet.
