# Inlet source: Etsy

An **Etsy** source for [Rosetta Inlet](../core): reads the shop, shop sections, listings, receipts (orders), transactions, payment account ledger entries, reviews, shipping profiles, return policies and production partners of an Etsy shop through the **Etsy Open API v3** (`https://api.etsy.com/v3/application`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with a few lines of code in [hooks.js](hooks.js) for the OAuth sign-in. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Etsy's Open API v3 reference and guides (developers.etsy.com), in the shape they document. This source has **not been run against a real Etsy shop yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-etsy-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Etsy**, and fill in the form.

## Signing in

Etsy's API wants two things on every request: the app's **keystring and shared secret**, joined by a colon, in the `x-api-key` header, and an **OAuth 2.0 access token** of the shop's owner (`Authorization: Bearer <user ID>.<token>`) for anything about a shop.

1. Create an app at [etsy.com/developers](https://www.etsy.com/developers) (**Your Apps → Create a New App**). Its page shows the **keystring** and the **shared secret**.
2. Connect the app to your shop once with Etsy's OAuth flow (authorization code with PKCE): open `https://www.etsy.com/oauth/connect?response_type=code&client_id=<keystring>&redirect_uri=<a redirect URI registered for the app>&scope=shops_r%20listings_r%20transactions_r&state=<any text>&code_challenge=<challenge>&code_challenge_method=S256`, sign in and allow it. Etsy sends you to the redirect URI with `?code=…`.
3. Trade the code for tokens: `POST https://api.etsy.com/v3/public/oauth/token` with `grant_type=authorization_code`, `client_id` (the keystring), `redirect_uri`, `code` and `code_verifier`. The answer has an `access_token` and a `refresh_token`.
4. Paste the keystring, the shared secret and the refresh token into the form. Access tokens last an hour; the sign-in hook gets a new one from the refresh token when it needs one (`grant_type=refresh_token`). A refresh token lasts 90 days from its last use, so a sync that runs at least every few weeks keeps it alive. If Etsy answers with a different refresh token, the hook keeps the newest in Studio's keystore and uses it next time, so the setting does not need to change. Pasting a new refresh token starts again from that one.

The scopes the streams need: `shops_r` (shop, sections, shipping profiles, return policies, production partners), `listings_r` (listings that are not active), `transactions_r` (receipts, transactions, ledger entries, reviews).

**Shop ID**: leave it empty at first and press **Test source**. It asks Etsy who you are (`GET /users/me`) and names your shop ID; type it in. The streams are listed once it is set. A token reads only its own user's shop, so Test source also says when the shop ID is not the token's.

Secrets (shared secret, refresh token) are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Keystring | required | The app's keystring (API key); also the OAuth client ID. |
| Shared secret | required | Sent with the keystring as `keystring:shared secret`. |
| Refresh token | required | From connecting the app to your shop. |
| Shop ID | none | Your shop's numeric ID; Test source names it. No streams are listed without it. |
| Start date | none | Read receipts, transactions and reviews changed (reviews: written) on or after this day, and ledger entries from this day (YYYY-MM-DD). Empty for all history; ledger entries then start two years back. Listings and the other streams are always read whole the first time. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `shop` | `GET /shops/{shop_id}` | `shop_id` | Full refresh |
| `shop_sections` | `GET /shops/{shop_id}/sections` | `shop_section_id` | Full refresh |
| `listings` | `GET /shops/{shop_id}/listings` (`state=active`, `inactive`, `sold_out`, `draft`, `expired`) | `listing_id` | Incremental on `updated_timestamp` |
| `receipts` | `GET /shops/{shop_id}/receipts` | `receipt_id` | Incremental on `updated_timestamp` |
| `transactions` | the `transactions` of each receipt in the same list | `transaction_id` | Incremental on `receipt_updated_timestamp` |
| `ledger_entries` | `GET /shops/{shop_id}/payment-account/ledger-entries` | `entry_id` | Incremental on `created_timestamp` |
| `reviews` | `GET /shops/{shop_id}/reviews` | `transaction_id` | Incremental on `created_timestamp` |
| `shipping_profiles` | `GET /shops/{shop_id}/shipping-profiles` | `shipping_profile_id` | Full refresh |
| `return_policies` | `GET /shops/{shop_id}/policies/return` | `return_policy_id` | Full refresh |
| `production_partners` | `GET /shops/{shop_id}/production-partners` | `production_partner_id` | Full refresh |

- Lists are paged with `limit=100` (Etsy's most) and `offset`, and answer `{ count, results }`; shop sections, shipping profiles, return policies and production partners come whole.
- **Listings** are read one state at a time, sorted by last change, newest first (`sort_on=updated&sort_order=desc`). The API has no "changed since" filter for listings, so an incremental sync reads from the newest change back and stops after the first page that reaches past the saved cursor; older listings are dropped. A listing that changes state (sold out, published, deactivated) is read again in its new state. Removed listings are not read.
- **Receipts** are asked for with `min_last_modified` (seconds) from the saved cursor or the start date, sorted by last change, newest first. Each receipt carries its transactions, which the `transactions` stream reads from the same list (so a transaction is read again whenever its receipt changes; `receipt_updated_timestamp` is its cursor). Shipments (carrier, tracking code) and refunds stay on the receipt as JSON; `transaction_ids` lists its transactions.
- **Ledger entries** of the shop's payment account are asked for 30 days at a time (`min_created`, `max_created` in seconds, both required), oldest first, from the saved cursor or the start date (two years back without one). Amounts and balances are integers in the smallest unit of the currency (cents), as Etsy keeps them.
- **Reviews** are asked for with `min_created` from the saved cursor or the start date. Etsy's reviews have no ID of their own; each belongs to one transaction, so they are keyed by `transaction_id`. A review edited later is not read again unless a full refresh is run.
- Money (`price`, `grandtotal`, `subtotal`, `total_shipping_cost`, `total_tax_cost` ...) is Etsy's `{ amount, divisor, currency_code }` turned into a number (`amount / divisor`), with the currency in `currency_code`. Times are Etsy's seconds since 1970, written as timestamps with a time zone.
- Rate limits (HTTP 429, per second and per rolling day per app) are waited out with Etsy's `retry-after`, and 5xx answers retried.
- The records the cursor stands on are read again on the next sync (the filters include it); the warehouse keeps one row per key.
- Left out for now: payments (Etsy lists them only by payment, receipt or ledger entry IDs, one request per receipt), listing inventory, images, videos, translations and properties (one request per listing), shop holiday preferences, processing profiles, buyers' and users' own profiles, and anything that writes.

## Tests

- `npm test`: the config has no problems, the `x-api-key` header (keystring and shared secret, trimmed), the shop ID and the ledger's start, settings problems, the sign-in hook (Etsy's refresh request with the keystring as client ID, a replaced refresh token kept in the keystore and used next time, a refused refresh token), error texts, streams listed only with a shop ID, the listings request, record filter and early stop, receipt paging by receipts (not by transactions), the ledger's windows and the reviews filter, row mapping (money, times, a transaction's receipt), **Test source** (signed in, a missing or wrong shop ID named, a refused key and refresh token), registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: Etsy's token endpoint, one shop, 12 sections, 905 listings in five states, 1,350 receipts (150 last changed before the start date) with 2,700 transactions, 520 reviews (80 before), 2,800 ledger entries (120 before), 6 shipping profiles, 3 return policies and 2 production partners, with offset paging and one 429) through the Inlet core into a DuckDB warehouse: check, refused refresh token, discover, a first sync (7,649 rows over 10 streams), new and changed listings, receipts, reviews and ledger entries, a new section, and an incremental sync (5 listings, 6 receipts, 14 transactions, 7 ledger entries and 5 reviews; the rest read whole). 14 unit tests and 6 end-to-end steps. The end-to-end run needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Etsy's own API reference and guides, in the shape they document; it is made-up sample data, not captured from a real shop.
- **Not tested against a real Etsy shop yet**, and not yet run in the desktop app. A run with a real shop may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
