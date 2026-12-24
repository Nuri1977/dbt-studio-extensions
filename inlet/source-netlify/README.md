# Inlet source: Netlify

A **Netlify** source for [Rosetta Inlet](../core): reads the signed-in user, teams, team members, sites, deploys, builds, forms, form submissions, notification hooks, environment variable names (never their values), DNS zones and DNS records of a Netlify account through the **Netlify API (`https://api.netlify.com/api/v1`)**.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Netlify's API reference, in the shape it documents. This source has **not been run against a real Netlify account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-netlify-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Netlify**, and fill in the form.

## Signing in

1. In Netlify, **User settings → Applications → Personal access tokens → New access token**. For a team that signs in with SAML SSO, tick **Allow access to my SAML-based Netlify team**.
2. Paste it in **Personal access token**. It is sent as `Authorization: Bearer <token>`; a token pasted with the word Bearer in front is accepted.
3. Optionally list **site IDs** (comma separated) to read only those sites.

**Test source** reads the signed-in user (`GET /user`). Secrets are kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Personal access token | required | A Netlify personal access token (User settings → Applications → Personal access tokens → New access token). It reads what you can read in every team you belong to; for a team that signs in with SAML SSO, tick "Allow access to my SAML-based Netlify team" when you make it. Sent as a Bearer token. |
| Sites | none | Only read these sites: their IDs (Project ID in the Netlify UI) or names, separated by commas. Empty for every site the token can see. |
| Start date | none | Read deploys, builds and form submissions created on or after this day (YYYY-MM-DD). Empty for all of them. The other streams are always read whole. |
| Hours to read again | `24` | Each incremental sync also reads deploys and builds created this many hours before the saved cursor, so that a deploy that was still building last time is read again with its final state. |

## Streams

| Stream | Endpoint | Key | Sync |
|---|---|---|---|
| `user` | `GET /user` | `id` | Full refresh |
| `accounts` | `GET /accounts` | `id` | Full refresh |
| `members` | `GET /…/members` | `account_id`, `id` | Full refresh |
| `sites` | `GET /sites` | `id` | Full refresh |
| `deploys` | `GET /sites/{id}/deploys` | `id` | Incremental on `created_at` |
| `builds` | `GET /sites/{id}/builds` | `id` | Incremental on `created_at` |
| `forms` | `GET /sites/{id}/forms` | `id` | Full refresh |
| `submissions` | `GET /sites/{id}/submissions` | `id` | Incremental on `created_at` |
| `hooks` | `GET /hooks` | `id` | Full refresh |
| `env_vars` | `GET /accounts/{account_id}/env` | `site_id`, `key` | Full refresh |
| `dns_zones` | `GET /dns_zones` | `id` | Full refresh |
| `dns_records` | `GET /dns_zones/{id}/dns_records` | `id` | Full refresh |

- Lists are paged with `page` and `per_page` and the `rel="next"` link of the `Link` header.
- Deploys, builds, forms, submissions and environment variable names are read for each site; members for each team; DNS records for each DNS zone.
- Deploys, builds and submissions come newest first; an incremental sync reads each site's list until it reaches what was saved, less **Hours to read again** (deploys change state after they are made).
- Environment variables: only the key, scopes, the contexts that have a value and whether it is secret. Values are never read into the warehouse.
- Left out for now: deploy files, functions, split tests, analytics and large media.

## Tests

- `npm test`: the config has no problems, sign-in, settings, error texts, paging, row mapping, **Test source** (signed in, refused credentials) and registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (18,789 rows over 12 streams), new and changed data, and an incremental sync (1,571 rows). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Netlify's own API reference, in the shape it documents; it was not captured from a real account.
- **Not tested against a real Netlify account yet**, and not yet run in the desktop app. See [TESTING.md](../../TESTING.md) to test it.
