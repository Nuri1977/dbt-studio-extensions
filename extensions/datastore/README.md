# Google Cloud Datastore for Rosetta Studio

Adds **Google Cloud Datastore** as a database connection: Firestore in Datastore mode in a Google Cloud project, or the Datastore emulator of the Google Cloud CLI (`gcloud beta emulators datastore start`, or the `google/cloud-sdk:emulators` Docker image).

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Google Cloud Datastore** | `datastore` | The Datastore API (`google.datastore.v1`) over gRPC, with the generated client of `@google-cloud/datastore` bundled in `vendor/datastore.js`: **GQL** | None | None |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs GQL in the SQL Editor and Notebooks (with **Stop**), and shows namespaces, kinds and their properties in the Data tree.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.datastore-<version>.zip` from this repository's `dist/` folder, and switch it on. The Datastore client is bundled (plain JavaScript, no native parts), so nothing else is installed.
2. **Connections → Add**, pick Google Cloud Datastore, fill in the form and press **Test Connection** (it reads one kind name from `__kind__`).

## The form

| Field | Default | Notes |
|---|---|---|
| Project ID | empty | Required. The Google Cloud project, such as `my-project-123`. With the emulator: the project it was started with (`--project`). |
| Database ID | empty | Optional. Empty (or `(default)`) for the project's default database; the id of a named Firestore database in Datastore mode otherwise. |
| Sign in with | Application Default Credentials | **Application Default Credentials**: `gcloud auth application-default login` on this computer, the file named by `GOOGLE_APPLICATION_CREDENTIALS`, or the attached service account on Google Cloud. **Service-account key file**: the path to a service account's JSON key. **Datastore emulator**: no sign-in. |
| Service-account key file | empty | Only with that sign-in. The path is saved; the file stays where it is and is read when Studio connects. Only a key of `"type": "service_account"` is accepted; for other credential files, use Application Default Credentials. Error messages never show the file's contents. |
| Emulator host | `localhost:8081` | Only with the emulator: `host:port`, `[::1]:8081` or `http://localhost:8081` (the scheme is taken off). Plain gRPC, no TLS. |
| Namespace | empty | Optional. Queries read this namespace, and the Data tree shows only it. Empty: queries read the default namespace and the Data tree shows every namespace. **List namespaces** fills the picker. |

Nothing goes to Studio's keystore: the extension keeps no password or token. The account needs a Datastore role on the project (**Cloud Datastore Viewer** to browse and query).

## dbt and Rosetta

There is no maintained dbt adapter for Datastore (none on PyPI), so the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`). There is no free JDBC driver for Datastore that the Rosetta CLI could use, so the extension gives no JDBC URL.

## How queries run

- The query language is Datastore's own **GQL**, sent as a `runQuery` with a `gqlQuery` and literals allowed. GQL only reads: there are no writes, joins, subqueries or `GROUP BY`. Several statements in one run (split at `;` outside strings) go one after another; the last result is shown.
- `FROM studio_demo.customers` reads the kind `customers` in the namespace `studio_demo` (the Data tree writes it that way); `` FROM `[default]`.customers `` reads the default namespace. A plain `FROM customers` reads the connection's namespace.
- Datastore answers in batches. The next batch is read from the end cursor of the one before, with what is left of the query's own `LIMIT` and `OFFSET`, until the query is done or **10,000 rows** are read.
- A full entity shows its key as `__key__` (a GQL literal such as `KEY(customers, 'c001')`, which can be pasted into a filter), then its properties by name. A projection (`SELECT name, city ...`) keeps the query's order; `SELECT __key__ ...` shows the keys only. Timestamps are ISO 8601 text; integers past 2^53 stay text so no digit is lost; nested entities, arrays and geo points are JSON text; blobs are base64.
- Aggregations (`SELECT COUNT(*) AS n FROM ...`, `AGGREGATE SUM(x) AS s OVER (SELECT ...)`) run as aggregation queries, one column per alias. The emulator runs no aggregation queries: there, a plain `COUNT(*)` is counted from a keys-only query, and `SUM`, `AVG` and `COUNT_UP_TO` say they need Datastore itself.
- Errors come back in words: nothing listening at the emulator host, no Application Default Credentials, permission denied, an unknown project or database, a query that needs a composite index, or a GQL syntax error.

### Notebooks

Studio caps a notebook cell with `SELECT * FROM (<cell>) AS rs_result LIMIT n`. GQL has no subqueries, so the extension takes the wrapper off, runs the cell as written and stops reading at n rows.

### Stop

**Stop** cancels the running gRPC call and reads no further batch; the grid reads `Query cancelled`. A GQL query is one read with no server-side job to end. Tested live: a query over 4,000 entities stops at once, and the connection keeps working.

### Data tree

- Namespaces come from `__namespace__` (the default namespace shows as `[default]`), kinds from `__kind__` (kinds starting with `__` are left out). Each kind is a table under its namespace.
- Its columns are `__key__` (the primary key) and every property that `__property__` lists or a sample of 50 entities shows, with the types seen in the sample (`string`, `integer`, `double`, `boolean`, `timestamp`, `key`, `entity`, `array`, `geopoint`, `blob`, or `string|integer` for a mixed property). Properties are nullable; there are no foreign keys.

## Tested

- 29 unit tests with a stand-in for the Datastore client: what Studio is given, the form's checks, client options for the emulator, ADC and a key file (and a key file that is not a service-account key, refused without showing its contents), values and rows, GQL text (strings, statements, namespaces, aggregations), the notebook wrapper, batch paging with LIMIT and OFFSET, the row caps, aggregations and the emulator's COUNT stand-in, Stop, errors, Test Connection, the Data tree, the namespace picker and the form.
- Live, against the Datastore emulator of Google Cloud SDK 596.0.0 (`google/cloud-sdk:emulators`) in Docker: **13 of 13** checks pass (Test Connection, typed rows with an integer past 2^53, a nested entity and an array, a notebook cell, a clear error, the Data tree, the namespace picker, the connection's namespace, 4,000 entities read over many batches with LIMIT and OFFSET, a notebook cap, COUNT(*) on the emulator, Data tree types, an unreachable host, and Stop).
- Not tested: Datastore itself in a Google Cloud project, with Application Default Credentials or a key file (both need an account), and aggregation queries other than the emulator's `COUNT(*)` stand-in. Sign-in is unit-tested only.
- No free public Datastore that needs no sign-up was found.

## Logo

`assets/logo.svg` is a neutral database mark drawn for this extension. It is not Google's logo.

## Development

```
npm test                               # from this folder: node --test tests/*.test.js
npm run build:vendor                   # rebuilds vendor/datastore.js from .build/ (pinned versions)
npm run pack -- datastore              # from the repository root: builds dist/rosetta-studio.datastore-<version>.zip
```

`vendor/LICENSES.md` lists the bundled packages and their licenses.
