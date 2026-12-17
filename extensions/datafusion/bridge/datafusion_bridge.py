"""Runs Apache DataFusion for the DataFusion extension of Rosetta DBT Studio.

DataFusion is a query engine that runs inside a process, not a server. The
extension's main half starts this script with a Python that has the
`datafusion` package (PyPI), writes one JSON request to its stdin and reads
one JSON answer from its stdout. Each request builds a fresh DataFusion
session over the connection's data folder: every data file (Parquet, CSV,
TSV, JSON lines, Arrow IPC, Avro) becomes a table named after the file, and
every subfolder of data files becomes one table (or, if the connection says
so, a schema). One process per request: Stop kills the process.

Request:
    {"action": "test" | "query" | "schema" | "files",
     "conn": {...the saved connection...},
     "sql": "...",            # for "query"
     "maxRows": 100000}       # optional, for "query"

Answer:
    {"ok": true, ...} or {"ok": false, "error": "message"}
"""

import datetime
import decimal
import json
import os
import re
import sys
import uuid

DEFAULT_MAX_ROWS = 100000
MAX_SAFE_INTEGER = 2 ** 53 - 1
DEFAULT_SCHEMA = "public"

# File endings DataFusion reads, and the format each one is.
FORMATS = {
    ".parquet": "parquet",
    ".parq": "parquet",
    ".csv": "csv",
    ".tsv": "tsv",
    ".json": "json",
    ".jsonl": "json",
    ".ndjson": "json",
    ".arrow": "arrow",
    ".ipc": "arrow",
    ".feather": "arrow",
    ".avro": "avro",
}

# Studio wraps a notebook cell like this to cap its rows.
ROW_CAP_WRAPPER = re.compile(r"^SELECT \* FROM \(\n([\s\S]*)\n\) AS rs_result LIMIT (\d+)$")


class BridgeError(Exception):
    """An error with a message meant for the user."""


# ------------------------------------------------------------ data files

def _format_of(file_name):
    lower = file_name.lower()
    for ending, kind in FORMATS.items():
        if lower.endswith(ending):
            return kind, file_name[: -len(ending)]
    return None, None


def _skip(name):
    # Hidden files, Spark's _SUCCESS and _delta_log, editors' backups.
    return name.startswith(".") or name.startswith("_") or name.endswith("~")


def table_name(text):
    """A file's name as a table name that needs no quotes in SQL."""
    name = re.sub(r"[^a-z0-9_]+", "_", str(text).strip().lower()).strip("_")
    if not name:
        name = "table"
    if name[0].isdigit():
        name = "t_" + name
    return name


def _partition_columns(folder):
    """Hive-style partition folders (day=2026-06-01/...) as column names."""
    columns = []
    current = folder
    while True:
        try:
            children = sorted(e for e in os.listdir(current) if not _skip(e))
        except OSError:
            return columns
        partitions = [c for c in children if "=" in c and os.path.isdir(os.path.join(current, c))]
        if not partitions:
            return columns
        key = partitions[0].split("=", 1)[0]
        if not key or key in columns:
            return columns
        columns.append(key)
        current = os.path.join(current, partitions[0])


def _folder_format(folder):
    """The format most of a folder's data files have (searched in depth)."""
    counts = {}
    for root, dirs, files in os.walk(folder):
        dirs[:] = sorted(d for d in dirs if not _skip(d))
        for file_name in files:
            if _skip(file_name):
                continue
            kind, _ = _format_of(file_name)
            if kind:
                counts[kind] = counts.get(kind, 0) + 1
    if not counts:
        return None, 0
    kind = sorted(counts.items(), key=lambda item: (-item[1], item[0]))[0][0]
    return kind, counts[kind]


def _entries_in(folder, schema, folders_are_tables):
    entries = []
    try:
        names = sorted(os.listdir(folder), key=lambda n: (n.lower(), n))
    except OSError as error:
        raise BridgeError(f"Cannot read the folder {folder}: {error.strerror or error}")
    for name in names:
        if _skip(name):
            continue
        full = os.path.join(folder, name)
        if os.path.isfile(full):
            kind, stem = _format_of(name)
            if kind:
                entries.append({"schema": schema, "base": stem, "format": kind,
                                "path": full, "kind": "file", "partitions": []})
        elif os.path.isdir(full) and folders_are_tables:
            kind, count = _folder_format(full)
            if kind:
                entries.append({"schema": schema, "base": name, "format": kind,
                                "path": full, "kind": "folder", "files": count,
                                "partitions": _partition_columns(full)})
    return entries


