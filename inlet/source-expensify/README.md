# Inlet source: Expensify

An **Expensify** source for [Rosetta Inlet](../core): reads the policies (workspaces), expense reports and expenses of an Expensify account through the **Expensify Integration Server** (`https://integrations.expensify.com/Integration-Server/ExpensifyIntegrations`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with the few things a config cannot say in [hooks.js](hooks.js). It talks to the API with Node's own `fetch`, so it bundles no client library. It only reads.

> **Tested on sample data only.** The tests run against recorded responses written by hand from Expensify's API documentation, in the shape it documents. This source has **not been run against a real Expensify account yet**, and not yet in the desktop app.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-expensify-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Expensify**, and fill in the form.

## Signing in

1. Signed in to Expensify as a workspace admin, open [expensify.com/tools/integrations](https://www.expensify.com/tools/integrations/) and create credentials.
2. Copy the **partnerUserID** (it starts with `aa_`) and the **partnerUserSecret**; Expensify shows the secret once.

They are sent inside each job, not as a header, and read what that admin can see. **Test source** asks for the policy list. The secret is kept in Studio's keystore.

## Settings

| Field | Default | Notes |
|---|---|---|
| Partner user ID | required | From expensify.com/tools/integrations (signed in as a workspace admin): the partnerUserID, starting with aa_. |
| Partner user secret | required | Kept in Studio's keystore. The partnerUserSecret shown with it; Expensify shows it once. |
| Start date | none | Read reports created on or after this day (YYYY-MM-DD), and their expenses. Empty for all of them. |

## Streams

| Stream | Key | Cursor | Notes |
|---|---|---|---|
| `policies` | `id` |  | Workspaces |
| `reports` | `report_id` | `created` | Expense reports created on or after the start date, totals in the report's currency |
| `expenses` | `transaction_id` | `report_created` | The expenses of those reports |

The Integration Server has no list of reports: each sync exports them to a file through a FreeMarker template (one JSON object a line) and downloads it. Expensify filters reports by when they were created, so each incremental sync reads again the reports from 30 days before the newest one already read, to pick up approvals and reimbursements. Amounts are in currency units (Expensify sends cents).

## Tests

`node --test tests/*.test.js` in this folder. `tests/recorded.test.js` syncs into DuckDB and needs `INLET_DUCKDB_NODE_API` (see [../core/tests/support/studio.js](../core/tests/support/studio.js)).
