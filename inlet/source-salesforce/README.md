# Inlet source: Salesforce

A **Salesforce** source for [Rosetta Inlet](../core): reads standard and custom objects of a Salesforce org (Account, Contact, Lead, Opportunity, Case, your `__c` objects) into any Inlet destination, with the columns and types of the org's own describe.

It talks to the Salesforce REST API with Node's own `fetch`, so it bundles no Salesforce library. The secrets are kept in Studio's keystore.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-salesforce-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Salesforce**.

## Signing in

You need a connected app or an external client app in the org (Setup → App Manager), with OAuth on and the `api` and `refresh_token` scopes. Then pick one way:

- **Refresh token**: the app's consumer key and secret, and a refresh token for a user who can read the objects. Login URL `https://login.salesforce.com` (or `https://test.salesforce.com` for a sandbox, or your My Domain URL).
- **Client credentials**: the app's consumer key and secret, with the client credentials flow switched on in the app and a run-as user set, and your **My Domain URL** (`https://yourcompany.my.salesforce.com`). No refresh token needed.

The data is read as that user, so it sees what the user's profile and sharing allow.

## Settings

| Field | Default | Notes |
|---|---|---|
| Sign in with | Refresh token | As above. |
| Objects | the usual ones | API names. Empty reads Account, Contact, Lead, Opportunity, OpportunityLineItem, OpportunityContactRole, Case, Campaign, CampaignMember, Task, Event, User, Product2, Pricebook2, PricebookEntry, Order, OrderItem, Contract and Quote (those the org has). `*` reads every object the user can query. |
| Start date | all | Only records changed on or after this day. |
| Include deleted records | on | Reads through `queryAll`, so records in the recycle bin come with `IsDeleted` true. |
| API version | the newest | The newest version the org lists at `/services/data/`, unless set (for example `62.0`). |

## Streams

- One stream per object, named by its API name, with `Id` as the key.
- Columns come from the object's describe: text, picklists and references as text, numbers (whole numbers when the field has no decimals), dates, date-times as timestamps. Compound fields (`BillingAddress`, geolocations) are left out because their parts (`BillingCity` ...) are fields of their own; base64 fields are left out because SOQL returns them one record at a time only.
- The cursor is `SystemModstamp` (else `LastModifiedDate`, else `CreatedDate`); an object with none is full refresh only. Records are read `ORDER BY <cursor>, Id`, so a checkpoint is saved every 2,000 records. Incremental reads from the saved time, rounded down to the second, and the destination keeps the latest row per `Id`.
- The check says which of the objects asked for the org does not have or the user cannot read.

## Limits

- Records come through the REST query API in batches of 2,000. A very large object (millions of rows) is slower than with the Bulk API, which this version does not use.
- An object with hundreds of custom fields can make the SOQL longer than the API takes in a URL; this version does not split such a query.
- Formula fields are read as they are at sync time; a formula change does not change `SystemModstamp`, so a full refresh picks it up.

## Tests

- `npm test`: type mapping, object picking, the spec, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/salesforceApi.js`: the token endpoint, versions list, global describe, describes of six standard objects and one custom object in the documented shape, and `/queryAll` answering the SOQL this connector sends, in batches of 2,000) through the Inlet core into a DuckDB warehouse: sign-in, a refused refresh token, discover, a first sync (3,677 records), then a record renamed, one deleted, two added and the session expired, and an incremental sync (11 records). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- **Not tested against a real Salesforce org yet.** The recorded data follows Salesforce's documentation; a run with a real org may show fields or behaviour it does not.
