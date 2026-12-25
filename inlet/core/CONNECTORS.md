# Writing an Inlet source as a config

Most web APIs are read the same way: sign in, send a request, find the list of records in the answer, ask for the next page, and next time ask only for what changed. The Inlet core has a **connector engine** that does all of that from a config file, so a source for such an API is one `connector.json` and no code. The Zendesk Support, Stripe, GitHub, Airtable, Freshdesk, Pipedrive, Mailchimp, Klaviyo, Asana, Trello, ClickUp, Typeform, Twilio, SendGrid, PayPal, Square, GitLab, Confluence, Chargebee, Recurly, Front, BigCommerce, Recharge, Calendly, SurveyMonkey, Greenhouse, Harvest, Sentry, PagerDuty, Bitbucket, ActiveCampaign, Brevo, Customer.io, Help Scout, Freshsales, Okta, Datadog, Salesloft, Apollo, Copper, Attio, Kustomer, Pendo, Todoist, Coda, Webflow, Contentful, Plausible, Lever, Paddle, Adyen, Zuora, Ramp and Brex sources are built this way. Notion and Intercom use a template hook to build a search body; QuickBooks Online and Xero an auth hook that keeps a refresh token that the provider replaces; Slack, monday.com and Linear a template hook that turns an error inside an HTTP 200 answer into an error; Zoom a read hook for recordings, which Zoom lists one user and one month at a time; Amplitude a read hook that unzips its event export, Mixpanel a records hook for newline-delimited JSON, TikTok Ads read hooks for errors inside HTTP 200 answers, Zoho CRM a sign-in hook, LinkedIn Ads template functions for its date syntax, WooCommerce a sign-in hook that puts the key in the address; Microsoft Advertising and Pinterest Ads sign-in hooks that keep a replaced refresh token, with read hooks for asynchronous zipped reports (Microsoft) and analytics in batches of IDs (Pinterest); Snapchat Ads read hooks for stats by day in each ad account's time zone; Google Search Console read hooks for property, search type and day; YouTube Analytics a records hook for header-and-rows answers and a read hook for its video list; Braintree a hook for errors inside HTTP 200 answers; Gorgias a template function that reads times without a zone as UTC; BambooHR a records hook that turns changed table data, keyed by employee ID, into rows; Iterable a records hook for its newline-delimited JSON export, with a key made from each event, which has no ID; Close a template function that gathers custom fields into one JSON column; Smartsheet template functions that key each row's cells by its sheet's column titles; Wrike a hook that stops when a window of comments reaches the API's limit; New Relic hooks for errors inside NerdGraph's HTTP 200 answers; Auth0 read hooks for its user search limit and log checkpoint; Dropbox read hooks for its POST list and continue calls; Box a read hook that walks the folder tree; Basecamp, Miro and Outreach sign-in hooks that keep a replaced refresh token; Gong read hooks that take its 404 for an empty list as no records; Marketo a sign-in hook and read hooks for errors inside HTTP 200 answers and its bulk lead export; Zoho Desk a sign-in hook for Zoho's OAuth; Drift read hooks for messages and contacts, which Drift gives one conversation at a time; Constant Contact a sign-in hook that keeps a replaced refresh token and a hook for its next-page links; Campaign Monitor a read hook for its clients; CircleCI read hooks for workflows per pipeline and jobs per workflow; Azure DevOps a read hook that finds work items with WIQL queries and reads them in batches; PostHog a template function that builds its HogQL event query, paged on timestamp; Workable records hooks that take lists in either of two shapes; Etsy, FreshBooks and Gusto sign-in hooks that keep a replaced refresh token (FreshBooks with template functions for its zone-less times); Magento template functions that read its times without a zone as UTC and write its updated_at filter; and PrestaShop a records hook for its wrapped lists, zone-less times and translated fields.

The format was designed for Inlet. It is JSON, so it needs no parser beyond Node's own, and it never runs JavaScript: values that depend on the settings or on an answer are small templates in `{{ }}`. When an API does something the format cannot say, a connector adds code in named [hooks](#hooks), and a connector that is mostly code can still use the kit directly (see [../README.md](../README.md#writing-a-source-connector)).

## Start a new connector

```sh
npm run new:inlet-source -- acme-crm "Acme CRM"
```

makes `inlet/source-acme-crm/` with:

| File | What it is |
|---|---|
| `package.json` | The extension manifest; it needs `rosetta-studio.inlet` 0.2.0 or later |
| `main.js` | Ten lines that register `connector.json` with the core; the same in every config connector |
| `connector.json` | The connector, with one example stream to change |
| `README.md`, `CHANGELOG.md` | To fill in |
| `tests/connector.test.js` | Checks the config and that the core lists the connector |
| `listing.json` | Its text in the repository's lists (the README and TESTING tables); not in the zip |

