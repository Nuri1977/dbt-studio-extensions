# Changelog

## 0.3.0

- `kit.createStudioSqlSource` takes `connection` ({ properties, required, open }): the source then has its own driver and its own login fields in the Inlet form, and reads with no Studio connection. `kit.pooledLogins` keeps one open connection per login while a sync uses it.

## 0.2.0

- The connector engine: a source can be a config file (`connector.json`) instead of code. The config says the form, the sign-in (bearer, basic, header, query, OAuth refresh token, client credentials, Google service account, or a choice between them), the check, and each stream's request, where its records are, its columns, primary key, incremental cursor (start, lookback, floor, filter), paging (next link, token, offset, page number, `Link` header) and slices (time windows, a list, a parent stream). Values that depend on the settings or an answer are `{{ }}` templates in a small expression language of Inlet's own, which runs no JavaScript. Hooks add code where a config is not enough. See [CONNECTORS.md](CONNECTORS.md).
- `inlet.registerConfigSource(definitionOrFile, { hooks, baseDir })` registers such a source; `inlet.kit.config` has `createSource`, `loadSource`, `validate` and `expr`. A config is checked when it is registered, and every problem is named (unknown keys, missing parts, column types, templates that do not parse, hooks that do not exist).
- Hand-written connectors work as before; `apiVersion` stays 1.

## 0.1.0

- First version of Rosetta Inlet: the protocol (spec, check, discover, read, write; RECORD, STATE, LOG and TRACE messages; configured catalog with full refresh / incremental and overwrite / append / append with dedup), the connector kit (`Source`, `Stream`, `SqlTableStream`), the sync engine with per-stream state committed only after the destination stores the rows, the Studio connection destination, saved connections with secrets in Studio's keystore, interval schedules, and the Inlet screen (set up, test, discover, pick streams, sync, stop, reset cursors, history with logs).
- The files kit (`kit.files`): CSV, TSV, JSON lines and JSON, gzip, type sampling, file groups by pattern and incremental reads by modified time, for file sources (SFTP, Amazon S3).
- The connection form takes lists of small forms (file groups), and a comma-separated list keeps a comma while it is typed.
- A choice of options (Sign in with: password or key) left at its first option is saved as that option.
- Streams with sampled columns read values to match the schema saved in the catalog (`useSchema`).
- Tile icons take up to four letters; bytes from a source arrive as base64.
- Rosetta Inlet's own mark: full colour on the Home card and the Inlet screen, one colour in the sidebar (`assets/`).
- The web API kit (`kit.http`): requests with retries and Retry-After, OAuth refresh tokens, Google service account tokens (RS256 with Node's crypto), day windows with a lookback, and `INLET_HTTP_REDIRECT` for tests against recorded responses (`tests/support/apiServer.js`, `recordedApiSource.js`).
- Text areas (a GAQL query, a key file) grow to their rows instead of running over the fields below them, as Studio's theme gives inputs a fixed height. A secret text area (the SFTP and Google Analytics 4 key files) is four rows with its letters hidden, instead of showing the key.
