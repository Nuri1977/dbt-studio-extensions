# Changelog

## 0.1.0

- Kognitio connection: tile, form (host, port 6550, user `SYS` and password, an optional schema with a "List schemas" picker, Encryption on or off; JDBC driver jar, trust store or server certificate, trust store password, Java executable and query timeout under Advanced settings, which start open while no driver jar is set), test, SQL Editor and Notebooks, Data tree.
- Queries run through a small bundled Java helper (`helper/kognitio-helper.jar`, source in `helper/src`) with the user's own Kognitio JDBC driver (`KognitioJDBC.jar` from Kognitio's client tools or a Kognitio server; not bundled, its licence does not allow it), or a Kognitio installation's `/opt/kognitio/wx2/current/java/KognitioJDBC.jar`, speaking JSON lines over stdin and stdout, on the user's Java 11 or later. Test Connection explains when no driver jar or no Java 11+ is found.
- Encrypted sessions (Kognitio 8.2.4 and later) with the server's PEM certificate, read into a trust store of the run only, or a JKS/PKCS12 trust store; Encryption off sends a plain session. A hint says what to do when the certificate is not trusted.
- Kognitio SQL: several statements separated by `;` run in order (strings, quoted names, comments and `S'EOF( ... )EOF'` script bodies respected) and the last result is shown; Studio's notebook row cap becomes `LIMIT n` on the query itself, since Kognitio does not keep the order of a derived table; an `OFFSET` gets a hint.
- Results: exact `BIGINT` (text outside JavaScript's safe range) and `DECIMAL` (text), dates, times and timestamps as Kognitio's text, binary as `\x` hex, national text as it is; up to 10,000 rows.
- Stop cancels the statement on the server (`Statement.cancel()`, `RS2003`) and ends the helper; an optional query timeout cancels long statements the same way (the driver does not act on `setQueryTimeout`). Hints for a server that does not answer, a wrong login, a missing schema and a wrong trust store password.
- Data tree: user schemas (not `SYS` or `ODBC`), tables and views, columns with Kognitio's types and nullability, primary keys and foreign keys, from JDBC metadata.
- No dbt profile (no dbt adapter for Kognitio) and no Rosetta JDBC URL.
