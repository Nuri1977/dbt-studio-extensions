# Opteryx for Rosetta Studio

Adds **Opteryx** as a database connection. [Opteryx](https://opteryx.dev) is an SQL engine that runs inside a Python process and reads data files where they lie, with no server and no import step. In Studio, an Opteryx connection is a **folder of data files**: each Parquet, CSV, TSV, PSV, JSONL, Avro, ORC, Arrow (IPC) or Excel file in it (and in its subfolders) is a table. Excel files need `pandas` and `openpyxl` in the same Python.

The connection gets a tile on the add-connection screen, can be saved, tested and edited, runs statements in the SQL Editor and Notebooks, and shows its tables and columns in the Data tree.

## Install

1. Have a Python 3.10 or later with the `opteryx` package: `python -m pip install opteryx`. The Python of Studio's dbt install (**Settings → dbt Core**) works, after `pip install opteryx` in it; any other Python can be set in the connection.
2. **Settings → Extensions → Install from file**, pick `rosetta-studio.opteryx-<version>.zip` from this repository's `dist/` folder, and switch it on.
3. **Connections → Add**, pick **Opteryx**, set the data folder and press **Test Connection**.

### Why Python?

Opteryx is a Python package with compiled parts, and Studio ships no native binaries. So the extension runs a small script (`bridge/opteryx_bridge.py`) with your Python for each test, query and Data tree read. The Python is, in order: the connection's **Python executable** (advanced settings), the Python next to Studio's dbt install, then `python3` (or `python`) on the `PATH`. When that Python has no `opteryx`, Test Connection says which Python it tried and the `pip install` line to run.

Each statement starts a Python process (well under a second) that reads the files it needs. **Stop** ends the process at once. A result is cut at 100,000 rows. Nothing in the folder is changed: Opteryx is read-only (no `CREATE`, `INSERT` or `UPDATE`).

## The form

- **Data folder** (required): the folder with your data files.
- **Show the sample datasets**: Opteryx's built-in `$planets`, `$satellites`, `$astronauts` and `$missions`, as the schema `samples` in the Data tree. On by default.
- Advanced: **Schema name for the folder** (default `data`; letters, digits and underscores; `samples` is kept for the sample datasets) and **Python executable**.

## Tables and SQL

| A file in the folder | Table name | Also |
|---|---|---|
| `customers.parquet` | `customers` | `data.customers`, `` `data`.`customers` `` |
| `sales/2026 q1.csv` | `sales_2026_q1` | `'sales/2026 q1.csv'` |
| `events.jsonl.zstd` | `events` | |
| `orders.csv` and `orders.jsonl` | `orders`, `orders_jsonl` | |

- A file can always be read by its path in the folder, in single quotes, with wildcards: `SELECT * FROM 'logs/*.jsonl'`.
- Names are quoted with backticks; `"text"` is a string. Rows are limited with `LIMIT n`.
- Hidden files and folders are left out, and the Data tree stops at 1,000 files, four folders deep.
- The Data tree reads each file's columns and types (`INTEGER`, `DOUBLE`, `DECIMAL`, `VARCHAR`, `BLOB`, `DATE`, `TIMESTAMP`, `ARRAY`, `STRUCT`...) with a query that reads no rows. A file Opteryx cannot read is listed without columns, and the reason goes to the log.

Values: integers past JavaScript's safe range (2^53) and decimals come back as exact text, dates and times as ISO text, `BLOB` values as text when they are UTF-8 (Opteryx reads JSON strings as `BLOB`) and as `base64:...` otherwise, lists and structs as JSON.

### Notebooks

Studio caps a notebook cell with `SELECT * FROM (<cell>) AS rs_result LIMIT n`. Opteryx takes that for a `SELECT` (the cell's own `;` is dropped). A cell that starts with `WITH`, `SHOW` or `EXPLAIN` cannot go inside a subquery in Opteryx, so it runs as it is and stops at `n` rows.

## dbt

There is no dbt profile for this connection (`capabilities.dbt` is false). The one dbt adapter for Opteryx on PyPI, `dbt-opteryx`, works with the hosted Opteryx service over HTTP with an account and token, not with a local folder.

## Development

```
npm test                         # from this folder: node --test tests/*.test.js
npm run test:live -- opteryx     # from the repository root, with OPTERYX_PYTHON set
npm run pack -- opteryx          # from the repository root: dist/rosetta-studio.opteryx-<version>.zip
```

The unit tests need Node 20+ and `python3` on the PATH; they run the real bridge with a stand-in `opteryx` package (`tests/fakes`). The live tests (`tests/live.js`) need `OPTERYX_PYTHON`, a Python that has `opteryx`; they make their own data folder (CSV, Parquet and JSONL files). `OPTERYX_DATA`, when set, is a further folder whose files must show in the Data tree.
