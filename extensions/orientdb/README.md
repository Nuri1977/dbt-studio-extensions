# OrientDB for Rosetta Studio

Adds **OrientDB** 3.x as a database connection: the `orientdb` Docker image or a self-hosted server.

| Tile | Type | Queries run through | Query language | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|---|
| **OrientDB** | `orientdb` | OrientDB's HTTP REST API, with Node's own `http`/`https` modules (no driver, nothing bundled) | OrientDB SQL (SELECT, MATCH, TRAVERSE, SQL scripts) | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs OrientDB SQL in the SQL Editor and Notebooks (with **Stop**), shows a **Server info** line, and lists vertex, edge and document classes with their properties in the Data tree.

## Install

1. **Settings → Extensions → Install from file**, pick `rosetta-studio.orientdb-<version>.zip` from this repository's `dist/` folder, and switch it on. Nothing else is installed.
2. **Connections → Add**, pick OrientDB, fill in the form and press **Test Connection**.

## The form

| Field | Default | Notes |
|---|---|---|
| Host / Port | `localhost` / `2480` | The HTTP port (`2424` is the binary port and is not used). A pasted URL fills Host, Port and TLS at once, and the database when the URL names one (`http://db.example:2480/connect/demo`, or OrientDB Studio's own address `.../studio/index.html#/database/demo/browse`). |
| Use TLS (https) / Trust the server certificate | Off | On for a server with an HTTPS listener. "Trust the server certificate" accepts a self-signed certificate without checking it. |
| User / Password | `root` | HTTP basic auth. A **server user** (such as `root`) may use every database; a **database user** (from the database's `OUser` class) only its own database, so it needs **Database** set. |
| Database | empty | Where queries run, and the only database in the Data tree. Empty: the Data tree shows every database the login may read, and a query names its class as `<database>.<class>` (as the Data tree menu does). **List databases** fills a picker from `GET /listDatabases`. |
| Show system classes in the Data tree | Off | Also shows `V`, `E`, `OUser`, `ORole`, `OFunction`, `OSequence`, `OSchedule` and the spatial shapes. |

The user name and password go to Studio's keystore as on other connections.

**Test Connection** asks `GET /server/version` (which refuses a server that is not OrientDB), then signs in: `GET /connect/<database>` with a database, `GET /server` (a server user) without one. A database that is not there is named, with the server's databases. When it passes, and when **Server info** is pressed, one line shows what the server is:

```
Connected. OrientDB 3.2.58 · Java 25 · database studio_demo · 2 vertex classes, 2 edge classes, 1 document class
```

## Writing queries

Queries are OrientDB SQL, sent as typed (one statement to `POST /command/<database>/sql`):

```
SELECT name, city, out('Bought').title AS bought FROM Customer ORDER BY name
SELECT city, count(*) AS customers FROM Customer GROUP BY city
MATCH {class: Customer, as: c}-Bought->{class: Product, as: p} RETURN c.name AS customer, p.title AS product, p.price AS price
SELECT expand(out('Knows')) FROM Customer WHERE name = 'Ada'
TRAVERSE out() FROM (SELECT FROM Customer WHERE id = 1) MAXDEPTH 2
SELECT shortestPath((SELECT FROM Customer WHERE id = 1), (SELECT FROM Product WHERE sku = 'P-1')) AS path
```

- Several statements separated by `;` are sent together as one **SQL script** (`POST /command/<database>/script`), so `LET $c = ...`, `BEGIN` / `COMMIT`, `IF` and `WHILE` work across them; the last statement's result is shown.
- `-- ...` comments are taken out before the text is sent (OrientDB's parser does not take them inside a statement); `/* ... */` comments are kept.
- Writes answer with what OrientDB returns: `INSERT` and `CREATE VERTEX` the new record, `UPDATE` and `DELETE` a `count` row.
- Bind parameters are not available: write literal values. There is no `JOIN`: follow links (`out()`, `in()`, `address.city`) or use `MATCH`.

## Results

- One column per field, in the order the fields first appear, with `@rid`, `@class` and `@version` when the statement returns them (`SELECT FROM Customer`, `SELECT *`). The helper column OrientDB adds for `ORDER BY` on a field that is not selected is left out.
- Column types are OrientDB's own where the record says them (`DATETIME`, `DATE`, `LONG`, `SHORT`, `FLOAT`, `DECIMAL`, `BYTE`, `BINARY`, `LINK`, `LINKLIST`, `LINKSET`, `LINKMAP`, `LINKBAG`, `EMBEDDEDSET`); otherwise read from the value (`STRING`, `INTEGER`, `LONG`, `DOUBLE`, `BOOLEAN`, `LINK` for a record id, `EMBEDDEDLIST`, `EMBEDDED`). Mixed numbers are the wider type; other mixes are joined with `|`.
- Embedded documents, lists, maps and link bags are JSON text (without OrientDB's `@type`/`@fieldTypes` keys). `LONG` values are exact: a number when it fits JavaScript's safe range, text outside it (`9007199254740993`). Dates come as OrientDB formats them (`2021-03-04 00:00:00`).
- Up to 10,000 rows. A query (`SELECT`, `MATCH`, `TRAVERSE`) is sent with that as the request's limit, so the server stops there when the statement has no `LIMIT` of its own. Notebooks: Studio's row-cap wrapper is taken off the cell and its cap becomes the request's limit.

## Stop

Each request carries a marker comment at its end. **Stop** finds the request by that marker among the server's connections (`GET /server`, `commandDetail`), interrupts it (`POST /connection/interrupt/<id>`), kills the connection if it is still there half a second later (`POST /connection/kill/<id>`), drops the HTTP request and answers "Query cancelled". Error messages never show the marker.

Listing and interrupting connections needs a **server user** (`root`). With a database user, Stop frees the grid at once but the command runs on to its end on the server.

## Data tree

- Each database is a schema (only the connection's database when one is set; with none, every database the login may read).
- Each class is a table; the row count is OrientDB's count of its records (subclasses included).
- `@rid` is the key, typed `RID (vertex class, extends V)`, `RID (edge class, extends E)` or `RID (document class)`, then `@class`.
- **Declared properties**, inherited ones included, with OrientDB's type and linked class or type (`LINK Product`, `EMBEDDEDLIST STRING`), `(unique)` for a single-field unique index, and not nullable when mandatory or not-null. A `LINK` property with a linked class is a reference to that class's `@rid`.
- **Edge classes** add `out` and `in`, marked `LINK (edge from: Customer)` / `LINK (edge to: Product)` and as references to the vertex classes their records link (from the property's linked class, or from the clusters of the record ids in a sample).
- **Vertex classes** add their edge link bags from a sample of 50 records (`out_Bought` — `LINKBAG (outgoing Bought edges)`).
- **Schema-less fields** found in the sample are added with their type and `(schema-less)`; links among them are references to the classes they point to.
- System classes are left out unless "Show system classes" is on; up to 300 classes per database.
- The Data tree menu's statements (select rows, count rows, distinct values, count by value, the insert template) are OrientDB SQL already; the `<database>.` before the class is taken off and the statement runs in that database.

## dbt

There is no dbt adapter for OrientDB on PyPI, so this connection has no dbt badge and no dbt profile (`capabilities.dbt: false`).

## Rosetta

No JDBC URL is offered: this extension connects over the HTTP REST API only.

## Tested

- 24 unit tests with a stand-in for the network (sign-in header, exact LONGs, the statement splitter and `--` comments, the row cap and the notebook wrapper, the Data tree menu's `<database>.<class>`, result columns and OrientDB types, `@fieldTypes`, single statements and scripts, errors without the Java class name, the token list or the marker, permission errors, network, binary-port and TLS messages, Test Connection with a missing database, Stop by `GET /server` with interrupt and kill, Stop without a server user, Server info, the Data tree with inherited properties, unique indexes, edge references, link bags, schema-less fields and system classes, the database picker) and 5 for the form.
- Live, against the `orientdb:3.2` Docker image (OrientDB 3.2.58), 19 of 19 checks pass, both in a database the checks create and in an existing demo database: Test Connection, typed rows with an exact LONG and lists, a notebook cell, an error, the Data tree, the database picker, Server info, whole records with `@rid`/`@class` and OrientDB types, MATCH, TRAVERSE, `expand(out())` and `shortestPath`, the notebook cap and 4,000 rows, SQL scripts with `LET` and `BEGIN`/`COMMIT`, writes, `ORDER BY` on an unselected field and `--` comments, the Data tree with vertex, edge and document classes, the Data tree menu (rows, count, distinct, count by value, insert), no Database set, Stop on a 25-second query (interrupted on the server within about a second), a database user with role `reader` (sign-in, reads, a permission error, Stop), and a missing class, a wrong password, a missing database and the binary port.
- Not tested: TLS (the Docker image has no HTTPS listener configured), OrientDB 2.x, or a distributed (multi-node) setup. No free public OrientDB server that takes connections without sign-up is known.

## Logo

`assets/logo.svg` is a plain tile drawn for this extension. It is not OrientDB's logo.

## Development

```
npm test                          # from this folder: node --test tests/*.test.js
npm run pack -- orientdb          # from the repository root: builds dist/rosetta-studio.orientdb-<version>.zip
```
