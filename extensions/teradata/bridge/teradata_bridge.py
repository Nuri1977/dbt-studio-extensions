"""Talks to Teradata Vantage for the Teradata extension of Rosetta DBT Studio.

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

Driver: teradatasql, Teradata's Python driver. It comes with the
dbt-teradata adapter, and its wheel carries the driver library for every
platform, so there is nothing to compile.
"""

import base64
import datetime
import decimal
import json
import sys
import uuid

DEFAULT_MAX_ROWS = 100000
DEFAULT_PORT = 1025

LOGMECHS = ("TD2", "LDAP")
TMODES = ("ANSI", "TERA")
SSLMODES = ("DISABLE", "ALLOW", "PREFER", "REQUIRE", "VERIFY-CA", "VERIFY-FULL")

# Databases Teradata keeps its own dictionary, functions and tools in.
SYSTEM_DATABASES = (
    "All", "console", "Crashdumps", "DBC", "dbcmngr", "Default", "EXTUSER",
    "External_AP", "GLOBAL_FUNCTIONS", "LockLogShredder", "PUBLIC", "SQLJ",
    "SysAdmin", "SYSBAR", "SYSJDBC", "SYSLIB", "SYSSPATIAL", "SystemFe",
    "SYSUDTLIB", "SYSUIF", "Sys_Calendar", "TDBCMgmt", "TDMaps", "TDPUSER",
    "TDQCD", "TDStats", "TD_ANALYTICS_DB", "TD_SERVER_DB", "TD_SYSFNLIB",
    "TD_SYSGPL", "TD_SYSXML", "TDaaS_BAR", "TDaaS_DB", "TDaaS_Maint",
    "TDaaS_Monitor", "TDaaS_Support", "TDaaS_TDBCMgmt1", "TDaaS_TDBCMgmt2",
    "tdwm", "val",
)

# DBC.ColumnsV.ColumnType codes and the type names they stand for.
COLUMN_TYPES = {
    "A1": "ARRAY", "AN": "ARRAY", "AT": "TIME", "BF": "BYTE", "BO": "BLOB",
    "BV": "VARBYTE", "CF": "CHAR", "CO": "CLOB", "CV": "VARCHAR",
    "D": "DECIMAL", "DA": "DATE", "DH": "INTERVAL DAY TO HOUR",
    "DM": "INTERVAL DAY TO MINUTE", "DS": "INTERVAL DAY TO SECOND",
    "DT": "DATASET", "DY": "INTERVAL DAY", "F": "FLOAT", "GF": "GRAPHIC",
    "GV": "VARGRAPHIC", "HM": "INTERVAL HOUR TO MINUTE",
    "HR": "INTERVAL HOUR", "HS": "INTERVAL HOUR TO SECOND", "I": "INTEGER",
    "I1": "BYTEINT", "I2": "SMALLINT", "I8": "BIGINT", "JN": "JSON",
    "MI": "INTERVAL MINUTE", "MO": "INTERVAL MONTH",
    "MS": "INTERVAL MINUTE TO SECOND", "N": "NUMBER",
    "PD": "PERIOD(DATE)", "PM": "PERIOD(TIMESTAMP WITH TIME ZONE)",
    "PS": "PERIOD(TIMESTAMP)", "PT": "PERIOD(TIME)",
    "PZ": "PERIOD(TIME WITH TIME ZONE)", "SC": "INTERVAL SECOND",
    "SZ": "TIMESTAMP WITH TIME ZONE", "TS": "TIMESTAMP",
    "TZ": "TIME WITH TIME ZONE", "UT": "UDT", "XM": "XML",
    "YM": "INTERVAL YEAR TO MONTH", "YR": "INTERVAL YEAR",
    "++": "TD_ANYTYPE",
}


class BridgeError(Exception):
    """An error with a message meant for the user."""


# ---------------------------------------------------------------- helpers

def _split_names(text):
    if not text:
        return []
    return [name.strip() for name in str(text).split(",") if name.strip()]


def _choice(value, allowed, fallback):
    text = str(value or "").strip().upper()
    return text if text in allowed else fallback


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
        # Exact text: DECIMAL(38) does not fit in a double.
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
    """The first line of the driver's message: the rest is a Go stack trace."""
    text = str(error).strip()
    if not text:
        return error.__class__.__name__
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    # "[Version 20.0.0.76] [Session 123] [Teradata Database] [Error 3807] ..."
    message = lines[0]
    # The driver's own cause, where it gives one, says what was wrong.
    causes = [line for line in lines[1:] if line.startswith("Caused by ")]
    if causes:
        message += " (" + causes[-1][len("Caused by "):] + ")"
    return message


# ---------------------------------------------------------------- connect

