# Inlet source: Podium

A **Podium** source for [Rosetta Inlet](../core): reads the locations, contacts, conversations, reviews and invoices of a Podium organization through the **Podium API v4** (`https://api.podium.com/v4`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Podium's API documentation, in the shape it documents. This source has **not been run against a real Podium account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-podium-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Podium**, and fill in the form.

## Signing in

1. **Client ID** and **Client secret**: from your app in the Podium Developer Portal (developer.podium.com).
2. **Refresh token**: from authorizing the app for your organization, with the read scopes for what you sync (`read_locations`, `read_contacts`, `read_messages`, `read_reviews`, `read_payments`). Inlet trades it for an access token at `accounts.podium.com/oauth/token` and renews it when it runs out.

**Test source** signs in and reads your first location. The secret and the refresh token are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Client ID | required | Your app's Client ID from the Podium Developer Portal (developer.podium.com → your app → OAuth). |
| Client secret | required | Kept in Studio's keystore. Your app's Client secret. |
| Refresh token | required | Kept in Studio's keystore. From authorizing your app for the organization, with the read scopes for what you sync: read_locations, read_contacts, read_messages, read_reviews and read_payments. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `locations` | `uid` |  | Address as JSON |
| `contacts` | `uid` |  | Emails, phone numbers, locations and tags as JSON |
| `conversations` | `uid` |  | Channel, contact and location as columns |
| `reviews` | `uid` |  | The reply, if any, as JSON |
| `invoices` | `uid` |  | Amount in cents; line items as JSON |

The API has no filter for what changed, so every stream is read whole on each sync; the warehouse keeps one row a record. If Podium gives a new refresh token on sign-in, it is not saved, so a refresh token that runs out has to be pasted again.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
