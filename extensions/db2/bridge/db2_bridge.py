"""Talks to IBM Db2 for the Db2 extension of Rosetta DBT Studio.

The extension's main half starts this script with the Python of the user's
dbt environment, writes one JSON request to its stdin and reads one JSON
answer from its stdout. One process per request: Stop kills the process.

Request:
    {"action": "test" | "query" | "schema",
     "conn": {...the saved connection, secrets filled in...},
     "sql": "...",            # for "query"
     "maxRows": 100000}       # optional, for "query"

Answer:
    {"ok": true, ...} or {"ok": false, "error": "message"}

Drivers:
    type "db2"  (Db2 for LUW and z/OS)  -> ibm_db (comes with ibm-dbt-db2)
    type "db2i" (Db2 for i / IBM i)     -> pyodbc + IBM i Access ODBC Driver
                                           (pyodbc comes with dbt-db2fori)
"""

import base64
import datetime
import decimal
import json
import sys
import uuid

DEFAULT_MAX_ROWS = 100000

# Schemas Db2 keeps its own catalog and tools in.
LUW_SYSTEM_SCHEMAS = ("SYSIBM", "SYSCAT", "SYSSTAT", "SYSFUN", "SYSPROC",
                      "SYSIBMADM", "SYSIBMINTERNAL", "SYSIBMTS", "SYSTOOLS",
                      "SYSPUBLIC", "NULLID", "SQLJ")


class BridgeError(Exception):
    """An error with a message meant for the user."""


# ---------------------------------------------------------------- helpers

def _quote_value(value):
    """A connection-string value. Braces keep ; and = inside one value."""
    text = str(value)
    if any(ch in text for ch in ";{}=") or text != text.strip():
        return "{" + text.replace("}", "}}") + "}"
    return text


def _conn_string(parts):
    return "".join(
        f"{key}={_quote_value(value)};"
        for key, value in parts
        if value is not None and str(value) != ""
    )


def _split_names(text):
    if not text:
        return []
    return [name.strip().upper() for name in str(text).split(",") if name.strip()]


MAX_SAFE_INTEGER = 2 ** 53 - 1