def connection_params(conn):
    """The teradatasql connection parameters. The driver takes every value
    as a string."""
    params = {
        "host": str(conn.get("host") or ""),
        "dbs_port": str(int(conn.get("port") or DEFAULT_PORT)),
        "logmech": _choice(conn.get("logmech"), LOGMECHS, "TD2"),
        "tmode": _choice(conn.get("tmode"), TMODES, "ANSI"),
        "sslmode": _choice(conn.get("sslmode"), SSLMODES, "PREFER"),
        # Give up on an unreachable server; the user can raise these.
        "connect_timeout": "30000",
        "logon_timeout": "60",
    }
    if conn.get("username"):
        params["user"] = str(conn["username"])
    if conn.get("password"):
        params["password"] = str(conn["password"])
    if conn.get("database"):
        params["database"] = str(conn["database"])
    if conn.get("sslca"):
        params["sslca"] = str(conn["sslca"])
    if conn.get("encryptdata") in (True, "true", "True"):
        params["encryptdata"] = "true"
    for extra in str(conn.get("extraOptions") or "").split(";"):
        if "=" in extra:
            key, value = extra.split("=", 1)
            key = key.strip().lower()
            if key:
                params[key] = value.strip()
    return params


def connect(conn):
    if not conn.get("host"):
        raise BridgeError("Host is required")
    try:
        import teradatasql  # noqa: WPS433 (imported late: a clear message if missing)
    except ImportError as error:
        raise BridgeError(
            "The teradatasql Python package is not installed in this Python "
            f"({sys.executable}). Install the dbt-teradata adapter in "
            "Settings > dbt Core, or pick a Python that has teradatasql in "
            f"the connection's settings. ({error})"
        )
    params = connection_params(conn)
    connection = teradatasql.connect(None, **params)
    return connection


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


def _fetch_all(connection, sql):
    cursor = connection.cursor()
    try:
        cursor.execute(sql)
        return cursor.fetchall()
    finally:
        cursor.close()


def _in_list(names):
    return ", ".join("'" + name.replace("'", "''") + "'" for name in names)


def _type_name(code, length, digits, scale):
    code = str(code or "").strip()
    name = COLUMN_TYPES.get(code, code or "UNKNOWN")
    if code in ("CF", "CV", "BF", "BV", "GF", "GV") and length:
        return f"{name}({int(length)})"
    if code == "D" and digits:
        return f"DECIMAL({int(digits)},{int(scale or 0)})"
    return name


def schema_sql(schemas):
    """The query the Data tree is read with: every column of every table
    and view, with the primary key's columns marked."""
    if schemas:
        where = f"c.DatabaseName IN ({_in_list(schemas)})"
    else:
        where = f"c.DatabaseName NOT IN ({_in_list(SYSTEM_DATABASES)})"
    return (
        "SELECT c.DatabaseName, c.TableName, c.ColumnName, c.ColumnType,"
        " c.ColumnLength, c.DecimalTotalDigits, c.DecimalFractionalDigits,"
        " c.ColumnId, c.Nullable, t.TableKind,"
        " CASE WHEN k.ColumnName IS NULL THEN 0 ELSE 1 END"
        " FROM DBC.ColumnsV c"
        " JOIN DBC.TablesV t"
        "   ON t.DatabaseName = c.DatabaseName AND t.TableName = c.TableName"
        " LEFT JOIN (SELECT DISTINCT DatabaseName, TableName, ColumnName"
        "              FROM DBC.IndicesV WHERE IndexType = 'K') k"
        "   ON k.DatabaseName = c.DatabaseName AND k.TableName = c.TableName"
        "  AND k.ColumnName = c.ColumnName"
        f" WHERE {where} AND t.TableKind IN ('T', 'O', 'V', 'Q')"
        " ORDER BY c.DatabaseName, c.TableName, c.ColumnId"
    )


def extract_schema(connection, conn):
    rows = _fetch_all(connection, schema_sql(_split_names(conn.get("schemaFilter"))))
    tables = {}
    for (database, table, column, code, length, digits, scale, _column_id,
         nullable, kind, is_key) in rows:
        database = str(database).strip()
        table = str(table).strip()
        key = (database, table)
        if key not in tables:
            tables[key] = {"name": table,
                           "type": "VIEW" if str(kind).strip() == "V" else "TABLE",
                           "schema": database, "columns": []}
        columns = tables[key]["columns"]
        columns.append({
            "name": str(column).strip(),
            # A view's columns have no type in DBC.ColumnsV.
            "typeName": _type_name(code, length, digits, scale),
            "ordinalPosition": len(columns) + 1,
            "primaryKeySequenceId": 0,
            "columnDisplaySize": int(length or 0),
            "scale": int(scale or 0),
            "precision": int(digits or length or 0),
            "columnProperties": [],
            "autoincrement": False,
            "primaryKey": int(is_key or 0) == 1,
            "nullable": str(nullable or "Y").strip().upper() != "N",
            "foreignKeys": [],
        })
    return list(tables.values())


def handle(request):
    action = request.get("action")
    conn = request.get("conn") or {}
    if action not in ("test", "query", "schema"):
        raise BridgeError(f"Unknown action: {action}")

    connection = connect(conn)
    try:
        if action == "test":
            run_query(connection, "SELECT 1", 1)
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
