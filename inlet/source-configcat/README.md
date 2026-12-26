# Inlet source: ConfigCat

Reads the products, environments, configs, feature flags and settings, tags and audit log of a [ConfigCat](https://configcat.com) organization into a warehouse, through ConfigCat's Public Management API (`https://api.configcat.com/v1`). It reads the flag definitions, not the values each environment serves.

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from ConfigCat's API documentation, in the shape it documents. This source has **not been run against a real ConfigCat account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-configcat-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → ConfigCat**, and fill in the form.

## Signing in

1. **Basic auth user name** and **password**: in ConfigCat, your avatar → **My account → Public API credentials → Add**. They are sent as HTTP basic auth and read what your account can see.
2. **Audit log from**: the day the audit log starts; empty reads the last 30 days.

**Test source** reads your own account (`GET /v1/me`). The password is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Basic auth user name | required | In ConfigCat, your avatar → My account → Public API credentials → Add: the user name shown. |
| Basic auth password | required | Kept in Studio's keystore. The password shown with those credentials, once. |
| Audit log from | none | The audit log is read from this day (YYYY-MM-DD). Empty: the last 30 days. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `products` | `product_id` |  |  |
| `environments` | `environment_id` |  | Environments of each product |
| `configs` | `config_id` |  | Configs (flag files) of each product |
| `settings` | `setting_id` |  | Feature flags and settings of each config, with their type and tags as JSON |
| `tags` | `tag_id` |  | Tags of each product |
| `audit_logs` | `audit_log_id` | `audit_log_date_time` | Changes made in each product, who made them and why |

The audit log is read from where the last sync stopped (one hour again, in case of late entries). The other streams are small and read whole on each sync.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
