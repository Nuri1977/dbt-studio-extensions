# Machbase Neo for Rosetta Studio

Adds **Machbase Neo**, the time-series database, as a database connection: a self-managed server, an edge device or the `machbase/machbase-neo` Docker image, signed in with a user name and password or with an API token.

| Tile | Type | Queries run through | Query language | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|---|
| **Machbase Neo** | `machbase` | Machbase Neo's HTTP API (port 5654), with Node's `http` and `https` | Machbase SQL | None (no adapter exists) | `jdbc:machbase://host:5656/mhdb` (Machbase JDBC driver) |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs Machbase SQL in the SQL Editor and Notebooks (with **Stop**), shows TAG, LOG, LOOKUP and VOLATILE tables by owner in the Data tree, and gives the Rosetta CLI a JDBC URL.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.machbase-<version>.zip` from this repository's `dist/` folder, and switch it on. It has no driver to bundle: it talks to Machbase Neo with Node's own `http` and `https`.
2. **Connections → Add**, pick Machbase Neo, fill in the form and press **Test Connection**. It signs in, runs `SELECT 1` and shows the engine's version (`V$VERSION`).

To try it locally:

```
docker run -d --name machbase-neo -p 5654:5654 -p 5656:5656 \
  -v /usr/share/zoneinfo:/usr/share/zoneinfo:ro machbase/machbase-neo