def discover(conn):
    """The tables the connection's folder gives, in a stable order."""
    folder = str(conn.get("folder") or "").strip()
    if not folder:
        raise BridgeError("Data folder is required")
    folder = os.path.abspath(os.path.expanduser(folder))
    if not os.path.isdir(folder):
        raise BridgeError(f"The data folder {folder} does not exist")

    if conn.get("subfolders") == "schemas":
        # Files at the top go to public; each subfolder is a schema whose
        # files and sub-subfolders are its tables.
        entries = _entries_in(folder, DEFAULT_SCHEMA, False)
        for name in sorted(os.listdir(folder), key=lambda n: (n.lower(), n)):
            full = os.path.join(folder, name)
            if not _skip(name) and os.path.isdir(full):
                entries.extend(_entries_in(full, table_name(name), True))
    else:
        entries = _entries_in(folder, DEFAULT_SCHEMA, True)

    # Two files with the same name in one schema (orders.csv and
    # orders.parquet): the second one gets its format added.
    taken = set()
    for entry in entries:
        name = table_name(entry["base"])
        if (entry["schema"], name) in taken:
            name = f"{name}_{entry['format']}"
            number = 2
            while (entry["schema"], name) in taken:
                name = f"{table_name(entry['base'])}_{entry['format']}_{number}"
                number += 1
        taken.add((entry["schema"], name))
        entry["name"] = name
        entry["relative"] = os.path.relpath(entry["path"], folder)

    wanted = conn.get("tables")
    if isinstance(wanted, str):
        wanted = [part.strip() for part in wanted.split(",")]
    wanted = [str(name).strip().lower() for name in (wanted or []) if str(name).strip()]
    if wanted:
        def label(entry):
            if entry["schema"] == DEFAULT_SCHEMA:
                return entry["name"]
            return f"{entry['schema']}.{entry['name']}"
        entries = [e for e in entries if label(e) in wanted or f"{e['schema']}.{e['name']}" in wanted]
    return folder, entries


# --------------------------------------------------------------- session

def _import_datafusion():
    try:
        import datafusion  # noqa: WPS433 (imported late: "files" works without it)
    except ImportError as error:
        raise BridgeError(
            "The datafusion Python package is not installed in this Python "
            f"({sys.executable}). Install it with: \"{sys.executable}\" -m pip "
            "install datafusion  (or pick a Python that has it in the "
            f"connection's advanced settings). ({error})"
        )
    return datafusion


def _quote(name):
    return '"' + str(name).replace('"', '""') + '"'


def _qualified(schema, name):
    return f"{_quote(schema)}.{_quote(name)}"


def _call_register(method, target, path, partitions, **options):
    """Calls ctx.register_<format>, with the Hive partition columns typed the
    way this datafusion release takes them: Arrow types (recent releases)
    or type names (older ones)."""
    import pyarrow as pa  # noqa: WPS433 (datafusion depends on it)

    if not partitions:
        method(target, path, **options)
        return
    try:
        method(target, path, table_partition_cols=[(c, pa.string()) for c in partitions], **options)
    except (TypeError, ValueError) as error:
        if "PyString" not in str(error) and "DataType" not in str(error):
            raise
        method(target, path, table_partition_cols=[(c, "string") for c in partitions], **options)


