"""Runs SQL with Opteryx for the Opteryx extension of Rosetta DBT Studio.

Opteryx is an SQL engine that runs inside a Python process and reads files
where they are. The extension's main half starts this script with a Python
that has the `opteryx` package, writes one JSON request to its stdin and
reads one JSON answer from its stdout. One process per request: Stop kills
the process.

Request:
    {"action": "test" | "query" | "schema",
     "conn": {"dataPath": "/folder/with/files", "schemaName": "data",
              "showSamples": true, ...},
     "sql": "...",            # for "query"
     "maxRows": 100000}       # optional, for "query"

Answer:
    {"ok": true, ...} or {"ok": false, "error": "message"}

What a query can read:
    - every data file in the data folder (and its subfolders), by a
      registered name: `customers` or `data.customers` for customers.parquet
      (the schema name is the connection's `schemaName`, `data` by default);
    - the same files by their path in the folder: `'customers.parquet'`,
      `'sales/2026.csv'`, `'logs/*.jsonl'`;
    - Opteryx's sample datasets: `$planets`, `$satellites`, `$astronauts`,
      `$missions`, also as `samples.$planets`.
"""

import base64
import contextlib
import datetime
import decimal
import io
import json
import os
import re
import sys
import uuid

DEFAULT_MAX_ROWS = 100000
DEFAULT_SCHEMA = "data"
SAMPLES_SCHEMA = "samples"
SAMPLE_DATASETS = ("$planets", "$satellites", "$astronauts", "$missions")
# A folder can hold a lot: the Data tree stops here.
MAX_FILES = 1000
MAX_DEPTH = 4
# Used when opteryx does not say which extensions it reads.
FALLBACK_EXTENSIONS = (".parquet", ".csv", ".tsv", ".psv", ".jsonl", ".avro",
                       ".arrow", ".ipc", ".orc", ".zstd", ".lzma", ".xlsx",
                       ".vortex")
MAX_SAFE_INTEGER = 2 ** 53 - 1


class BridgeError(Exception):
    """An error with a message meant for the user."""


# ---------------------------------------------------------------- values

def _json_value(value):
    """A cell as something JSON can carry, without losing precision."""
    if value is None or isinstance(value, (bool, str)):
        return value
    if isinstance(value, int):
        # JSON numbers become JavaScript doubles: past 2^53 a 64-bit integer
        # would come back rounded (9007199254740993 as ...992), so those go
        # as exact text.
        return value if -MAX_SAFE_INTEGER <= value <= MAX_SAFE_INTEGER else str(value)
    if isinstance(value, float):
        return value if value == value and value not in (float("inf"), float("-inf")) else str(value)
    if isinstance(value, decimal.Decimal):
        return str(value)
    if isinstance(value, (datetime.datetime, datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, datetime.timedelta):
        return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        # Opteryx reads JSON strings as BLOB: most are plain UTF-8 text.
        raw = bytes(value)
        try:
            return raw.decode("utf-8")
        except UnicodeDecodeError:
            return "base64:" + base64.b64encode(raw).decode("ascii")
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, dict):
        return {str(key): _json_value(item) for key, item in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_json_value(item) for item in value]
    if hasattr(value, "tolist"):  # numpy arrays and scalars
        return _json_value(value.tolist())
    if hasattr(value, "item"):
        return _json_value(value.item())
    return str(value)


def _type_name(kind):
    """An Opteryx (orso) type as text: INTEGER, VARCHAR, ARRAY..."""
    value = getattr(kind, "value", kind)
    return str(value) if value is not None else "UNKNOWN"


def _clean_error(error):
    text = str(error).strip()
    return text or error.__class__.__name__


# ---------------------------------------------------------------- folder

def _data_extensions():
    try:
        from opteryx.utils.file_decoders import DATA_EXTENSIONS  # noqa: WPS433

        return tuple(sorted(DATA_EXTENSIONS))
    except Exception:  # noqa: BLE001 (an older or newer opteryx)
        return FALLBACK_EXTENSIONS


def _schema_name(conn):
    name = str(conn.get("schemaName") or "").strip() or DEFAULT_SCHEMA
    if not re.match(r"^[A-Za-z_][A-Za-z0-9_]*$", name):
        raise BridgeError(
            "The schema name must be letters, digits and underscores, "
            f"starting with a letter (not {name!r})."
        )
    if name.lower() == SAMPLES_SCHEMA:
        raise BridgeError(f'The schema name "{SAMPLES_SCHEMA}" is kept for the sample datasets.')
    return name


