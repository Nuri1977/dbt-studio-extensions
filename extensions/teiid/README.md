# Teiid for Rosetta Studio

Adds **Teiid**, the open-source data virtualization server, as a database connection. A connection opens one **VDB** (virtual database) on a Teiid server through its ODBC port (35432 by default), and Studio browses and queries the VDB's models as schemas.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Teiid** | `teiid` | `pg` (node-postgres), bundled in `vendor/pg.js`: Teiid speaks PostgreSQL's wire protocol on its ODBC port | none (below) | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs **Teiid SQL** in the SQL Editor and Notebooks (with **Stop**), and shows the VDB's models with their tables, views and columns, primary keys and foreign keys in the Data tree.

Nothing else needs to be installed: the driver is plain JavaScript inside the extension (no Java, no JDBC jar).

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.teiid-<version>.zip` from this repository's `dist/` folder, and switch it on.
2. **Connections → Add**, pick Teiid, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `35432` | The Teiid server and its **ODBC** port (the `odbc` transport, PostgreSQL protocol). The JDBC port (31000) speaks Teiid's own protocol and does not work here; a connection to it times out with a hint saying so. |
| VDB | required | The name of the VDB deployed on the server, such as `studio`. |
| VDB version | empty | Optional, such as `1`. Empty: the newest active version. Sent as `<vdb>.<version>`. |
| User / Password | empty | A user of the server's security domain (by default `teiid-security`, the users in `application-users.properties`, added with `add-user.sh -a`). Stored in Studio's keystore. |
| SSL mode | `disable` | `disable`, `require` (encrypted, certificate not checked), `verify-ca`, `verify-full`. Teiid's ODBC transport has SSL off unless the server sets it up; asking for SSL from such a server answers "pick SSL mode disable". |
| Model | empty | Optional. With a model, the Data tree shows only it. **List models** fills a picker from the VDB (`SYS.Schemas`). Test Connection reports a model the VDB does not have. Teiid has no search path, so this does not change how names in queries are found. |
| Show Teiid's system schemas | off | On: `SYS`, `SYSADMIN` and `pg_catalog` show in the Data tree and the picker, for browsing Teiid's catalog. |

## Writing queries

Queries are **Teiid SQL**, sent as typed:

```sql
SELECT * FROM shop.customers;
SELECT o.id, c.name, o.amount, o.ordered_at
  FROM shop.orders AS o JOIN shop.customers AS c ON c.id = o.customer_id
 ORDER BY o.ordered_at;
