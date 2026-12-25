# Inlet source: AWeber

An **AWeber** source for [Rosetta Inlet](../core): reads the accounts, lists, subscribers and sent broadcasts of an AWeber login through the **AWeber API 1.0** (`https://api.aweber.com/1.0`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from AWeber's API documentation, in the shape it documents. This source has **not been run against a real AWeber account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-aweber-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → AWeber**, and fill in the form.

## Signing in

1. **Client ID** and **Client secret**: from your app on the AWeber developer site (labs.aweber.com → **My Apps**).
2. **Refresh token**: from authorizing the app (OAuth 2) with the `account.read`, `list.read`, `subscriber.read` and `email.read` scopes. Inlet trades it for an access token at `auth.aweber.com/oauth2/token` and renews it when it runs out.

**Test source** signs in and reads your accounts. The secret and the refresh token are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Client ID | required | Your app's Client ID from the AWeber developer site (labs.aweber.com → My Apps). |
| Client secret | required | Kept in Studio's keystore. Your app's Client secret. |
| Refresh token | required | Kept in Studio's keystore. From authorizing your app (OAuth 2) with the account.read, list.read, subscriber.read and email.read scopes. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `accounts` | `id` |  |  |
| `lists` | `id` |  | Subscriber counts; the account as a column |
| `subscribers` | `list_id`, `id` |  | Every subscriber of each list, whatever the status; key is the list and the subscriber |
| `broadcasts` | `list_id`, `broadcast_id` |  | Sent broadcasts of each list, with their numbers |

The API has no filter for what changed, so every stream is read whole on each sync; the warehouse keeps one row a record. If AWeber gives a new refresh token on sign-in, it is not saved, so a refresh token that runs out has to be pasted again.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
