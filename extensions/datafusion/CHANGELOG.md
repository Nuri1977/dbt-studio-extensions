# Changelog

## 0.1.0

- Apache DataFusion connection over a folder of local files: tile, form (data folder with a folder dialog, subfolders as tables or as schemas, CSV header row; tables to load, CSV delimiter, startup SQL and Python executable under Advanced settings), a "List tables" preview, test, SQL Editor and Notebooks, Data tree.
- Parquet, CSV, TSV, JSON lines, Arrow IPC and Avro files become tables named after them; a subfolder of such files is one table, with Hive-style partition folders as columns.
- Queries run through DataFusion's Python package (`pip install datafusion`), with the connection's Python, the Python of the dbt install, or `python3`/`python` on PATH, the first that has the package. Test Connection says how to install it when it is missing. Tested with `datafusion` 55.0.0 and 43.1.0.
- DataFusion SQL: several statements separated by `;` run in order (strings, quoted names and comments respected) and the last result is shown; Studio's notebook row cap keeps the cell's own order.
- Results: exact integers past 2^53 and decimals (text), dates, timestamps (nanoseconds kept), intervals, binary as `\x` hex, lists and structs as JSON text; up to 100,000 rows.
- Stop answers at once and ends the query's process.
- Data tree: schemas, tables, views from the startup SQL, columns with Arrow types and nullability.
- No dbt profile (no maintained dbt adapter for DataFusion) and no Rosetta JDBC URL.
