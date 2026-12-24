# Changelog

## 0.1.0 (Dec 23 2026)

- First version: Brex source for Rosetta Inlet, as a config file run by the core's connector engine. Reads users, departments, locations, cost centers, cards, card accounts, business (cash) accounts, card statements, budgets, spend limits, vendors and transfers (full refresh), card transactions and business account transactions (incremental on `posted_at_date`, with days read again) and expenses (incremental on `updated_at`) of a Brex account through the Brex API (`https://api.brex.com`), signed in with a user token. Tested on recorded responses in the API's documented shape, not on a real account yet.