```

A new server's login is `sys` / `manager`. The image has no time zone database of its own; the `zoneinfo` mount lets the form's time zone be a name such as `Asia/Seoul` (without it, use `UTC` or `Local`).

## The form

| Field | Default | Notes |
|---|---|---|
| Host | `localhost` | The Machbase Neo server, without `http://`. |
| Port | `5654` | The HTTP port (`--http-port`). |
| Sign in with | User name and password | **User name and password**: Machbase Neo's web login (`POST /web/api/login`), whose short-lived token signs each statement (renewed every four minutes, and again when the server answers 401). **API token**: a token made with `token gen <name>` in the neo shell (or the web UI), sent as `Authorization: Bearer` to `POST /db/query`. **No sign-in**: for a server started with token authentication switched off. |
| User / Password | `sys` / (empty) | Machbase users: each sees the tables it owns (SYS sees all). |
| Time zone | `UTC` | Date-times are shown in this zone: `UTC`, `Local` (the server's own) or a name such as `Asia/Seoul`. |
| Use HTTPS | Off | For a server with TLS on its HTTP port. **Trust the server certificate** accepts a self-signed certificate. |
| JDBC (native) port (Advanced) | `5656` | For the Rosetta CLI only. |

The user name, password and API token go to Studio's keystore (`db-user-<name>`, `db-password-<name>`, `db-token-<name>`), where the Rosetta CLI reads them; they are never written into `main.conf` as text. A wrong password answers `Machbase Neo refused the sign-in: Invalid username/password.`; a bad token `Machbase Neo refused the API token`; a server that asks for a sign-in while the form says "No sign-in" says so.

## Why HTTP

Machbase Neo 8 has no PostgreSQL wire listener (it is not in the 8.x server's ports or settings), and its native port (5656) needs Machbase's own client library, which is native code. The HTTP API is the one way in with full results and no native parts, and it is the API Machbase Neo documents for clients.

## dbt

There is no dbt adapter for Machbase on PyPI (checked December 2026: no `dbt-machbase` or similar), so the connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta layers

The Rosetta CLI gets `jdbc:machbase://<host>:<JDBC port>/mhdb`, the URL of Machbase's JDBC driver (`com.machbase.jdbc.driver.MachDriver`, `machbase.jdbc-*.jar` from Machbase's downloads). The driver talks to the native port (5656), not to the HTTP port. Not tested with the Rosetta CLI.

## How queries run

- The query language is **Machbase SQL**. Each statement goes to the HTTP API as one request; a run with several statements runs them one by one (split at semicolons outside strings and comments) and shows the last result. A statement without rows (INSERT, CREATE, ...) answers with the row count Machbase reports (`2 rows inserted from select.`).
- Machbase Neo decides from a statement's first word whether it returns rows, so comments in front of a statement are taken off before it is sent (a comment before a `SELECT` would otherwise answer "a row selected." with no rows).
- Values: `LONG` and `ULONG` beyond 2^53 keep every digit (shown as text); `DATETIME` comes as text with nanoseconds (`2026-12-01 10:00:00.123456789`, trailing zeros dropped) in the form's time zone; `IPV4`, `IPV6`, `JSON` and text as sent. Machbase writes the largest unsigned value as NULL.
- Column names come back as written in the select list (`SELECT name` gives `name`, `SELECT *` gives `NAME`); table names are folded to upper case, quoted or not.
- Studio's notebook wrapper (`SELECT * FROM (...) AS rs_result LIMIT n`) is sent as it is: Machbase keeps the order of an `ORDER BY` inside it (checked live).
- Errors are Machbase's own message without the `MACHCLI-ERR-<n>,` code in front, for instance `Column name (NOPE) not found.`
- **Stop**: every statement ends with a marker comment on a line of its own (`/* rosetta-studio:<uuid> */`). Stop finds the statement with that marker in `V$STMT` while it runs (state other than `Prepared`), cancels the session running it with `ALTER SYSTEM CANCEL SESSION <id>`, and drops the request if Machbase has not answered within three seconds. Machbase ends the statement with `MACHCLI-ERR-3027, This statement has been canceled.` and the session stays usable. Machbase Neo runs HTTP statements on a small pool of server sessions, so the cancel is sent only while the marked statement is the one running.
- The Data tree lists the tables the user can see (`M$SYS_TABLES`, joined with `M$SYS_USERS`), under their owner as the schema (`SYS`, `DEMO`, ...), with their kind as the table type: `TAG TABLE`, `LOG TABLE`, `LOOKUP TABLE`, `VOLATILE TABLE`. Columns come from `M$SYS_COLUMNS` with Machbase's type names and their role in the table: `VARCHAR(40) TAG NAME`, `DATETIME BASETIME`, `DOUBLE SUMMARIZED`, `VARCHAR(10) METADATA`; a TAG table's name column and a LOOKUP or VOLATILE table's primary key show as keys. Machbase's hidden parts (the `_RID` column, a TAG table's `_<TABLE>_DATA_n` and `_<TABLE>_META` partitions) and Machbase Neo's own `_NEO_` tables are left out. A mounted (backup) database's tables would show under `<DATABASE>.<OWNER>`. Machbase has no views and no foreign keys.

## Tested

Against Machbase Neo 8.7.4 (engine 8.7.4, standard edition; the `machbase/machbase-neo` image), from Node with the extension's own `main.js` (`tests/live.js`, 14 of 14):

- Test Connection and the server version; a wrong password; a closed port ("Is Machbase Neo running, and is this its HTTP port (5654)?").
- A TAG table with METADATA, a LOG table with `LONG` 9007199254740993, `DATETIME` and `IPV4`, a LOOKUP table; values with nanoseconds; `LONG` beyond 2^53 kept exact; NULL.
- The notebook wrapper with `ORDER BY time DESC`: rows in order.
- The time zone: `Asia/Seoul` shows 10:00:30 UTC as 19:00:30.
- A script with comments in front and two statements (`UPDATE ...; SELECT ...`); an `INSERT` row count.
- A bad column: Machbase's message without its code.
- **Stop** on a three-way self-join of 4096 rows (minutes of work): cancelled on the server and answered within about 10 ms of the press; nothing of ours left running; the session answers the next statement.
- Data tree: each table kind, column roles, keys and nullability; hidden partitions and `_NEO_` tables left out.
- An API token made for the test (`token.generate` over the web UI's JSON-RPC, removed afterwards): Test Connection and a query through `/db/query`.
- By hand: a second user (`CREATE USER demo`) sees only its own tables in the Data tree, and `SYS` sees them under `DEMO`; the API token's Stop; "No sign-in" against a server with token authentication on gives the plain message.

Not tested yet: inside Studio itself (the form, the tile, the SQL Editor and Data tree screens), HTTPS, a server with token authentication switched off, a mounted backup database, a Machbase cluster edition, and the Rosetta CLI itself (only the JDBC URL's form was checked).

No free public Machbase Neo server that needs no sign-up was found.

## Logo

`assets/logo.svg` is a plain blue tile with a line chart and the letters MB, made for this extension. It is not Machbase's logo.

## Development

```
npm test                   # from this folder: node --test tests/*.test.js
npm run pack -- machbase   # from the repository root: builds dist/rosetta-studio.machbase-<version>.zip
```

The unit tests use a small fake Machbase Neo HTTP server (`tests/fakeMachbase.js`). The live tests (`tests/live.js`) run with `npm run test:live -- machbase` and the `MACHBASE_*` settings in `scripts/live/local.env`.