def _table_name(relative):
    """customers.parquet -> customers; sales/2026 q1.csv -> sales_2026_q1."""
    stem = relative
    for _ in range(2):  # orders.jsonl.zstd -> orders
        base, ext = os.path.splitext(stem)
        if not ext:
            break
        stem = base
    name = re.sub(r"[^A-Za-z0-9_]+", "_", stem.replace(os.sep, "/").replace("/", "_")).strip("_")
    if not name:
        name = "file"
    if name[0].isdigit():
        name = "t_" + name
    return name


def scan_folder(folder, extensions=None):
    """The data files under `folder`: [(table name, path relative to it)].

    Hidden files and folders are left out. Names are unique: a second file
    with the same name gets its extension added (orders_csv).
    """
    extensions = tuple(ext.lower() for ext in (extensions or _data_extensions()))
    found = []
    folder = os.path.abspath(folder)
    for root, dirs, files in os.walk(folder):
        depth = os.path.relpath(root, folder).count(os.sep) + (0 if root == folder else 1)
        dirs[:] = sorted(d for d in dirs if not d.startswith(".") and depth < MAX_DEPTH)
        for name in sorted(files):
            if name.startswith(".") or not name.lower().endswith(extensions):
                continue
            found.append(os.path.relpath(os.path.join(root, name), folder).replace(os.sep, "/"))
            if len(found) >= MAX_FILES:
                break
        if len(found) >= MAX_FILES:
            break

    tables = []
    taken = set()
    for relative in found:
        name = _table_name(relative)
        if name.lower() in taken:
            ext = os.path.splitext(relative)[1].lstrip(".").lower()
            name = f"{name}_{ext}"
            counter = 2
            while name.lower() in taken:
                name = f"{_table_name(relative)}_{ext}{counter}"
                counter += 1
        taken.add(name.lower())
        tables.append((name, relative))
    return tables


# ---------------------------------------------------------------- opteryx

def _import_opteryx():
    try:
        import opteryx  # noqa: WPS433 (imported late, for the clear error)
    except ImportError as error:
        raise BridgeError(
            "The opteryx Python package is not installed in this Python "
            f"({sys.executable}). Run `{sys.executable} -m pip install opteryx`, "
            "or set the connection's Python executable to one that has it. "
            f"({error})"
        )
    return opteryx


def open_folder(conn):
    """Checks the folder, makes it the current one, registers its files.

    Returns (opteryx module, schema name, [(table name, relative path)]).
    """
    folder = str(conn.get("dataPath") or "").strip()
    if not folder:
        raise BridgeError("Data folder is required")
    folder = os.path.expanduser(folder)
    if not os.path.isdir(folder):
        raise BridgeError(f"The data folder {folder} does not exist or is not a folder.")
    schema = _schema_name(conn)
    opteryx = _import_opteryx()
    # Opteryx reads files by paths relative to the current folder, and
    # refuses absolute ones.
    os.chdir(folder)
    tables = scan_folder(".")
    _register(opteryx, schema, tables, bool(conn.get("showSamples", True)))
    return opteryx, schema, tables


def _register(opteryx, schema, tables, samples):
    """Makes `name` and `schema.name` read their file.

    A registered name is a prefix to Opteryx: `customers` also catches
    `'customers.parquet'` (a path), which then goes on as a path.
    """
    from opteryx.connectors.file_connector import FileConnector  # noqa: WPS433
    from opteryx.exceptions import DatasetNotFoundError  # noqa: WPS433

    by_name = {name.lower(): relative for name, relative in tables}
    qualified = schema.lower() + "."

    def resolve(dataset):
        text = str(dataset)
        lowered = text.lower()
        if lowered.startswith(qualified) and lowered[len(qualified):] in by_name:
            return by_name[lowered[len(qualified):]]
        if lowered in by_name:
            return by_name[lowered]
        if os.path.isfile(text) or any(ch in text for ch in "*?["):
            return text
        raise DatasetNotFoundError(dataset=text, connector="FILE")

    class FolderConnector(FileConnector):
        """A file of the data folder, by its registered name or its path."""

        def __init__(self, *args, dataset=None, **kwargs):
            kwargs.pop("prefix", None)
            kwargs.pop("remove_prefix", None)
            super().__init__(*args, dataset=resolve(dataset), **kwargs)

    opteryx.register_store(schema, FolderConnector)
    for name, _relative in tables:
        if name.lower() not in (schema.lower(), SAMPLES_SCHEMA):
            opteryx.register_store(name, FolderConnector)

    if samples:
        from opteryx.connectors.virtual_data import SampleDataConnector  # noqa: WPS433

        class SamplesConnector(SampleDataConnector):
            """`samples.$planets` is `$planets`."""

            def __init__(self, *args, dataset=None, **kwargs):
                kwargs.pop("prefix", None)
                kwargs.pop("remove_prefix", None)
                text = str(dataset)
                if text.lower().startswith(SAMPLES_SCHEMA + "."):
                    text = text[len(SAMPLES_SCHEMA) + 1:]
                super().__init__(*args, dataset=text, **kwargs)

        opteryx.register_store(SAMPLES_SCHEMA, SamplesConnector)


