# Inlet source: Kajabi

A **Kajabi** source for [Rosetta Inlet](../core): reads the sites, products, offers, customers, purchases and contacts of a Kajabi account through the **Kajabi Public API v1** (`https://api.kajabi.com/v1`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Kajabi's API documentation, in the shape it documents. This source has **not been run against a real Kajabi account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-kajabi-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Kajabi**, and fill in the form.

## Signing in

1. **Client ID** and **Client secret**: in Kajabi, **Settings → Public API → Create API key**. The Public API needs a Kajabi plan that includes it. Inlet trades them for an access token at `POST /v1/oauth/token` (client credentials) and renews it when it runs out.
2. **Site ID** (optional): read only that site.

**Test source** signs in and reads your sites. The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Client ID | required | In Kajabi, Settings → Public API → Create API key; copy the Client ID. |
| Client secret | required | Kept in Studio's keystore. The Client secret shown with it. |
| Site ID | none | Read only this site. Empty for every site the key can see. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `sites` | `id` |  | Every site the key sees |
| `products` | `id` |  |  |
| `offers` | `id` |  | Price in cents; products as a JSON list of IDs |
| `customers` | `id` |  | Revenue in cents |
| `purchases` | `id` |  | Amount in cents; customer and offer as columns |
| `contacts` | `id` |  | Tags as a JSON list of IDs |

The API answers in JSON:API form; each record's attributes become columns, and its links to other records become ID columns. The API has no filter for what changed, so every stream is read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
