# Changelog

## 0.2.0

- The connector is now a config file (`connector.json`) run by the Inlet core's connector engine, instead of JavaScript. It needs Rosetta Inlet 0.2.0 or later. Streams, columns, sign-in and behaviour are unchanged: on the recorded API, it reads the same records in the same order, saves the same state and sends the same requests as 0.1.0.

## 0.1.0

- First version: Stripe source for Rosetta Inlet. Twelve streams (customers, charges, payment intents, refunds, invoices, subscriptions, products, prices, balance transactions, payouts, disputes, events), secret or restricted key, Connect accounts, a pinned API version, incremental by creation time in windows. Tested on recorded responses, not on a real account yet.