# ---------------------------------------------------------------- actions

def run_query(opteryx, sql, max_rows):
    if not str(sql or "").strip():
        raise BridgeError("The statement is empty")
    cursor = opteryx.connect().cursor()
    try:
        cursor.execute(sql)
        description = cursor.description
        if not description:
            count = getattr(cursor, "rowcount", -1)
            return {"fields": [], "types": [], "rows": [],
                    "rowCount": max(count if isinstance(count, int) else 0, 0),
                    "truncated": False}
        names = [column[0] for column in description]
        types = [_type_name(column[1]) for column in description]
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
                rows.append([_json_value(value) for value in tuple(row)])
            if truncated:
                break
        return {"fields": names, "types": types, "rows": rows,
                "rowCount": len(rows), "truncated": truncated}
    finally:
        with contextlib.suppress(Exception):
            cursor.close()


def _columns_of(opteryx, relation):
    """The columns of one relation, from a query that reads no rows."""
    cursor = opteryx.connect().cursor()
    try:
        cursor.execute(f"SELECT * FROM {relation} LIMIT 0")
        return [
            {
                "name": str(column[0]),
                "typeName": _type_name(column[1]),
                "ordinalPosition": position,
                "primaryKeySequenceId": 0,
                "columnDisplaySize": 0,
                "scale": 0,
                "precision": 0,
                "columnProperties": [],
                "autoincrement": False,
                "primaryKey": False,
                "nullable": True,
                "foreignKeys": [],
            }
            for position, column in enumerate(cursor.description or [], start=1)
        ]
    finally:
        with contextlib.suppress(Exception):
            cursor.close()


def extract_schema(opteryx, schema, tables, conn):
    """The Data tree: the folder's files as tables of `schema`, the sample
    datasets as tables of `samples`. A file Opteryx cannot read is listed
    without columns (the error goes to the log)."""
    result = []
    for name, relative in tables:
        try:
            columns = _columns_of(opteryx, f"{schema}.{name}")
        except Exception as error:  # noqa: BLE001
            sys.stderr.write(f"{relative}: {_clean_error(error)}\n")
            columns = []
        result.append({"name": name, "type": "TABLE", "schema": schema,
                       "path": relative, "columns": columns})
    if conn.get("showSamples", True):
        for dataset in SAMPLE_DATASETS:
            try:
                columns = _columns_of(opteryx, dataset)
            except Exception as error:  # noqa: BLE001
                sys.stderr.write(f"{dataset}: {_clean_error(error)}\n")
                continue
            result.append({"name": dataset, "type": "TABLE",
                           "schema": SAMPLES_SCHEMA, "columns": columns})
    return result


def handle(request):
    action = request.get("action")
    conn = request.get("conn") or {}
    if action not in ("test", "query", "schema"):
        raise BridgeError(f"Unknown action: {action}")

    opteryx, schema, tables = open_folder(conn)
    if action == "test":
        run_query(opteryx, "SELECT 1", 1)
        return {"ok": True, "version": getattr(opteryx, "__version__", ""),
                "files": len(tables)}
    if action == "query":
        max_rows = int(request.get("maxRows") or DEFAULT_MAX_ROWS)
        return {"ok": True, **run_query(opteryx, request.get("sql") or "", max_rows)}
    return {"ok": True, "tables": extract_schema(opteryx, schema, tables, conn)}


def main():
    out = sys.stdout
    # Anything a library prints must not get into the JSON answer.
    sys.stdout = io.StringIO()
    try:
        request = json.loads(sys.stdin.read() or "{}")
        answer = handle(request)
    except BridgeError as error:
        answer = {"ok": False, "error": str(error)}
    except Exception as error:  # noqa: BLE001 (every failure goes back as text)
        answer = {"ok": False, "error": _clean_error(error)}
    finally:
        printed = sys.stdout.getvalue()
        sys.stdout = out
        if printed.strip():
            sys.stderr.write(printed)
    out.write(json.dumps(answer))
    out.flush()
    sys.stderr.flush()
    # Opteryx may leave reader threads behind: end the process now that the
    # answer is out, so it never waits on them.
    os._exit(0)


if __name__ == "__main__":
    main()
