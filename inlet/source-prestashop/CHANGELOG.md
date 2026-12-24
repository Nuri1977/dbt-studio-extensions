# Changelog

## 0.1.0 (Dec 23 2026)

- First version: PrestaShop source for Rosetta Inlet, as a config file run by the core's connector engine with hooks for PrestaShop's times, empty lists and translated fields. Reads order details, order states, combinations, stock, carriers and currencies (full refresh), and orders, order histories, customers, addresses, products, categories, carts and manufacturers (incremental on `date_upd`, order histories on `date_add`) of a PrestaShop shop through its webservice, signed in with a webservice key. Tested on recorded responses in the API's documented shape, not on a real shop yet.
