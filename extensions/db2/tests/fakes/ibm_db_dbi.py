"""A stand-in for ibm_db_dbi in the extension's tests, built on sqlite3.

The Db2 catalog tables the bridge reads (SYSCAT.COLUMNS, SYSCAT.TABLES)
and SYSIBM.SYSDUMMY1 exist as attached sqlite databases, so the bridge's
own SQL runs unchanged. A few statements are special:
  SELECT CURRENT_DSN  -> the connection string the bridge built
  SELECT TYPES        -> one row of Decimal, date, datetime and bytes
  SLEEP               -> waits 30 s (for the Stop test)
"""

import datetime
import decimal
import sqlite3
import time


class Error(Exception):
    pass


class _Cursor:
    def __init__(self, connection):
        self._connection = connection
        self._cursor = connection._db.cursor()
        self._special = None
        self.description = None
        self.rowcount = -1

    def execute(self, sql, params=()):
        text = sql.strip().upper()
        if text == "SLEEP":
            time.sleep(30)
        if text == "SELECT CURRENT_DSN":
            self.description = [("DSN",)]
            self._special = [(self._connection.dsn,)]
            return
        if text == "SELECT TYPES":
            self.description = [("AMOUNT",), ("DAY",), ("AT",), ("RAW",), ("TEXT",)]
            self._special = [(
                decimal.Decimal("12345678901234567890.12"),
                datetime.date(2026, 12, 15),
                datetime.datetime(2026, 12, 15, 1, 2, 3),
                b"\x00\xff",
                "Skopje",
            )]
            return
        try:
            self._cursor.execute(sql, params)
        except sqlite3.Error as error:
            raise Error(f"[IBM][CLI Driver][DB2/LINUXX8664] SQL0204N {error}")
        self.description = self._cursor.description
        self.rowcount = self._cursor.rowcount

    def fetchmany(self, size):
        if self._special is not None:
            rows, self._special = self._special, []
            return rows
        return self._cursor.fetchmany(size)

    def fetchall(self):
        if self._special is not None:
            rows, self._special = self._special, []
            return rows
        return self._cursor.fetchall()

    def close(self):
        self._cursor.close()


class _Connection:
    def __init__(self, dsn):
        self.dsn = dsn
        self.autocommit = False
        self._db = sqlite3.connect(":memory:", isolation_level=None)
        for schema in ("SYSCAT", "SYSIBM", "APP"):
            self._db.execute(f"ATTACH ':memory:' AS {schema}")
        self._db.executescript(
            """
            CREATE TABLE SYSIBM.SYSDUMMY1 (IBMREQD CHAR(1));
            INSERT INTO SYSIBM.SYSDUMMY1 VALUES ('Y');
            CREATE TABLE APP.ORDERS (ID INTEGER, AMOUNT DECIMAL(10,2));
            INSERT INTO APP.ORDERS VALUES (1, 10.5), (2, 20.25);
            CREATE TABLE SYSCAT.TABLES (TABSCHEMA, TABNAME, TYPE);
            CREATE TABLE SYSCAT.COLUMNS (TABSCHEMA, TABNAME, COLNAME, TYPENAME,
                                         LENGTH, SCALE, COLNO, NULLS, KEYSEQ);
            INSERT INTO SYSCAT.TABLES VALUES
              ('APP', 'ORDERS', 'T'), ('APP', 'BIG_ORDERS', 'V'),
              ('SYSIBM', 'SYSTABLES', 'T');
            INSERT INTO SYSCAT.COLUMNS VALUES
              ('APP', 'ORDERS', 'ID', 'INTEGER', 4, 0, 0, 'N', 1),
              ('APP', 'ORDERS', 'AMOUNT', 'DECIMAL', 10, 2, 1, 'Y', NULL),
              ('APP', 'BIG_ORDERS', 'ID', 'INTEGER', 4, 0, 0, 'Y', NULL),
              ('SYSIBM', 'SYSTABLES', 'NAME', 'VARCHAR', 128, 0, 0, 'N', NULL);
            """
        )

    def set_autocommit(self, value):
        self.autocommit = value

    def cursor(self):
        return _Cursor(self)

    def close(self):
        self._db.close()


def connect(dsn, user="", password=""):
    if "HOSTNAME=unreachable;" in dsn:
        raise Error(
            "[IBM][CLI Driver] SQL30081N A communication error has been detected."
        )
    return _Connection(dsn)
