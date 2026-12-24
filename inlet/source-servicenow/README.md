# Inlet source: ServiceNow

A **ServiceNow** source for [Rosetta Inlet](../core): reads the incidents, problems, change requests, requested items, users and groups of a ServiceNow instance through the **Table API** (`https://<instance>.service-now.com/api/now/table/<table>`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)); it has no code of its own. It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from ServiceNow's Table API documentation, in the shape it documents. This source has **not been run against a real ServiceNow instance yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-servicenow-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → ServiceNow**, and fill in the form.

## Signing in

1. **Instance**: your address, such as `acme.service-now.com` (or just `acme`).
2. **User name** and **password** of a ServiceNow user that can read the tables, sent with HTTP Basic. An integration user with read-only roles (such as `snc_read_only` plus read access to the ITSM tables) is best; Basic authentication must be allowed for the REST API on the instance.

**Test source** looks the user up in `sys_user`. The password is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Instance | required | `acme.service-now.com` or `acme`. |
| User name | required | |
| Password | required | Kept in Studio's keystore. |
| Start date | none | Read records updated on or after this day. Empty for everything. |

## Streams

All streams are incremental on `sys_updated_on`, 1,000 records to a page, with raw values (references as `sys_id`s, choices as their values).

| Stream | Table | Key |
|---|---|---|
| `incidents` | `incident` | `sys_id` |
| `problems` | `problem` | `sys_id` |
| `change_requests` | `change_request` | `sys_id` |
| `requested_items` | `sc_req_item` | `sys_id` |
| `users` | `sys_user` | `sys_id` |
| `groups` | `sys_user_group` | `sys_id` |

The instance may read the time in an encoded query in the API user's own time zone, so each incremental sync reads one day before the newest update already read again; the warehouse keeps one row per `sys_id`.

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