def _register(ctx, entry, conn):
    target = _qualified(entry["schema"], entry["name"])
    path = entry["path"]
    kind = entry["format"]
    partitions = [column for column in entry.get("partitions") or []]
    folder = entry["kind"] == "folder"
    if folder and not path.endswith(os.sep):
        path += os.sep

    # In a folder, every file of the format counts (by its ending).
    def ending(default):
        if not folder:
            return os.path.splitext(entry["path"])[1] or default
        for candidate, candidate_kind in FORMATS.items():
            if candidate_kind == kind and any(
                f.lower().endswith(candidate) for _, _, files in os.walk(entry["path"]) for f in files
            ):
                return candidate
        return default

    if kind == "parquet":
        _call_register(ctx.register_parquet, target, path, partitions,
                       file_extension=ending(".parquet"))
    elif kind in ("csv", "tsv"):
        delimiter = "\t" if kind == "tsv" else (conn.get("csvDelimiter") or ",")
        if delimiter in ("\\t", "tab", "TAB"):
            delimiter = "\t"
        if len(delimiter) != 1:
            raise BridgeError("The CSV delimiter must be one character")
        _call_register(ctx.register_csv, target, path, partitions,
                       has_header=conn.get("csvHeader") is not False,
                       delimiter=delimiter, file_extension=ending(".csv" if kind == "csv" else ".tsv"))
    elif kind == "json":
        _call_register(ctx.register_json, target, path, partitions,
                       file_extension=ending(".json"))
    elif kind == "arrow":
        if hasattr(ctx, "register_arrow"):
            _call_register(ctx.register_arrow, target, path, partitions,
                           file_extension=ending(".arrow"))
        else:
            # Older datafusion releases have no register_arrow.
            location = path.replace("'", "''")
            ctx.sql(f"CREATE EXTERNAL TABLE {target} STORED AS ARROW LOCATION '{location}'").collect()
    elif kind == "avro":
        _call_register(ctx.register_avro, target, path, partitions,
                       file_extension=ending(".avro"))


def open_session(conn):
    datafusion = _import_datafusion()
    folder, entries = discover(conn)
    config = datafusion.SessionConfig().with_information_schema(True)
    ctx = datafusion.SessionContext(config)
    schemas = {DEFAULT_SCHEMA}
    for entry in entries:
        if entry["schema"] not in schemas:
            ctx.sql(f"CREATE SCHEMA IF NOT EXISTS {_quote(entry['schema'])}").collect()
            schemas.add(entry["schema"])
        try:
            _register(ctx, entry, conn)
        except BridgeError:
            raise
        except Exception as error:  # noqa: BLE001
            raise BridgeError(f"Could not read {entry['relative']} as {entry['format']}: {_clean_error(error)}")
    for statement in split_statements(conn.get("initSql") or ""):
        try:
            ctx.sql(statement).collect()
        except Exception as error:  # noqa: BLE001
            raise BridgeError(f"The startup SQL failed: {_clean_error(error)}")
    return ctx, folder, entries


# ------------------------------------------------------------------ SQL

def split_statements(sql):
    """Statements separated by ;, keeping a ; inside quotes or comments."""
    statements = []
    current = []
    i = 0
    text = str(sql)
    length = len(text)
    while i < length:
        ch = text[i]
        nxt = text[i + 1] if i + 1 < length else ""
        if ch in ("'", '"'):
            end = i + 1
            while end < length:
                if text[end] == ch:
                    if end + 1 < length and text[end + 1] == ch:
                        end += 2
                        continue
                    break
                end += 1
            current.append(text[i:end + 1])
            i = end + 1
            continue
        if ch == "-" and nxt == "-":
            end = text.find("\n", i)
            end = length if end == -1 else end
            current.append(text[i:end])
            i = end
            continue
        if ch == "/" and nxt == "*":
            end = text.find("*/", i + 2)
            end = length if end == -1 else end + 2
            current.append(text[i:end])
            i = end
            continue
        if ch == ";":
            statements.append("".join(current))
            current = []
            i += 1
            continue
        current.append(ch)
        i += 1
    statements.append("".join(current))
    return [s.strip() for s in statements if _has_code(s)]


def _has_code(statement):
    """False for a statement that is only blanks and comments."""
    text = re.sub(r"/\*[\s\S]*?\*/", " ", statement)
    text = re.sub(r"--[^\n]*", " ", text)
    return bool(text.strip())