SELECT * FROM reports.customer_totals ORDER BY total DESC;
SELECT Name, SchemaName, IsPhysical FROM SYS.Tables WHERE SchemaName NOT IN ('SYS', 'SYSADMIN', 'pg_catalog');
```

- **Names**: a table is `model.table`. An unqualified name works when only one model has it. Names are not case sensitive; double quotes quote a name with odd characters.
- **Views** of a virtual model run against their sources at query time, so a view that joins two sources is computed by Teiid.
- **Row limits**: `LIMIT n`, `LIMIT offset, n`, `OFFSET m ROWS FETCH NEXT n ROWS ONLY`.
- **Catalog**: the `SYS` schema (`SYS.Schemas`, `SYS.Tables`, `SYS.Columns`, `SYS.Keys`, `SYS.KeyColumns`, `SYS.Procedures`). There is no `information_schema`.
- Writes (`INSERT`, `UPDATE`, `DELETE`) work on models whose source allows them; `CREATE LOCAL TEMPORARY TABLE` works for the session.
- Several statements separated by `;` run in order on one session; the last result is shown.
- Notebooks: Teiid drops the `ORDER BY` of a derived table, so Studio's row-cap wrapper is replaced by a `LIMIT` on the query itself and the order is kept; a query that already limits itself (`LIMIT`, `FETCH`, `OFFSET`) is left as Studio wrapped it.
- Queries on one saved connection share one Teiid session (kept for five minutes of quiet), so temporary tables carry over between runs.

## Results

- Columns are the query's labels in order (Teiid names unlabelled expressions `expr1`, `expr2`), with their type ids.
- `integer`, `short`, `byte`, `float`, `double` as numbers; `long`, `biginteger` and `bigdecimal` as exact text (`9007199254740993`, `12.50`).
- `date`, `time` and `timestamp` as the server's own text (`2026-01-02`, `10:11:12`, `2026-01-02 09:15:00.0`), never shifted into the computer's time zone.
- `clob`, `xml` and `json` as text; `varbinary` and `blob` as `\x` hex; arrays as JSON; `boolean` as true or false.

## Errors

Teiid answers every error with SQLSTATE 50000 (08001 at login) and a message that starts with a `TEIIDnnnnn` code. The errors met most get a line of help first, followed by Teiid's own message: a wrong login (TEIID50072), a VDB that does not exist or is not active (TEIID40046), a syntax error (TEIID31100), a table that is not found ("Group does not exist", with a reminder that tables are `model.table`), a column that is not found (TEIID31118), an ambiguous name, a data-role refusal, and SSL asked of a server without it.

## Stop

Teiid ignores the PostgreSQL protocol's cancel request (its ODBC transport accepts it and does nothing). Stop therefore closes the running query's session: Teiid ends the session and its request. Measured live on Teiid 11.0.3, a running cross join used 107% CPU on the server, and 0.4% right after Stop. The query ends with "Query cancelled", and the next run opens a new session, so temporary tables of the old session are gone.

## Data tree

- The VDB's models (or only the connection's model) from `SYS.Columns` with `SYS.Tables`: tables of physical models as tables; views of virtual models, and views of a source, as views; columns with Teiid's type names (`string(100)`, `bigdecimal(10,2)`, `long`, `date`; a column declared without a length shows the bare type), nullability and auto-increment.
- Primary keys and foreign keys from `SYS.KeyColumns`; a foreign key points at the table and column of the key it refers to.
- Left out unless asked for: Teiid's own schemas `SYS`, `SYSADMIN` and `pg_catalog`.

## dbt

No dbt profile (`capabilities.dbt: false`): there is no dbt adapter for Teiid on PyPI (no `dbt-teiid` package), and dbt's PostgreSQL adapter needs PostgreSQL's catalog and DDL, which a Teiid VDB does not offer.

## Rosetta

No JDBC URL is offered to the Rosetta CLI for Teiid.

## Public server

There is no public Teiid server to try. Use the Docker setup in `scripts/live/compose.yml` (profile `teiid`): the `teiid/teiid` image (Teiid 11.0.3 on WildFly) with an application user, an H2 data source holding the demo tables, and the demo VDB `studio` (models `shop` and `reports`).

## Tested

- 25 unit tests for the main half (descriptor, settings with the VDB version, validation, Test Connection with the model check, Teiid's errors with their help lines, results, session reuse, Stop by closing the session, several statements, the row cap, the Data tree from `SYS` with keys and views, the model filter and system schemas, the model picker, hints) and 6 for the form.
- Live, against **Teiid 11.0.3** (Docker, `teiid/teiid:11.0.3`, demo VDB over H2): 13 of 13 checks pass (writes through Teiid into a source, Test Connection, typed rows with an exact 64-bit id and a timestamp fraction, a notebook cell on a view with its order kept, an error, the Data tree with both models, Teiid type names, a primary key, a foreign key and two views, the model picker, "only this model" and the system schemas, a VDB version, a wrong login, a missing VDB and SSL on a plain port, error help lines, exact types, a shared session with a temporary table and several statements, and Stop with the server free again at once).

## Logo

`assets/logo.svg` is a plain tile with the name TEIID, drawn for this extension. It is not the Teiid project's logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run build:vendor              # rebuilds vendor/pg.js from .build/ (needs npm and network)
npm run pack -- teiid             # from the repository root: builds dist/rosetta-studio.teiid-<version>.zip
```

## License

The extension is MIT. The bundled `pg` driver and its dependencies are MIT and ISC (`vendor/LICENSES.md`).
