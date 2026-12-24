# Inlet source: Brex

A **Brex** source for [Rosetta Inlet](../core): reads users, departments, locations, cost centers, cards, card and business accounts, card statements, card and business account transactions, expenses, budgets, spend limits, vendors and transfers of a Brex account through the **Brex API** (the Team, Transactions, Expenses, Budgets and Payments APIs, `https://api.brex.com`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Brex's API reference, in the shape it documents. This source has **not been run against a real Brex account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-brex-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Brex**, and fill in the form.

## Signing in

A Brex **user token**, sent as a Bearer token. Account admins and card admins can make one, once the company has accepted Brex's developer API agreement:

1. In the Brex dashboard, open **Developer → Settings** and click **Create Token**.
2. Name it, and pick its **scopes**: the read-only scopes of the streams you sync.

   | Scope | Streams |
   |---|---|
   | `users.readonly` | `users`, and **Test source** |
   | `departments.readonly`, `locations.readonly`, `cost_centers.readonly` | `departments`, `locations`, `cost_centers` |
   | `cards.readonly` | `cards` |
   | `accounts.card.readonly`, `statements.card.readonly`, `transactions.card.readonly` | `card_accounts`, `card_statements`, `card_transactions` |
   | `accounts.cash.readonly`, `transactions.cash.readonly` | `cash_accounts`, `cash_transactions` |
   | `expenses.card.readonly` | `expenses` |
   | `budgets.readonly` | `budgets`, `spend_limits` |
   | `vendors.readonly`, `transfers.readonly` | `vendors`, `transfers` |

3. Click **Allow Access** and copy the token at once: Brex shows it only once.

The token reads with its user's rights, so make it as an admin or bookkeeper to read the whole account (a regular user's token reads only that user's own card transactions and expenses). A token stops working when it is revoked, after **90 days without an API call**, or when its user is no longer active. Leave out a stream whose scope the token lacks; Brex answers 403 for it.

**Test source** asks for the token's user (`GET /v2/users/me`). The token is kept in Studio's keystore. Signing in as a Brex partner app (OAuth) is not offered yet.

## Settings

| Field | Default | Notes |
|---|---|---|
| User token | required | Kept in Studio's keystore. A pasted `Bearer ` in front is dropped. |
| Start date | none | Read card and business account transactions posted, and expenses changed, on or after this day (YYYY-MM-DD). Empty for all history. The other streams are always read whole. |
| Days to read again | `3` | Each incremental sync also reads transactions and expenses from this many days before where the last one stopped, as Brex advises for polling (a transaction can post later than the ones around it). |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `users` | `GET /v2/users` | `id` | Full refresh |
| `departments` | `GET /v2/departments` | `id` | Full refresh |
| `locations` | `GET /v2/locations` | `id` | Full refresh |
| `cost_centers` | `GET /v2/cost_centers` | `id` | Full refresh |
| `cards` | `GET /v2/cards` | `id` | Full refresh |
| `card_accounts` | `GET /v2/accounts/card` | `id` | Full refresh |
| `cash_accounts` | `GET /v2/accounts/cash` | `id` | Full refresh |
| `card_statements` | `GET /v2/accounts/card/primary/statements` | `id` | Full refresh |
| `card_transactions` | `GET /v2/transactions/card/primary` | `id` | Incremental on `posted_at_date` |
| `cash_transactions` | `GET /v2/transactions/cash/{id}`, for each business account | `id` | Incremental on `posted_at_date` |
| `expenses` | `GET /v1/expenses` | `id` | Incremental on `updated_at` |
| `budgets` | `GET /v2/budgets` | `budget_id` | Full refresh |
| `spend_limits` | `GET /v2/spend_limits` | `id` | Full refresh |
| `vendors` | `GET /v1/vendors` | `id` | Full refresh |
| `transfers` | `GET /v1/transfers` | `id` | Full refresh |

- **Paging**: every list answers `items` and `next_cursor`, which is sent back as `cursor` until it is empty. Lists are read 100 to a page (Brex's default), transactions 1,000 (Brex's most) and expenses 100 (their most).
- **Money** is two columns, as Brex sends it: the amount as an integer in the currency's smallest unit (cents for USD, so 700 is USD 7.00; signed where Brex signs it) and its ISO 4217 currency. Card transactions and expenses also have `usd_equivalent_amount` (US cents; Brex's estimate when neither currency is USD); expenses have the original, billing, receipt (`purchased_*`) and budget amounts.
- **Card transactions** are the settled transactions of every card account (`posted_at_start`, an RFC 3339 time, compared with each transaction's posting day), with `expand[]=expense_id` so each purchase names its expense. Brex asks for overlapping reads and dropping repeats by ID; **Days to read again** is that overlap, and rows are kept once per ID.
- **Business account transactions** (Brex's cash accounts) are read for each account in `cash_accounts`, from the same place for every account, with the account's ID in `cash_account_id`. `transfer_id` points to the transfer, when there is one.
- **Expenses** are asked for by `updated_at_start` with `expand[]=merchant` (the merchant's descriptor, category code and country) and `load_custom_fields=true`. Receipts are kept as their IDs (`receipt_ids`); their download links expire after 15 minutes, so they are not asked for. Custom fields, line items and the review are JSON.
- **Users**: Brex leaves archived and deleted users out of the list.
- **Cards**: the list without `user_id`, which reads every card the token may see. A vendor card (`limit_type` `CARD`) has its spend controls as columns (`spend_limit_amount`, `spend_duration` ...) and whole in `spend_controls`.
- **Card accounts**: Brex documents this list without paging; both a plain list and `items` are read.
- **No bank numbers are kept**: `cash_accounts` keeps only the last four digits of the account number (`account_number_last_four`); `vendors` keep each payment account's type and payment instrument ID, not its account, routing, SWIFT or IBAN numbers; `transfers` keep the counterparty's type, ID and payment instrument ID.
- **Budgets** are Brex's v2 budgets; **spend limits** its v2 spend limits, with the authorization settings (`authorization_type`, `base_limit_amount`, `limit_with_increases_amount`) and the current period's spend as columns, and both whole as JSON.
- **Transfers** cannot be filtered by time in the API, so they are read whole each sync. Brex lists ACH, wire, cheque and international wire transfers.
- Rate limits: Brex allows 1,000 requests a minute per app and account; answers 429 are retried with a growing wait.
- Left out for now: titles and legal entities, the company, budget programs and v1 spend limits (superseded by the v2 lists), business account statements, linked bank accounts, card numbers (never read), receipts' files, trips and bookings (the Travel API), accounting records, and webhooks.

## Tests

- `npm test`: the config has no problems, the Bearer sign-in (trimmed, a pasted `Bearer ` dropped), error texts, days to read again, the incremental streams and their time filters, paging per endpoint, row mapping (money, nested IDs, no bank numbers), **Test source** (signed in, refused token, no token), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 340 users (5 archived), 12 departments, 8 locations, 15 cost centers, 420 cards, 1 card account, 3 business accounts, 24 statements, 2,640 card transactions, 1,396 business account transactions over three accounts, 640 expenses, 30 budgets, 140 spend limits, 230 vendors and 310 transfers, with one 429) through the Inlet core into a DuckDB warehouse: check, refused token, discover, a first sync (6,158 rows over 15 streams), new and changed data, and an incremental sync (21 card transactions, 12 business account transactions and 9 expenses; the rest read whole). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Brex's own API reference (developer.brex.com), in the shape it documents; it was not captured from a real account.
- **Not tested against a real Brex account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
