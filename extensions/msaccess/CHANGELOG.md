# Changelog

## 0.1.0

- Microsoft Access connection for `.accdb`, `.mdb`, `.accde` and `.mde` files: tile, form (the file's full path with a **Browse...** file dialog, an optional database password kept in Studio's keystore, "Open read-only" and "Create the file if it does not exist", both off by default; Java executable, Java memory, query timeout and "Keep the working copy on disk" under Advanced settings), test, SQL Editor and Notebooks, Data tree. Works on Windows, macOS and Linux without Microsoft Access or an ODBC driver.
- Queries run through a small bundled Java helper (`helper/msaccess-helper.jar`, source in `helper/src`) with UCanAccess 5.4.0 and the libraries it needs (Jackcess 5.2.0, Jackcess Encrypt 5.2.0, HSQLDB 2.7.4, Bouncy Castle 1.86; all bundled, see `vendor/LICENSES.md`), speaking JSON lines over stdin and stdout, on the user's Java 11 or later (the connection's setting, `JAVA_HOME`, `java_home` on macOS, or `java` on `PATH`). Test Connection explains when no Java 11+ is found.
- Read-only opens the file read-only (its own Jackcess opener) and refuses every change, so the file is never written.
- Access SQL: several statements separated by `;` run in order (strings, `[names]`, `` `names` `` and comments respected) and the last result is shown; Studio's notebook row-cap wrapper becomes the helper's row limit, so the query runs as written; errors without UCanAccess's prefix and the repeated statement, with hints for names that need brackets, read-only, a password, the query timeout and files that are not Access.
- Results: exact `CURRENCY` and `DECIMAL` (text), big integers as text outside JavaScript's safe range, `DATE/TIME` as `2026-01-31 00:00:00`, `YES/NO` as true/false, OLE objects and binary as `\x` hex, `MEMO` as text; up to 10,000 rows.
- Stop answers at once: `Statement.cancel()` ends the running statement, and a statement that is writing to the file may finish that write first; an optional query timeout ends long statements.
- Data tree: one schema `PUBLIC` with the tables and the saved select queries (as views), columns with Access's own type names, nullability, AutoNumber, primary keys and relationships as foreign keys.
- No dbt profile (no dbt adapter for Access) and no Rosetta JDBC URL.
