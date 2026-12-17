"""A stand-in for the opteryx package, for the extension's unit tests.

It keeps the parts of opteryx's API that the bridge uses (register_store,
connect().cursor(), the file and sample connectors) and answers a few fixed
statements, reading CSV files with the csv module. It is not an SQL engine.
"""

import csv
import datetime
import decimal
import re
import time

__version__ = "0.0.0-fake"

_STORES = {}

SAMPLES = {
    "$planets": (["id", "name"], ["INTEGER", "VARCHAR"], [(1, "Mercury"), (3, "Earth")]),
    "$satellites": (["id", "planetId", "name"], ["INTEGER", "INTEGER", "VARCHAR"], [(1, 3, "Moon")]),
    "$astronauts": (["name", "year"], ["VARCHAR", "INTEGER"], [("Yuri", 1961)]),
    "$missions": (["Company", "Price"], ["VARCHAR", "DOUBLE"], [("RVSN", 1.5)]),
}


class _Kind:
    def __init__(self, value):
        self.value = value


def register_store(prefix, connector, *, remove_prefix=False, **kwargs):
    _STORES[prefix.lower()] = connector


def _relation(name):
    """Columns, types and rows of a relation, through the registered stores,
    as opteryx would find them (longest prefix first)."""
    name = name.replace("`", "")
    lowered = name.lower()
    for prefix in sorted(_STORES, key=len, reverse=True):
        if lowered == prefix or lowered.startswith(prefix + "."):
            source = _STORES[prefix](dataset=name).source()
            break
    else:
        if name in SAMPLES:
            source = SAMPLES[name]
        else:
            from opteryx.exceptions import DatasetNotFoundError

            raise DatasetNotFoundError(dataset=name, connector="LOCAL")
    return source


class Cursor:
    def __init__(self):
        self.description = None
        self.rowcount = -1
        self._rows = []

    def execute(self, sql):
        text = " ".join(str(sql).split())
        upper = text.upper()
        if upper == "SELECT 1":
            self._answer(["1"], ["INTEGER"], [(1,)])
        elif upper == "SLEEP":
            time.sleep(60)
        elif upper == "SELECT TYPES":
            self._answer(
                ["big", "amount", "day", "at", "raw", "text", "nan", "tags", "nested"],
                ["INTEGER", "DECIMAL", "DATE", "TIMESTAMP", "BLOB", "BLOB", "DOUBLE", "ARRAY", "STRUCT"],
                [(9007199254740993, decimal.Decimal("12.50"), datetime.date(2026, 12, 15),
                  datetime.datetime(2026, 12, 15, 1, 2, 3), b"\x00\xff", "Skopje".encode(),
                  float("nan"), ["a", "b"], {"k": 1})],
            )
        elif upper == "SELECT PRINTS":
            print("noise from a library")
            self._answer(["x"], ["INTEGER"], [(1,)])
        elif upper == "SELECT MANY":
            self._answer(["n"], ["INTEGER"], [(i,) for i in range(2500)])
        elif upper == "SHOW MANY":
            self._answer(["n"], ["INTEGER"], [(i,) for i in range(2500)])
        elif upper == "EXPLAIN NOTHING":
            self._answer([], [], [])
        else:
            match = re.match(r"^SELECT \* FROM (.+?)( LIMIT 0)?$", text, re.IGNORECASE)
            if not match:
                raise ValueError(f"The fake opteryx cannot run: {text}")
            names, types, rows = _relation(match.group(1))
            self._answer(names, types, [] if match.group(2) else rows)

    def _answer(self, names, types, rows):
        self.description = [(name, _Kind(kind), None, None, None, None, True) for name, kind in zip(names, types)] or None
        self._rows = list(rows)
        self.rowcount = len(self._rows)

    def fetchmany(self, size):
        batch, self._rows = self._rows[:size], self._rows[size:]
        return batch

    def close(self):
        pass


class Connection:
    def cursor(self):
        return Cursor()


def connect(*args, **kwargs):
    return Connection()


def read_csv(path):
    with open(path, newline="", encoding="utf-8") as handle:
        rows = list(csv.reader(handle))
    names = rows[0]
    data = [tuple(int(v) if v.lstrip("-").isdigit() else v for v in row) for row in rows[1:]]
    return names, ["VARCHAR"] * len(names), data
