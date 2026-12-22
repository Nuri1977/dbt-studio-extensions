# Inlet source: Zoho CRM

A **Zoho CRM** source for [Rosetta Inlet](../core): reads leads, contacts, accounts, deals, tasks, calls, meetings, products and users of a Zoho CRM organisation through Zoho's CRM REST API, version 8 (`https://www.zohoapis.<data center>/crm/v8`).

The connector is a config file, [connector.json](connector.json), that the Inlet core's connector engine runs (see [CONNECTORS.md](../core/CONNECTORS.md)), with one small hook ([hooks.js](hooks.js)) for Zoho's sign-in. It talks to the API with Node's own `fetch`, so it bundles no client library.

## Install

1. Install and switch on **Rosetta Inlet** (`rosetta-studio.inlet`) 0.2.0 or later first.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.inlet-source-zoho-crm-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. In the Inlet screen, **New connection → Zoho CRM**, and fill in the form.

## Signing in

A Zoho **Self Client**: a client ID, a client secret and a refresh token. The refresh token reads what the Zoho user who made it can see in CRM, so make it as a user who can see the modules you want (an administrator sees everything).

1. Open the Zoho API Console of your data center (api-console.zoho.com in the US, api-console.zoho.eu in Europe, api-console.zoho.in in India, and so on) and sign in as that user.
2. **Add Client → Self Client → Create**. The **Client Secret** tab shows the client ID and the client secret.
3. On the **Generate Code** tab, enter the scopes `ZohoCRM.modules.READ,ZohoCRM.users.READ` (read only; nothing else is needed), pick a time (10 minutes), add a description and press **Create**. Choose the CRM organisation if Zoho asks, and copy the grant code.
4. Within those minutes, exchange the grant code for a refresh token at your data center's accounts server (here the US one):

   ```sh
   curl -X POST https://accounts.zoho.com/oauth/v2/token \
     -d grant_type=authorization_code -d client_id=<client ID> -d client_secret=<client secret> -d code=<grant code>
   ```

   The answer has a `refresh_token`. Zoho's refresh tokens do not run out and are not replaced when used; revoke one in your Zoho account's **Sessions → Connected Apps** when you no longer need it.
5. In the Inlet form, pick the **Data center** and paste the client ID, client secret and refresh token. The secret and the refresh token are kept in Studio's keystore.

Each sync exchanges the refresh token for an access token (valid for an hour, kept for that hour) at `accounts.zoho.<data center>` (`accounts.zohocloud.ca` in Canada) and sends it as `Authorization: Zoho-oauthtoken …`. Zoho answers a refused client or refresh token with `invalid_client` or `invalid_code`; **Test source** says which.

## Settings

| Field | Default | Notes |
|---|---|---|
| Data center | `us` | Where your Zoho account is hosted: the end of the address you sign in at (`crm.zoho.com` is us, `crm.zoho.eu` is eu, `crm.zoho.in` is in, `crm.zoho.com.au` is au, `crm.zoho.jp` is jp, `crm.zohocloud.ca` is ca, `crm.zoho.sa` is sa, `crm.zoho.uk` is uk, `crm.zoho.com.cn` is cn). |
| Client ID | required | The client ID of the Self Client. |
| Client secret | required | The Self Client's client secret. Kept in Studio's keystore. |
| Refresh token | required | Made from a grant code with the scopes `ZohoCRM.modules.READ` and `ZohoCRM.users.READ`. Kept in Studio's keystore. |
| Start date | none | Records changed on or after this day (YYYY-MM-DD). Empty for all of them. |

## Streams

| Stream | Endpoint | Key | Incremental cursor |
|---|---|---|---|
| `leads` | `GET /crm/v8/Leads` (with `converted=both`) | `id` | `modified_time` |
| `contacts` | `GET /crm/v8/Contacts` | `id` | `modified_time` |
| `accounts` | `GET /crm/v8/Accounts` | `id` | `modified_time` |
| `deals` | `GET /crm/v8/Deals` | `id` | `modified_time` |
| `tasks` | `GET /crm/v8/Tasks` | `id` | `modified_time` |
| `calls` | `GET /crm/v8/Calls` | `id` | `modified_time` |
| `meetings` | `GET /crm/v8/Events` | `id` | `modified_time` |
| `products` | `GET /crm/v8/Products` | `id` | `modified_time` |
| `users` | `GET /crm/v8/users?type=AllUsers` | `id` | full refresh |

- The modules are read 200 records at a time, newest change first (`sort_by=Modified_Time&sort_order=desc`), with `page_token` (Zoho allows only the first 2,000 records with page numbers). An incremental sync stops at the first page that reaches back past where the last one ended and keeps the records changed from that second on, so the newest record of the last sync is read again (the warehouse keeps one row per `id`). This was chosen over the `If-Modified-Since` header, which Zoho answers with `304 Not Modified` when nothing changed.
- Zoho requires the list of fields in each request (at most 50). Each module asks for its standard fields: names, contact details, status and stage fields, amounts and dates, the owner, lookups (account, contact, related record) as an ID and a name, tags, and `Created_Time` and `Modified_Time`. Custom fields are not read yet.
- Leads include converted leads (`converted` says which). Meetings are Zoho's `Events` module.
- Users (including deactivated and deleted ones, `status` says which) are read in full every sync; there are few of them.
- Left out for now: custom modules, custom fields, notes (only administrators may read them), deleted records, and the Quotes, Sales Orders, Invoices, Vendors, Campaigns and Cases modules.
- Zoho counts API credits per day by edition and licences, and limits how many requests run at once. Answers 429 (`TOO_MANY_REQUESTS`) and 5xx are waited out and retried.

## Tests

- `npm test`: the config has no problems, every module asks for at most 50 fields and for each one it maps, row mapping, the data center's addresses, the sign-in hook, registration, and `tests/recorded.test.js`: a full run against **recorded responses** (`tests/recorded/`: 2,450 leads (50 of them changed before the start date, 13 pages, past 2,000 with `page_token`), 640 contacts, 210 accounts, 380 deals, 300 tasks, 150 calls, 90 meetings, 40 products and 12 users, a refused refresh token, and one 429) through the Inlet core into a DuckDB warehouse: check, refused credentials, discover, a first sync (4,222 rows over 9 streams), new and changed records, and an incremental sync (35 rows: 5 new and 3 changed leads, 2 new contacts, 4 changed deals, 1 new task, the newest record of each module again, and the 12 users). Needs `INLET_DUCKDB_NODE_API` (see [`core/tests/support/studio.js`](../core/tests/support/studio.js)).
- The recorded data was written from Zoho's own API reference, in the shape it documents; it was not captured from a real organisation.
- **Not tested against a real Zoho CRM account yet**, and not yet run in the desktop app. A run with a real account may show fields or behaviour the recorded data does not. See [TESTING.md](../../TESTING.md) to test it.
