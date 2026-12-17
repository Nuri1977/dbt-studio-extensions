# Changelog

## 0.1.0

- Opteryx connection over a folder of data files: tile, form (data folder, the sample datasets switch; schema name for the folder and Python executable under Advanced settings), Test Connection, SQL Editor and Notebooks, Data tree.
- Queries run through a small Python script (`bridge/opteryx_bridge.py`) with the user's Python and the `opteryx` package from PyPI, nothing bundled: the connection's Python, else the Python of Studio's dbt install, else `python3` on `PATH`. Test Connection explains when that Python has no `opteryx`.
- Each Parquet, CSV, TSV, PSV, JSONL, Avro, ORC, Arrow or Excel file of the folder (subfolders included, hidden files left out) is a table by its name (`customers`), as `data.customers` (or the connection's schema name) and by its path in quotes (wildcards allowed). Opteryx's sample datasets `$planets`, `$satellites`, `$astronauts` and `$missions` answer as themselves and as `samples.$planets`.
- Data tree: the folder's files as tables of the `data` schema with their columns and Opteryx types, the sample datasets as the `samples` schema.
- Results: exact text for integers past 2^53 and for decimals, ISO dates and times, UTF-8 `BLOB` as text (else `base64:`), lists and structs as JSON; up to 100,000 rows. Output a library prints goes to the log, not into the result.
- Studio's notebook row cap: a `SELECT` stays wrapped (its `;` dropped); `WITH`, `SHOW` and `EXPLAIN` cells run as they are, stopped at the cap.
- Stop ends the query's Python process at once.
- No dbt profile: the `dbt-opteryx` adapter works with the hosted Opteryx service only.
