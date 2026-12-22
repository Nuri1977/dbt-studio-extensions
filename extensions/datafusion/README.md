# Apache DataFusion for Rosetta Studio

Adds **Apache DataFusion** as a database connection. DataFusion is a query engine that runs inside a process, not a server: a connection here is a **folder of data files**, and each file in it is a table you can query with SQL.

| Tile | Type | Queries run through | dbt adapter | Rosetta JDBC |
|---|---|---|---|---|
| **Apache DataFusion** | `datafusion` | DataFusion's Python package ([`datafusion`](https://pypi.org/project/datafusion/) on PyPI), run with **your Python 3.10+** | none | none |

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs **DataFusion SQL** in the SQL Editor and Notebooks (with **Stop**), and shows its tables, views and columns with their Arrow types in the Data tree.

This extension runs DataFusion itself over local files. To query a DataFusion-based **server** over Arrow Flight SQL, use the Arrow Flight SQL extension instead.

## Install

1. Install DataFusion into a Python 3.10 or later: `python3 -m pip install datafusion` (or into the Python of your dbt install, or a virtual environment of its own).
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.datafusion-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. **Connections → Add**, pick Apache DataFusion, choose the data folder and press **Test Connection**.

### Which Python

Studio does not ship native binaries, and DataFusion is one (it is written in Rust). Its Python package comes ready built for Windows, macOS and Linux, so the extension runs a small script (`bridge/datafusion_bridge.py`) with a Python that has it. The Python is found in this order:

1. **Python executable** under the form's advanced settings: a `python` program, or a folder with one (a virtual environment folder works: its `bin/` or `Scripts\` is searched);
2. the Python of Studio's dbt install (Settings → dbt Core), if it has `datafusion`;
3. `python3`, then `python` on `PATH`, the first that has `datafusion`.

When none has the package, Test Connection says so with the command to install it into that Python (`"<python>" -m pip install datafusion`). The extension never installs anything itself. Tested with `datafusion` 55.0.0 and 43.1.0.

## The data folder

| In the folder | Becomes |
|---|---|
| `customers.parquet`, `.parq` | table `customers` (Parquet) |
| `orders.csv` | table `orders` (CSV; header row and delimiter from the form) |
| `lines.tsv` | table `lines` (tab-separated) |
| `products.json`, `.jsonl`, `.ndjson` | table `products` (JSON lines: one object per line) |
| `regions.arrow`, `.ipc`, `.feather` | table `regions` (Arrow IPC file) |
| `clicks.avro` | table `clicks` (Avro) |
| a subfolder `events/` of such files | one table `events` over all its files (a partitioned dataset); Hive-style folders such as `events/day=2026-06-01/` add a `day` column |

- Table names are the file names in lower case, with anything but letters, digits and `_` turned into `_` (`Daily Sales.csv` → `daily_sales`, `2026-report.json` → `t_2026_report`), so they need no quotes. When two files would give the same name (`orders.csv` and `orders.parquet`), the second gets its format added (`orders_parquet`).
- Hidden files, files starting with `_` (`_SUCCESS`, `_delta_log`), backups ending in `~` and other kinds of files are left out.
- All tables are in the schema `public`. With **Subfolders: Each subfolder is a schema**, the files at the top stay in `public` and each subfolder is a schema whose files and sub-subfolders are its tables (`mart/daily.csv` → `mart.daily`).
- **List tables** in the form shows what the folder gives, before anything is saved; it needs no DataFusion package.
- The files are read where they are, when a query runs: nothing is copied, and a changed file is seen by the next query.

## The form