def _json_value(value):
    """A cell as something JSON can carry, without losing precision."""
    if value is None or isinstance(value, (bool, str)):
        return value
    if isinstance(value, int):
        # JSON numbers become JavaScript doubles: past 2^53 a BIGINT would come
        # back rounded (9007199254740993 as ...992), so those go as exact text.
        return value if -MAX_SAFE_INTEGER <= value <= MAX_SAFE_INTEGER else str(value)
    if isinstance(value, float):
        return value if value == value and value not in (float("inf"), float("-inf")) else str(value)
    if isinstance(value, decimal.Decimal):
        # Exact text: DECIMAL(31) does not fit in a double.
        return str(value)
    if isinstance(value, (datetime.datetime, datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, datetime.timedelta):
        return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        raw = bytes(value)
        try:
            return raw.decode("utf-8")
        except UnicodeDecodeError:
            return "base64:" + base64.b64encode(raw).decode("ascii")
    if isinstance(value, uuid.UUID):
        return str(value)
    return str(value)


def _clean_error(error):
    """The driver's message, without the driver's noise around it."""
    text = str(error).strip()
    # ibm_db prefixes messages with "[IBM][CLI Driver][DB2/LINUXX8664] ".
    return text or error.__class__.__name__


# ---------------------------------------------------------------- connect

def _connect_luw(conn):
    try:
        import ibm_db_dbi  # noqa: WPS433 (imported late: only this driver needs it)
    except ImportError as error:
        raise BridgeError(
            "The ibm_db Python package is not installed in this Python "
            f"({sys.executable}). Install the ibm-dbt-db2 adapter in "
            "Settings > dbt Core, or pick a Python that has ibm_db in the "
            f"connection's settings. ({error})"
        )

    parts = [
        ("DATABASE", conn.get("database")),
        ("HOSTNAME", conn.get("host")),
        ("PORT", conn.get("port") or 50000),
        ("PROTOCOL", "TCPIP"),
        ("UID", conn.get("username")),
        ("PWD", conn.get("password")),
    ]
    if conn.get("ssl"):
        parts.append(("SECURITY", "SSL"))
        parts.append(("SSLServerCertificate", conn.get("sslServerCertificate")))
    if conn.get("schema"):
        parts.append(("CURRENTSCHEMA", str(conn["schema"]).upper()))
    extras = []
    for extra in str(conn.get("extraOptions") or "").split(";"):
        if "=" in extra:
            key, value = extra.split("=", 1)
            extras.append((key.strip(), value.strip()))
    # Give up on an unreachable server after 30 s, unless the user said.
    if not any(key.upper() == "CONNECTTIMEOUT" for key, _ in extras):
        extras.append(("ConnectTimeout", 30))
    parts.extend(extras)

    connection = ibm_db_dbi.connect(_conn_string(parts), "", "")
    connection.set_autocommit(True)
    return connection


def _connect_ibmi(conn):
    try:
        import pyodbc  # noqa: WPS433
    except ImportError as error:
        if "libodbc" in str(error):
            raise BridgeError(
                "pyodbc is installed but this computer has no ODBC driver "
                "manager (unixODBC). Install unixODBC and the IBM i Access "
                f"ODBC Driver from IBM. ({error})"
            )
        raise BridgeError(
            "The pyodbc Python package is not installed in this Python "
            f"({sys.executable}). Install the dbt-db2fori adapter in "
            "Settings > dbt Core, or pick a Python that has pyodbc in the "
            f"connection's settings. ({error})"
        )

    driver = conn.get("odbcDriver") or "IBM i Access ODBC Driver"
    parts = [
        ("DRIVER", "{" + driver + "}"),
        ("SYSTEM", conn.get("host")),
        ("UID", conn.get("username")),
        ("PWD", conn.get("password")),
        # SQL naming (schema.table), no commitment control, so DDL on
        # libraries that are not journaled works.
        ("NAM", 0),
        ("CMT", 0),
    ]
    if conn.get("database"):
        parts.append(("DATABASE", conn["database"]))
    if conn.get("schema"):
        parts.append(("DBQ", str(conn["schema"]).upper()))
    # The driver name is already braced.
    text = "".join(
        f"{key}={value if key == 'DRIVER' else _quote_value(value)};"
        for key, value in parts
        if value is not None and str(value) != ""
    )
    try:
        return pyodbc.connect(text, autocommit=True, timeout=30)
    except pyodbc.InterfaceError as error:
        if "IM002" in str(error):
            raise BridgeError(
                f'The ODBC driver "{driver}" is not installed on this '
                "computer. Install IBM i Access Client Solutions' ODBC "
                "driver, or enter the name of the driver you have."
            )
        raise


def connect(conn):
    if not conn.get("host"):
        raise BridgeError("Host is required")
    if conn.get("type") == "db2i":
        return _connect_ibmi(conn)
    if not conn.get("database"):
        raise BridgeError("Database is required")
    return _connect_luw(conn)


# ---------------------------------------------------------------- actions

def run_query(connection, sql, max_rows):
    cursor = connection.cursor()
    try:
        cursor.execute(sql)
        if cursor.description is None:
            count = cursor.rowcount if cursor.rowcount is not None else -1
            return {"fields": [], "rows": [], "rowCount": max(count, 0),
                    "truncated": False}

        names = [column[0] for column in cursor.description]
        rows = []
        truncated = False
        while True:
            batch = cursor.fetchmany(1000)
            if not batch:
                break
            for row in batch:
                if len(rows) >= max_rows:
                    truncated = True
                    break
                rows.append([_json_value(value) for value in row])
            if truncated:
                break
        return {"fields": names, "rows": rows, "rowCount": len(rows),
                "truncated": truncated}
    finally:
        try:
            cursor.close()
        except Exception:  # noqa: BLE001 (closing must not hide the answer)
            pass


def _fetch_all(connection, sql, params=()):
    cursor = connection.cursor()
    try:
        cursor.execute(sql, params) if params else cursor.execute(sql)
        return cursor.fetchall()
    finally:
        cursor.close()


def _in_list(names):
    return ", ".join("'" + name.replace("'", "''") + "'" for name in names)


def _schema_luw(connection, schemas):
    if schemas:
        where = f"c.TABSCHEMA IN ({_in_list(schemas)})"
    else:
        where = f"c.TABSCHEMA NOT IN ({_in_list(LUW_SYSTEM_SCHEMAS)})"
    sql = (
        "SELECT c.TABSCHEMA, c.TABNAME, c.COLNAME, c.TYPENAME, c.LENGTH,"
        " c.SCALE, c.COLNO, c.NULLS, c.KEYSEQ, t.TYPE"
        " FROM SYSCAT.COLUMNS c"
        " JOIN SYSCAT.TABLES t"
        "   ON t.TABSCHEMA = c.TABSCHEMA AND t.TABNAME = c.TABNAME"
        f" WHERE {where} AND t.TYPE IN ('T', 'V', 'S', 'G', 'N')"
        " ORDER BY c.TABSCHEMA, c.TABNAME, c.COLNO"
    )
    rows = _fetch_all(connection, sql)
    return [
        (schema, table, column, type_name, length, scale, position,
         nulls == "Y", keyseq is not None and int(keyseq) > 0,
         "VIEW" if kind == "V" else "TABLE")
        for (schema, table, column, type_name, length, scale, position, nulls,
             keyseq, kind) in rows
    ]


def _schema_zos(connection, schemas):
    if schemas:
        where = f"c.TBCREATOR IN ({_in_list(schemas)})"
    else:
        where = "c.TBCREATOR NOT LIKE 'SYS%'"
    sql = (
        "SELECT c.TBCREATOR, c.TBNAME, c.NAME, c.COLTYPE, c.LENGTH,"
        " c.SCALE, c.COLNO, c.NULLS, c.KEYSEQ, t.TYPE"
        " FROM SYSIBM.SYSCOLUMNS c"
        " JOIN SYSIBM.SYSTABLES t"
        "   ON t.CREATOR = c.TBCREATOR AND t.NAME = c.TBNAME"
        f" WHERE {where} AND t.TYPE IN ('T', 'V', 'M', 'G')"
        " ORDER BY c.TBCREATOR, c.TBNAME, c.COLNO"
    )
    rows = _fetch_all(connection, sql)
    return [
        (schema, table, column, str(type_name).strip(), length, scale,
         position, nulls == "Y", keyseq is not None and int(keyseq) > 0,
         "VIEW" if kind == "V" else "TABLE")
        for (schema, table, column, type_name, length, scale, position, nulls,
             keyseq, kind) in rows
    ]


def _schema_ibmi(connection, schemas):
    if schemas:
        where = f"c.TABLE_SCHEMA IN ({_in_list(schemas)})"
    else:
        # Q* and SYS* libraries belong to the operating system.
        where = ("c.TABLE_SCHEMA NOT LIKE 'Q%' AND c.TABLE_SCHEMA NOT LIKE 'SYS%'"
                 " AND c.TABLE_SCHEMA NOT LIKE '#%'")
    sql = (
        "SELECT c.TABLE_SCHEMA, c.TABLE_NAME, c.COLUMN_NAME, c.DATA_TYPE,"
        " c.LENGTH, c.NUMERIC_SCALE, c.ORDINAL_POSITION, c.IS_NULLABLE,"
        " CASE WHEN k.COLUMN_NAME IS NULL THEN 0 ELSE 1 END, t.TABLE_TYPE"
        " FROM QSYS2.SYSCOLUMNS c"
        " JOIN QSYS2.SYSTABLES t"
        "   ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME"
        " LEFT JOIN (SELECT kc.TABLE_SCHEMA, kc.TABLE_NAME, kc.COLUMN_NAME"
        "              FROM QSYS2.SYSKEYCST kc"
        "              JOIN QSYS2.SYSCST cs"
        "                ON cs.CONSTRAINT_SCHEMA = kc.CONSTRAINT_SCHEMA"
        "               AND cs.CONSTRAINT_NAME = kc.CONSTRAINT_NAME"
        "             WHERE cs.CONSTRAINT_TYPE = 'PRIMARY KEY') k"
        "   ON k.TABLE_SCHEMA = c.TABLE_SCHEMA AND k.TABLE_NAME = c.TABLE_NAME"
        "  AND k.COLUMN_NAME = c.COLUMN_NAME"
        f" WHERE {where} AND t.TABLE_TYPE IN ('T', 'P', 'V', 'L', 'M')"
        " ORDER BY c.TABLE_SCHEMA, c.TABLE_NAME, c.ORDINAL_POSITION"
    )
    rows = _fetch_all(connection, sql)
    return [
        (schema, table, column, type_name, length, scale, position,
         nullable in ("Y", "YES"), int(is_key) == 1,
         "VIEW" if kind == "V" else "TABLE")
        for (schema, table, column, type_name, length, scale, position,
             nullable, is_key, kind) in rows
    ]


def extract_schema(connection, conn):
    schemas = _split_names(conn.get("schemaFilter"))
    if conn.get("type") == "db2i":
        rows = _schema_ibmi(connection, schemas)
    else:
        try:
            rows = _schema_luw(connection, schemas)
        except Exception as luw_error:  # noqa: BLE001
            # Db2 for z/OS has no SYSCAT: read SYSIBM's catalog instead.
            try:
                rows = _schema_zos(connection, schemas)
            except Exception:  # noqa: BLE001
                raise luw_error

    tables = {}
    for (schema, table, column, type_name, length, scale, position, nullable,
         primary_key, kind) in rows:
        schema = str(schema).strip()
        table = str(table).strip()
        key = (schema, table)
        if key not in tables:
            tables[key] = {"name": table, "type": kind, "schema": schema,
                           "columns": []}
        tables[key]["columns"].append({
            "name": str(column).strip(),
            "typeName": str(type_name).strip(),
            "ordinalPosition": int(position or 0),
            "primaryKeySequenceId": 0,
            "columnDisplaySize": int(length or 0),
            "scale": int(scale or 0),
            "precision": int(length or 0),
            "columnProperties": [],
            "autoincrement": False,
            "primaryKey": bool(primary_key),
            "nullable": bool(nullable),
            "foreignKeys": [],
        })
    return list(tables.values())


TEST_SQL = {
    "db2": "SELECT 1 FROM SYSIBM.SYSDUMMY1",
    "db2i": "SELECT 1 FROM SYSIBM.SYSDUMMY1",
}


def handle(request):
    action = request.get("action")
    conn = request.get("conn") or {}
    if action not in ("test", "query", "schema"):
        raise BridgeError(f"Unknown action: {action}")

    connection = connect(conn)
    try:
        if action == "test":
            run_query(connection, TEST_SQL.get(conn.get("type"), TEST_SQL["db2"]), 1)
            return {"ok": True}
        if action == "query":
            max_rows = int(request.get("maxRows") or DEFAULT_MAX_ROWS)
            return {"ok": True, **run_query(connection, request.get("sql") or "", max_rows)}
        return {"ok": True, "tables": extract_schema(connection, conn)}
    finally:
        try:
            connection.close()
        except Exception:  # noqa: BLE001
            pass


def main():
    try:
        request = json.loads(sys.stdin.read() or "{}")
        answer = handle(request)
    except BridgeError as error:
        answer = {"ok": False, "error": str(error)}
    except Exception as error:  # noqa: BLE001 (every failure goes back as text)
        answer = {"ok": False, "error": _clean_error(error)}
    sys.stdout.write(json.dumps(answer))
    sys.stdout.flush()


if __name__ == "__main__":
    main()