It touches nothing outside the folder: the Inlet entries of `registry.json` and the Inlet tables in `README.md`, `inlet/README.md` and `TESTING.md` are built from each folder's `package.json` and `listing.json` on `main` after merge (`npm run lists`), so leave them alone in a pull request. Then: fill in the form, sign-in and streams from the API's own reference, add a recorded API (`tests/recorded/`, see [`tests/support/recordedApiSource.js`](tests/support/recordedApiSource.js)) and run `node --test` in the folder. `npm run pack -- inlet/source-acme-crm` builds the zip.

## A whole connector

```json
{
  "inlet": 1,
  "type": "source-acme-crm",
  "displayName": "Acme CRM",
  "description": "Reads contacts and deals from Acme CRM.",
  "icon": { "badge": "AC", "color": "#0f766e" },
  "spec": {
    "type": "object",
    "required": ["api_key"],
    "properties": {
      "api_key": { "type": "string", "title": "API key", "secret": true, "order": 0 },
      "start_date": { "type": "string", "title": "Start date", "format": "date", "order": 1 }
    }
  },
  "requester": {
    "base": "https://api.acme-crm.example/v2",
    "auth": { "type": "bearer", "token": "{{ config.api_key }}" }
  },
  "check": { "request": { "path": "/me" }, "success": "Signed in as {{ response.email }}." },
  "defaults": {
    "records": "data",
    "primaryKey": "id",
    "paginate": { "type": "token", "token": "{{ response.next_cursor }}" },
    "request": { "query": { "limit": 100, "cursor": "{{ page.token }}", "updated_since": "{{ start | iso }}" } },
    "incremental": { "cursor": "updated_at", "start": "{{ config.start_date }}" }
  },
  "streams": [
    { "name": "contacts", "request": { "path": "/contacts" }, "columns": { "id": "integer", "email": "string", "updated_at": "timestamp", "tags": "json" } },
    { "name": "deals", "request": { "path": "/deals" }, "columns": { "id": "integer", "amount": "number", "stage": "string", "owner_id": { "type": "integer", "from": "owner.id" }, "updated_at": "timestamp" } }
  ]
}
```

That is a complete source: the Inlet screen draws its form, **Test source** calls `/me`, and both streams sync full refresh or incremental on `updated_at`.

## Templates

A string with `{{ }}` is a template. When the whole string is one `{{ }}`, it gives a typed value (a number, a list, true, null); otherwise the parts are joined as text. A value that comes out null is left out of a query, a header or a form.

What a template can see:

