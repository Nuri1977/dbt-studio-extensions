"""A stand-in for teradatasql in the extension's tests, built on sqlite3.

The data dictionary views the bridge reads (DBC.ColumnsV, DBC.TablesV,
DBC.IndicesV) exist as an attached sqlite database, so the bridge's own
SQL runs unchanged. A few statements are special:
  SELECT CURRENT_PARAMS -> the connection parameters, as JSON
  SELECT TYPES          -> one row of Decimal, date, datetime and bytes
  SLEEP                 -> waits 30 s (for the Stop test)
Like the real driver, it takes only string parameter values and refuses
unknown parameter names, with a Go-style multi-line message.
"""

import datetime
import decimal
import json
import sqlite3
import time

KNOWN = {
    "host", "dbs_port", "user", "password", "database", "logmech", "tmode",
    "sslmode", "sslca", "encryptdata", "connect_timeout", "logon_timeout",
    "charset", "account",
}


class Error(Exception):
    pass


class OperationalError(Error):
    pass


def _driver_error(number, text, cause=None):
    message = (f"[Version 20.0.0.76] [Session 0] [Teradata SQL Driver] "
               f"[Error {number}] {text}\n at gosqldriver/teradatasql.formatError ErrorUtil.go:84")
    if cause:
        message += f"\nCaused by {cause}"
    return OperationalError(message)


class _Cursor:
    def __init__(self, connection):
        self._connection = connection
        self._cursor = connection._db.cursor()
        self._special = None
        self.description = None
        self.rowcount = -1

    def execute(self, sql, params=None):
        text = sql.strip().upper()
        if text == "SLEEP":
            time.sleep(30)
        if text == "SELECT CURRENT_PARAMS":
            self.description = [("PARAMS",)]
            self._special = [(json.dumps(self._connection.params, sort_keys=True),)]
            return
        if text == "SELECT TYPES":
            self.description = [("AMOUNT",), ("DAY",), ("AT",), ("RAW",), ("TEXT",)]
            self._special = [(
                decimal.Decimal("12345678901234567890123456789.12"),
                datetime.date(2026, 12, 15),
                datetime.datetime(2026, 12, 15, 1, 2, 3),
                b"\x00\xff",
                "Skopje",
            )]
            return
        try:
            self._cursor.execute(sql)
        except sqlite3.Error as error:
            raise OperationalError(
                "[Version 20.0.0.76] [Session 1001] [Teradata Database] "
                f"[Error 3807] Object does not exist. {error}\n"
                " at gosqldriver/teradatasql.(*teradataConnection).processErrorParcel")
        self.description = self._cursor.description
        self.rowcount = self._cursor.rowcount

    def fetchmany(self, size=None):
        if self._special is not None:
            rows, self._special = self._special, []
            return rows
        return self._cursor.fetchmany(size or 1)

    def fetchall(self):
        if self._special is not None:
            rows, self._special = self._special, []
            return rows
        return self._cursor.fetchall()

    def close(self):
        self._cursor.close()


class TeradataConnection:
    def __init__(self, sConnectParams=None, **kwargs):
        params = dict(json.loads(sConnectParams) if sConnectParams else {})
        params.update(kwargs)
        for key, value in params.items():
            if key not in KNOWN:
                raise _driver_error(169, "Unable to parse JSON connection parameters",
                                    f'json: unknown field "{key}"')
            if not isinstance(value, str):
                raise _driver_error(169, "Unable to parse JSON connection parameters",
                                    f"json: cannot unmarshal number into {key} of type string")
        if params.get("host") == "unreachable.example.com":
            raise _driver_error(444, "[SQLState 08001] Failed to connect to unreachable.example.com")
        if params.get("password") == "wrong":
            raise OperationalError(
                "[Version 20.0.0.76] [Session 0] [Teradata Database] [Error 8017] "
                "The UserId, Password or Account is invalid.\n at gosqldriver/teradatasql.x")
        self.params = params
        self._db = sqlite3.connect(":memory:", isolation_level=None)
        self._db.execute("ATTACH ':memory:' AS DBC")
        self._db.execute("ATTACH ':memory:' AS sales")
        self._db.executescript(
            """
            CREATE TABLE DBC.TablesV (DatabaseName TEXT, TableName TEXT, TableKind TEXT);
            CREATE TABLE DBC.ColumnsV (DatabaseName TEXT, TableName TEXT, ColumnName TEXT,
              ColumnType TEXT, ColumnLength INTEGER, DecimalTotalDigits INTEGER,
              DecimalFractionalDigits INTEGER, ColumnId INTEGER, Nullable TEXT);
            CREATE TABLE DBC.IndicesV (DatabaseName TEXT, TableName TEXT, ColumnName TEXT,
              IndexType TEXT, ColumnPosition INTEGER);
            INSERT INTO DBC.TablesV VALUES
              ('sales', 'orders', 'T'), ('sales', 'big_orders', 'V'),
              ('sales', 'staging', 'O'), ('DBC', 'TablesV', 'V'),
              ('sales', 'my_macro', 'M');
            INSERT INTO DBC.ColumnsV VALUES
              ('sales', 'orders', 'id', 'I ', 4, NULL, NULL, 1025, 'N'),
              ('sales', 'orders', 'amount', 'D ', 8, 18, 2, 1026, 'Y'),
              ('sales', 'orders', 'note', 'CV', 200, NULL, NULL, 1027, 'Y'),
              ('sales', 'orders', 'ordered_at', 'TS', 26, NULL, NULL, 1028, 'Y'),
              ('sales', 'big_orders', 'id', NULL, NULL, NULL, NULL, 1025, 'Y'),
              ('sales', 'staging', 'payload', 'JN', 16000, NULL, NULL, 1025, 'Y'),
              ('DBC', 'TablesV', 'TableName', 'CV', 128, NULL, NULL, 1025, 'N'),
              ('sales', 'my_macro', 'x', 'I ', 4, NULL, NULL, 1025, 'Y');
            INSERT INTO DBC.IndicesV VALUES
              ('sales', 'orders', 'id', 'K', 1),
              ('sales', 'orders', 'note', 'S', 1);
            CREATE TABLE sales.orders (id INTEGER, amount NUMERIC, note TEXT);
            INSERT INTO sales.orders VALUES (1, 10.5, 'first'), (2, 20, 'second');
            """
        )

    def cursor(self):
        return _Cursor(self)

    def close(self):
        self._db.close()


connect = TeradataConnection
