# Writes the Arrow IPC stream files the unit tests read (*.arrows), in the
# shapes Flight SQL servers answer with. Run with pyarrow 15 or later:
#   python3 make-fixtures.py
# The files are committed, so the tests need no Python.
import datetime
import decimal
import os

import pyarrow as pa

here = os.path.dirname(os.path.abspath(__file__))


def write(name, table, max_chunksize=None):
    with pa.OSFile(os.path.join(here, name), "wb") as sink:
        with pa.ipc.new_stream(sink, table.schema) as writer:
            writer.write_table(table, max_chunksize=max_chunksize)


def flight_column(name, arrow_type, type_name, nullable=True, **extra):
    metadata = {"ARROW:FLIGHT:SQL:TYPE_NAME": type_name}
    metadata.update({f"ARROW:FLIGHT:SQL:{k.upper()}": str(v) for k, v in extra.items()})
    return pa.field(name, arrow_type, nullable=nullable, metadata=metadata)


def schema_bytes(fields):
    return pa.schema(fields).serialize().to_pybytes()


# A query result with the types the client turns into text.
types = pa.table(
    {
        "id": pa.array([1, 9007199254740993], pa.int64()),
        "name": pa.array(["ada", None], pa.string()),
        "amount": pa.array([decimal.Decimal("12.50"), decimal.Decimal("-0.05")], pa.decimal128(10, 2)),
        "ordered": pa.array([datetime.date(2026, 1, 2), None], pa.date32()),
        "seen": pa.array([datetime.datetime(2026, 1, 2, 3, 4, 5, 123456), None], pa.timestamp("us")),
        "seen_utc": pa.array([datetime.datetime(2026, 1, 2, 3, 4, 5), None], pa.timestamp("ns", tz="UTC")),
        "at": pa.array([datetime.time(1, 2, 3, 250000), None], pa.time64("us")),
        "paid": pa.array([True, False], pa.bool_()),
        "ratio": pa.array([1.5, float("nan")], pa.float64()),
        "code": pa.array([b"\xca\xfe", None], pa.binary()),
        "tags": pa.array([[1, 2], []], pa.list_(pa.int32())),
        "point": pa.array([{"x": 1, "y": "a"}, None], pa.struct([("x", pa.int32()), ("y", pa.string())])),
        "wait": pa.array([pa.scalar((1, 2, 3_000_000_000), pa.month_day_nano_interval()).as_py(), None], pa.month_day_nano_interval()),
    }
)
write("types.arrows", types)

# Six rows in two record batches of three.
write("numbers.arrows", pa.table({"n": pa.array(range(1, 7), pa.int32())}), max_chunksize=3)

# CommandGetCatalogs.
write("catalogs.arrows", pa.table({"catalog_name": pa.array(["_gizmosql_system", "lake", "system", "tpch"], pa.string())}))

# CommandGetDbSchemas.
write(
    "schemas.arrows",
    pa.table(
        {
            "catalog_name": pa.array(["system", "tpch", "tpch", "tpch"], pa.string()),
            "db_schema_name": pa.array(["main", "information_schema", "main", "sales"], pa.string()),
        }
    ),
)

tables_schema = pa.schema(
    [
        pa.field("catalog_name", pa.string()),
        pa.field("db_schema_name", pa.string()),
        pa.field("table_name", pa.string(), nullable=False),
        pa.field("table_type", pa.string(), nullable=False),
        pa.field("table_schema", pa.binary(), nullable=False),
    ]
)
orders = schema_bytes(
    [
        flight_column("id", pa.int64(), "BIGINT", nullable=False),
        flight_column("customer", pa.string(), "VARCHAR"),
        flight_column("amount", pa.decimal128(10, 2), "DECIMAL", precision=10, scale=2),
        flight_column("line", pa.int32(), "INTEGER", is_auto_increment="true"),
    ]
)
totals = schema_bytes([flight_column("customer", pa.string(), "VARCHAR"), flight_column("total", pa.float64(), "DOUBLE")])
# A server without Flight SQL column metadata.
plain = schema_bytes([pa.field("ts", pa.timestamp("ms"), nullable=True)])
write(
    "tables-tpch.arrows",
    pa.table(
        [
            ["tpch", "tpch", "tpch", "tpch"],
            ["main", "main", "information_schema", "main"],
            ["orders", "totals", "tables", "logs"],
            ["BASE TABLE", "VIEW", "VIEW", "SYSTEM TABLE"],
            [orders, totals, totals, plain],
        ],
        schema=tables_schema,
    ),
)
write(
    "tables-lake.arrows",
    pa.table([["lake"], ["main"], ["events"], ["TABLE"], [plain]], schema=tables_schema),
)

# CommandGetPrimaryKeys.
write(
    "pkeys.arrows",
    pa.table(
        {
            "catalog_name": pa.array(["tpch"], pa.string()),
            "db_schema_name": pa.array(["main"], pa.string()),
            "table_name": pa.array(["orders"], pa.string()),
            "column_name": pa.array(["id"], pa.string()),
            "key_sequence": pa.array([1], pa.int32()),
            "key_name": pa.array(["orders_pkey"], pa.string()),
        }
    ),
)
print("wrote fixtures to", here)