| Field | Default | Notes |
|---|---|---|
| Data folder | empty | Required. **Browse...** opens the folder dialog. |
| Subfolders | Each subfolder is one table | Or: each subfolder is a schema (above). |
| CSV files have a header row | On | Off: the columns are named `column_1`, `column_2`, ... |
| Advanced: Tables to load | empty | Comma-separated names (`orders, mart.daily`) to load only those; empty loads every data file. Useful for a large folder. |
| Advanced: CSV delimiter | `,` | One character, or `\t` for a tab. |
| Advanced: Startup SQL | empty | Runs before every query, statements separated by `;`. For views (`CREATE VIEW big_orders AS SELECT * FROM orders WHERE amount > 100`), more tables (`CREATE EXTERNAL TABLE ... LOCATION '...'`) or settings (`SET datafusion.execution.batch_size = 4096`). Views made here show in the Data tree. |
| Advanced: Python executable | empty | Above. |

There is no user or password: the files are read with the rights of the user running Studio.

## Writing queries

Queries are **DataFusion SQL**, which is close to PostgreSQL:

```sql
SELECT * FROM customers LIMIT 10;
SELECT c.name, COUNT(*) AS orders, SUM(o.amount) AS total
FROM customers c JOIN orders o USING (customer_id)
GROUP BY c.name ORDER BY total DESC;
SELECT date_trunc('month', ordered_at) AS month, SUM(amount) FROM orders GROUP BY 1 ORDER BY 1;
SELECT arrow_typeof(signed_up), * FROM customers;
SELECT table_schema, table_name, table_type FROM information_schema.tables;
```

- Unquoted names fold to **lower case**; double quotes keep the case. `LIMIT n` and `OFFSET n`.
- Several statements separated by `;` run in order (a `;` inside a string, a quoted name or a comment does not split); the last result is shown. A trailing `;` is fine.
- **Each run is a new session**: a `CREATE VIEW` or `SET` lasts until the end of that run. Put lasting views in the Startup SQL.
- `COPY (SELECT ...) TO '/path/out.parquet' STORED AS PARQUET` writes a file; DataFusion can write wherever the user running Studio may.
- Notebooks: Studio's row cap is applied by reading only the first rows of the cell's own query, so the cell's `ORDER BY` is kept.

## Results

- Columns are the query's names in order.
- Integers as numbers when they fit JavaScript's safe range, else as exact text (`9007199254740993`); decimals as exact text (`12.50`); floats as numbers (`NaN` and infinities as text); booleans as true or false.
- Dates as `2026-01-02`, timestamps as `2026-01-02 03:04:05.123456` (nanosecond timestamps keep all nine digits), times as `10:00:00`, intervals as ISO 8601 durations (`P0M1DT7200S`).
- Text as text; binary as `\x` hex (or as text when it is valid UTF-8); lists, structs and maps as JSON text.
- A result is cut at 100,000 rows.

## Stop

Each statement starts a Python process (well under a second with the package already on disk). **Stop** answers at once and ends that process, which ends DataFusion's work with it; a process that does not end within two seconds is killed.

## Data tree

Schemas (`public`, and one per subfolder in schema mode), tables and views (from the Startup SQL), and their columns with Arrow types (`int64`, `string`, `date32[day]`, `timestamp[us]`, `decimal128(10, 2)`, `list<item: string>`, ...) and nullability. Files have no keys or indexes, so none are shown. A file that cannot be read makes Test Connection fail with its name (`Could not read bad.parquet as parquet: ...`).

## dbt

There is no maintained dbt adapter for DataFusion: `dbt-datafusion` on PyPI had a single release, for dbt 1.2, in 2022. So this connection has no dbt profile, and dbt projects do not offer it.

## Development

```
npm test                  # from this folder: node --test
npm run pack -- datafusion   # from the repository root: builds dist/rosetta-studio.datafusion-<version>.zip
DATAFUSION_PYTHON=/path/to/python-with-datafusion npm run test:live -- datafusion   # from the repository root
```

The unit tests need Node 20+ and `python3` on the PATH (no DataFusion package: queries through DataFusion are in the live tests). The live tests need `DATAFUSION_PYTHON`; they write their own files to a temporary folder. `DATAFUSION_FOLDER` (optional) is a folder of demo files to check as well.