def _json_value(value):
    """A cell as something JSON can carry, without losing precision."""
    if value is None or isinstance(value, (bool, str)):
        return value
    if isinstance(value, int):
        # JSON numbers become JavaScript doubles: past 2^53 an Int64 would
        # come back rounded, so those go as exact text.
        return value if -MAX_SAFE_INTEGER <= value <= MAX_SAFE_INTEGER else str(value)
    if isinstance(value, float):
        return value if value == value and value not in (float("inf"), float("-inf")) else str(value)
    if isinstance(value, decimal.Decimal):
        return str(value)
    if isinstance(value, datetime.datetime):
        # The same shape as the nanosecond columns Arrow writes as text.
        return value.isoformat(sep=" ")
    if isinstance(value, (datetime.date, datetime.time)):
        return value.isoformat()
    if isinstance(value, datetime.timedelta):
        return str(value)
    if isinstance(value, (bytes, bytearray, memoryview)):
        raw = bytes(value)
        try:
            return raw.decode("utf-8")
        except UnicodeDecodeError:
            return "\\x" + raw.hex()
    if isinstance(value, uuid.UUID):
        return str(value)
    if all(hasattr(value, part) for part in ("months", "days", "nanoseconds")):
        # An Arrow MonthDayNano interval, as an ISO 8601 duration.
        seconds = decimal.Decimal(value.nanoseconds) / decimal.Decimal(10 ** 9)
        text = format(seconds.normalize(), "f") if seconds else "0"
        return f"P{value.months}M{value.days}DT{text}S"
    if isinstance(value, (list, tuple, dict)):
        # Lists, structs and maps show as JSON text in the grid.
        return json.dumps(_nested(value), ensure_ascii=False)
    return str(value)