| Name | What it is |
|---|---|
| `config` | The user's settings, with secrets and defaults filled in |
| `vars` | The connector's [vars](#vars-and-assert) |
| `now` | The time the sync started (ISO text) |
| `stream.name` | The stream being read |
| `start` | Where this read starts: the saved cursor on an incremental sync, else the stream's `incremental.start` |
| `state` | The stream's saved state |
| `slice` | The current [slice](#slices): `slice.start`/`slice.end`, `slice.value` or `slice.parent` |
| `page` | Paging: `page.token`, `page.number`, `page.offset`, `page.lastRecord` |
| `response`, `headers`, `status` | The answer to the request (after a request) |
| `record`, `parent` | In columns and record filters: the record, and the object it was found in |
| `error` | In `check.errors` messages: the API's error text |

Expressions: paths (`response.data[0].id`, `config['odd-key']`, `list[-1]`), literals (`'text'`, `12`, `true`, `null`, `[1, 2]`), `+ - * / %` (`+` joins text), `== != < <= > >= in`, `and or not`, and `??` ("or else when missing"). `a or b` gives `a` unless it is empty, false or zero.

Filters, written `value | name(args)`, bind tighter than operators (`now | unix - 61` is `(now | unix) - 61`). A missing value stays missing through a filter.

| Filter | Gives |
|---|---|
| `unix`, `unix_ms` | Seconds (or milliseconds) since 1970 from a time, a date or a number |
| `iso`, `date` | ISO time text, or the `YYYY-MM-DD` day |
| `plus('3d')`, `minus('12h')`, `plus_days(n)`, `minus_days(n)` | A time moved (durations: `w d h m s`, like `1d12h`) |
| `seconds` | A duration as seconds |
| `default(x)` | `x` when the value is missing or empty |
| `lower`, `upper`, `trim`, `host`, `before(s)`, `after(s)`, `replace(a, b)` | Text |
| `match(pattern, group)`, `matches(pattern)` | A regular expression's match (or one group), or whether it matches |
| `split(sep)`, `join(sep)`, `first`, `last`, `length`, `keys`, `values`, `map(key)`, `compact` | Lists |
| `base64`, `urlencode`, `json`, `string`, `number`, `int`, `round(n)`, `type` | Conversions |

Functions: `if(condition, a, b)`, `min(...)`, `max(...)`, `coalesce(...)`, `concat(...)`, `seconds_between(a, b)`, and any [hook](#hooks).

## The parts of a connector

### Top level

| Key | |
|---|---|
| `inlet` | `1`, the version of this format |
| `type` | `source-<name>`: unique, lowercase |
| `displayName`, `description`, `documentationUrl`, `releaseStage` | As the Inlet screen shows them |
| `icon` | `{ "badge": "AB", "color": "#hex" }` (a tile with letters), a file beside the config (`icon.svg`, `icon.png`) or a `data:` URL |
| `spec` | The JSON Schema of the form; `secret: true` fields go to Studio's keystore (see `lib/spec.js` for the keywords) |
| `vars`, `assert` | Values worked out from the settings, and checks on them |
| `requester` | Where requests go and how they sign in |
| `check` | What **Test source** does |
| `defaults`, `templates` | Stream settings shared by every stream, or by the streams that `use` a template |
| `streams` | The streams |
| `dynamicStreams` | A hook that finds more streams at run time |

### Vars and assert

```json
"vars": { "subdomain": "{{ config.subdomain | trim | lower | host | match('^([a-z0-9-]+)(\\.example\\.com)?$', 1) }}" },
"assert": [{ "when": "{{ not vars.subdomain }}", "message": "The subdomain is the first part of your address." }]
```

Vars are worked out in order (a var can use the ones before it). Each `assert` whose `when` is true stops **Test source** and every sync with its message, as a settings problem.

### Requester and sign-in

```json
"requester": {
  "base": "https://{{ vars.subdomain }}.example.com",
  "headers": { "api-version": "{{ config.api_version or null }}" },
  "auth": { "type": "bearer", "token": "{{ config.token }}" },
  "error": "{{ response.error.message }}",
  "retry": { "when": "{{ status == 400 and response.error.code == 17 }}", "max": 5 },
  "timeoutSeconds": 60
}
```

`error` says where an API puts its error text (a template, or a list tried in order); without it the usual places are tried. Answers 429 and 5xx are retried with the server's Retry-After; `retry.when` adds answers an API uses for rate limits.

Header names are sent as written, and the core sends a lowercase `accept: application/json` of its own, so write a header in lowercase (`"accept"`) to replace one of the core's.

| `auth.type` | Keys | Sends |
|---|---|---|
| `bearer` | `token` | `Authorization: Bearer …` |
| `basic` | `username`, `password` | `Authorization: Basic …` |
| `header` | `name`, `value` | A header such as `X-API-Key` |
| `query` | `name`, `value` | A query parameter, also on next-page links |
| `oauth_refresh` | `tokenUrl`, `clientId`, `clientSecret`, `refreshToken`, `extra` | An access token from a refresh token, renewed when it runs out or after a 401 |
| `client_credentials` | `tokenUrl`, `clientId`, `clientSecret`, `scope`, `extra`, `sendAs` (`body` or `basic`) | An access token for an app |
| `google_service_account` | `key`, `scopes`, `subject` | A Google token from a service account key |
| `switch` | `on`, `cases` | One of several, picked by a setting (an API token or OAuth) |
| `hook` | `name` | Headers or query parameters from a hook |
| `none` | | Nothing |

### Check

```json
"check": {
  "request": { "path": "/users/me" },
  "errors": [{ "status": 401, "message": "The token was refused: {{ error ?? 'check it' }}." }],
  "fail": [{ "when": "{{ response.user.role != 'admin' }}", "message": "{{ response.user.name }} is not an admin." }],
  "success": "Signed in as {{ response.user.name }}."
}
```

Without `request`, the first stream's first page is asked for.

### Streams

| Key | |
|---|---|
| `name` | The table name: lowercase letters, digits and `_` |
| `use` | A template from `templates` to start from |
| `request` | `method`, `path` (after `base`) or `url`, `query`, `headers`, `json`, `form`, `body` |
| `records` | Where the records are: a path (`data`, `results.items`, `""` for the whole answer), or `{ "path", "each", "where" }` |
| `columns` | `name: type`, or `name: { "type", "from", "value", "description" }` |
| `primaryKey` | A column, or a list of columns |
| `incremental` | How to read only what changed |
| `paginate` | How to get the next page |
| `slices` | How to split the read (time windows, a list, a parent stream) |
| `dedupe` | Keep the first record of each key in one read (for pages that overlap) |
| `enabled` | A template; the stream is left out when it is false |
| `read` | A hook that reads the stream itself |

A stream is `defaults`, then its template, then its own keys, merged key by key.

**Records.** `each` takes the records from a list inside each item, with the item as `parent`; `where` keeps the records for which it is true:

```json
"records": { "path": "ticket_events", "each": "child_events", "where": "{{ record.event_type == 'Comment' }}" }
```

**Columns.** Types: `string`, `integer`, `number`, `boolean`, `timestamp`, `date`, `json`. A column is read from the field of the same name, from a path (`"from": "owner.id"`), or from a template (`"value": "{{ parent.ticket_id }}"`). A `timestamp` takes ISO text or a number (seconds, or milliseconds when it is larger than 10¹¹) and is written as ISO time with a time zone; `json` keeps objects and lists whole. Key columns are never null. Fields not listed are left out.

**Incremental.**

```json
"incremental": { "cursor": "updated_at", "start": "{{ config.start_date }}", "lookback": "{{ config.lookback_days }}d", "floor": "{{ config.start_date }}", "filter": true }
```

`cursor` is the column whose largest value is saved after each slice. `start` is where a read starts when nothing is saved (also on a full refresh); `lookback` reads that much again before the saved cursor; `floor` is never gone below. With `filter`, records older than where the read started are dropped (for an API whose filter is coarser than the cursor). `sorted: true` says records come oldest first, so state can be saved every `checkpointEvery` records within a slice.

**Paging.**

| `paginate.type` | Keys | Next page |
|---|---|---|
| `next_url` | `url` | A link in the answer (`{{ response.links.next }}`), absolute or relative to `base` |
| `token` | `token` | A token in the answer, sent through `{{ page.token }}` (in a query or a JSON body); `{{ page.lastRecord.id }}` for APIs that page after the last id |
| `offset` | `size` | `{{ page.offset }}` grows by the records read; stops on a short page |
| `page_number` | `size`, `startAt` | `{{ page.number }}` counts up from `startAt` (1); stops on a short or empty page |
| `link_header` | | The `rel="next"` link of the `Link` header |
| `none` | | One page |

All of them take `stop` (a condition on the answer, such as `{{ not response.has_more }}`), `stopOnEmpty` (default true) and `maxPages`. A link or token that does not change stops the stream with an error instead of reading the same page forever.

### Slices

```json
"slices": { "type": "time_windows", "from": "{{ start }}", "to": "{{ now }}", "step": "{{ config.window_days }}d" }
"slices": { "type": "list", "values": "{{ config.account_ids | split(',') }}" }
"slices": { "type": "parent", "stream": "projects", "where": "{{ record.archived == false }}" }
```

Each slice is read on its own and the cursor is saved when it ends, so a long first sync can stop and go on. Time windows run from `from` to `to` in steps (one window from the beginning when `from` is missing); a list gives `slice.value`; a parent stream gives each of its records as `slice.parent`. That record, in `slice.parent` and in a parent slice's `where`, is the parent's row after its `columns`: column names, and times already as ISO text (use `| unix` to compare one with seconds).

## Hooks

When a config cannot say something, the connector puts code beside it in `hooks.js` and passes it when registering (`inlet.registerConfigSource(require('./connector.json'), { hooks: require('./hooks'), baseDir: __dirname })`). The config names hooks; a hook is plain JavaScript in the connector's own extension.

| Where | Called as | Returns |
|---|---|---|
| A template, `{{ myHook(record.x) }}` | `myHook(...args)` | A value |
| `"auth": { "type": "hook", "name": "sign" }` | `sign(scope, { http })` | `{ headers, query }` |
| `"records": { "hook": "parse" }` | `parse(body, scope)` | A list of records |
| `"read": "readAudit"` on a stream | `readAudit({ config, vars, start, state, slice, send, signal, logger, http })` | An async generator of records; `send(request)` sends a request the config's way |
| `"dynamicStreams": "findStreams"` | `findStreams(config, { send, scope, http })` | More stream definitions (custom objects, for example) |

## Checks

The core checks a config when it is registered and names each problem: an unknown key (a typo), a missing part, a column type, a cursor or key that is not a column, a template that does not parse, a hook that does not exist. `inlet.kit.config.validate(definition)` gives the same list, and the scaffold's test runs it.