def _nested(value):
    if isinstance(value, dict):
        return {str(k): _nested(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_nested(v) for v in value]
    plain = _json_value(value)
    return plain


def _column_values(column):
    """A result column as Python values. Nanosecond timestamps, times and
    durations have no exact Python type (datetime stops at microseconds):
    those columns go as Arrow's own text, which keeps every digit."""
    try:
        return column.to_pylist()
    except (ValueError, OverflowError, TypeError, NotImplementedError):
        import pyarrow as pa  # noqa: WPS433

        try:
            return column.cast(pa.string()).to_pylist()
        except Exception:  # noqa: BLE001
            return [None if not column[i].is_valid else str(column[i]) for i in range(len(column))]


def _type_name(arrow_type):
    return str(arrow_type)


def _clean_error(error):
    """DataFusion's message, without the wrapper's noise around it."""
    text = str(error).strip()
    # The Python binding prefixes "DataFusion error: " and sometimes wraps the
    # message as Execution("...").
    text = re.sub(r"^(DataFusion error: )+", "", text)
    # Older releases: SQL(ParserError("Expected: ..."), None)
    text = re.sub(r'^SQL\([A-Za-z]+\("([\s\S]*)"\)(, [A-Za-z]+)?\)$', lambda m: "SQL error: " + m.group(1).replace('\\"', '"'), text)
    # SQL error: ParserError("Expected: ...") -> SQL error: Expected: ...
    text = re.sub(r'^(SQL error: )[A-Za-z]+\("([\s\S]*)"\)$', lambda m: m.group(1) + m.group(2).replace('\\"', '"'), text)
    match = re.match(r'^[A-Za-z]+\("([\s\S]*)"\)$', text)
    if match:
        text = match.group(1).replace('\\"', '"').replace("\\n", "\n")
    return text or error.__class__.__name__


def _run_statement(ctx, statement):
    try:
        return ctx.sql(statement)
    except Exception as error:  # noqa: BLE001
        raise BridgeError(_clean_error(error))


def run_query(ctx, sql, max_rows):
    sql = str(sql or "")
    cap = ROW_CAP_WRAPPER.match(sql)
    capped = False
    if cap:
        # The cell runs as written and only its first rows are read:
        # DataFusion may drop an ORDER BY inside a subquery, so the wrapper
        # itself would lose the cell's order.
        statements = split_statements(cap.group(1))
        if int(cap.group(2)) <= max_rows:
            max_rows = int(cap.group(2))
            capped = True
    else:
        statements = split_statements(sql)
    if not statements:
        raise BridgeError("There is no statement to run")

    for statement in statements[:-1]:
        frame = _run_statement(ctx, statement)
        try:
            frame.collect()
        except Exception as error:  # noqa: BLE001
            raise BridgeError(_clean_error(error))

    frame = _run_statement(ctx, statements[-1])
    try:
        schema = frame.schema()
        if len(schema) == 0:
            # DDL (CREATE VIEW, SET, ...) runs when it is planned.
            frame.collect()
            return {"fields": [], "types": [], "rows": [], "rowCount": 0, "truncated": False}
        names = [field.name for field in schema]
        types = [_type_name(field.type) for field in schema]
        rows = []
        truncated = False
        for batch in frame.execute_stream():
            table = batch.to_pyarrow() if hasattr(batch, "to_pyarrow") else batch
            columns = [_column_values(column) for column in table.columns]
            for index in range(table.num_rows):
                if len(rows) >= max_rows:
                    truncated = True
                    break
                rows.append([_json_value(column[index]) for column in columns])
            if truncated:
                break
    except BridgeError:
        raise
    except Exception as error:  # noqa: BLE001
        raise BridgeError(_clean_error(error))
    return {"fields": names, "types": types, "rows": rows, "rowCount": len(rows),
            "truncated": truncated and not capped}


def extract_schema(ctx, entries):
    """Tables and views with their Arrow column types, for the Data tree."""
    listing = ctx.sql(
        "SELECT table_schema, table_name, table_type FROM information_schema.tables"
    ).collect()
    found = []
    for batch in listing:
        for schema, name, kind in zip(*(column.to_pylist() for column in batch.columns)):
            if schema == "information_schema":
                continue
            found.append((schema, name, "VIEW" if str(kind).upper() == "VIEW" else "TABLE"))
    order = {(e["schema"], e["name"]): i for i, e in enumerate(entries)}
    found.sort(key=lambda item: (item[0] != DEFAULT_SCHEMA, item[0], order.get((item[0], item[1]), 10 ** 6), item[1]))

    tables = []
    for schema, name, kind in found:
        try:
            arrow_schema = ctx.table(_qualified(schema, name)).schema()
        except Exception:  # noqa: BLE001 (a table that cannot be read is listed without columns)
            arrow_schema = []
        columns = []
        for position, field in enumerate(arrow_schema, start=1):
            arrow_type = field.type
            precision = getattr(arrow_type, "precision", 0) or 0
            scale = getattr(arrow_type, "scale", 0) or 0
            columns.append({
                "name": field.name,
                "typeName": _type_name(arrow_type),
                "ordinalPosition": position,
                "primaryKeySequenceId": 0,
                "columnDisplaySize": 0,
                "scale": int(scale) if isinstance(scale, int) else 0,
                "precision": int(precision) if isinstance(precision, int) else 0,
                "columnProperties": [],
                "autoincrement": False,
                "primaryKey": False,
                "nullable": bool(field.nullable),
                "foreignKeys": [],
            })
        tables.append({"name": name, "type": kind, "schema": schema, "columns": columns})
    return tables


def _files_answer(folder, entries):
    return {
        "folder": folder,
        "items": [
            {
                "name": e["name"] if e["schema"] == DEFAULT_SCHEMA else f"{e['schema']}.{e['name']}",
                "schema": e["schema"],
                "table": e["name"],
                "format": e["format"],
                "path": e["relative"],
                "kind": e["kind"],
                "partitions": e.get("partitions") or [],
            }
            for e in entries
        ],
    }


def handle(request):
    action = request.get("action")
    conn = request.get("conn") or {}
    if action not in ("test", "query", "schema", "files"):
        raise BridgeError(f"Unknown action: {action}")

    if action == "files":
        # Every data file of the folder, whatever the connection picked.
        folder, entries = discover({**conn, "tables": []})
        return {"ok": True, **_files_answer(folder, entries)}

    ctx, folder, entries = open_session(conn)
    if action == "test":
        run_query(ctx, "SELECT 1", 1)
        datafusion = _import_datafusion()
        return {"ok": True, "version": getattr(datafusion, "__version__", ""),
                "tables": len(entries), "folder": folder}
    if action == "query":
        max_rows = int(request.get("maxRows") or DEFAULT_MAX_ROWS)
        return {"ok": True, **run_query(ctx, request.get("sql") or "", max_rows)}
    return {"ok": True, "tables": extract_schema(ctx, entries)}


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
