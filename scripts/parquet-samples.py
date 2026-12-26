"""
Writes the small Parquet files that the unit tests read, as text in
apps/client/app/utils/parquet/samples.test-helper.ts. Needs pandas, pyarrow 22, polars and duckdb:
    python3 scripts/parquet-samples.py
"""
import base64
import datetime as dt
import decimal
import io
import os
import tempfile
from pathlib import Path

import duckdb
import numpy as np
import pandas as pd
import polars as pl
import pyarrow as pa
import pyarrow.parquet as pq
import pyarrow.parquet.encryption as encryption

samples = {}


def add(name, write):
    out = io.BytesIO()
    write(out)
    samples[name] = out.getvalue()


when = [dt.datetime(2024, 3, 30, 12, 30), None, dt.datetime(2024, 4, 1, 0, 0, 0, 123456)]
frame = pd.DataFrame(
    {
        "id": [2**53 + 1, 2**53 + 2, -5],
        "small": pd.array([1, None, 3], "Int64"),
        "price": [0.1, float("nan"), float("inf")],
        "ok": [True, False, True],
        "shop": ["Oslo", None, "NA"],
        "size": pd.Categorical(["S", "M", None]),
        "at": pd.to_datetime(when),
        "there": pd.to_datetime(when).tz_localize("Europe/Berlin"),
        "took": pd.to_timedelta(["01:00:00", None, "2 days"]),
    },
    index=pd.Index([10, 20, 40]),
)
add("pandas", frame.to_parquet)

types = pa.table(
    {
        "amount": pa.array([decimal.Decimal("12345678901234567.89"), None], pa.decimal128(19, 2)),
        "day": [dt.date(1969, 12, 31), dt.date(2024, 2, 29)],
        "clock": pa.array([dt.time(9, 5), None], pa.time32("ms")),
        "huge": pa.array([2**64 - 1, 0], pa.uint64()),
        "raw": [b"\x00\x01", None],
        "tags": [["a", None], []],
        "place": [{"city": "Oslo", "zip": 1}, None],
        "half": pa.array(np.array([10.3, 0.5], "float16")),
    }
)
add("arrow", lambda out: pq.write_table(types, out))

many = pa.table(
    {
        "n": pa.array(range(300), pa.int64()),
        "f": pa.array([at / 4 for at in range(300)]),
        "name": [f"name {at:03}" for at in range(300)],
        "even": [at % 2 == 0 for at in range(300)],
    }
)
encodings = {"n": "DELTA_BINARY_PACKED", "f": "BYTE_STREAM_SPLIT", "name": "DELTA_BYTE_ARRAY", "even": "RLE"}
for packing in ("snappy", "gzip", "zstd", "brotli", "lz4", "none"):
    add(
        packing,
        lambda out: pq.write_table(
            many, out, compression=packing, use_dictionary=False, column_encoding=encodings,
            data_page_version="2.0", row_group_size=200, write_statistics=False,
        ),
    )
add("empty", lambda out: pq.write_table(many.schema.empty_table(), out))
# 200 MB of one text, in about 1 KB.
add("bomb", lambda out: pq.write_table(pa.table({"t": ["x" * 200_000_000]}), out, compression="brotli",
    use_dictionary=False, write_statistics=False))
# 1 KB of text, a million times.
again = pa.DictionaryArray.from_arrays(np.zeros(1_000_000, "int8"), ["x" * 1000])
add("repeated", lambda out: pq.write_table(pa.table({"t": again}), out, store_schema=False))

colors = pl.DataFrame({"color": ["red", "blue", None], "n": [1, 2, 3]}).with_columns(
    pl.col("color").cast(pl.Categorical)
)
add("polars", colors.write_parquet)


class Keys(encryption.KmsClient):
    def __init__(self, _):
        super().__init__()

    def wrap_key(self, key, _):
        return base64.b64encode(key)

    def unwrap_key(self, key, _):
        return base64.b64decode(key)


def write_locked(out, hides_footer):
    factory = encryption.CryptoFactory(Keys)
    locks = factory.file_encryption_properties(
        encryption.KmsConnectionConfig(),
        encryption.EncryptionConfiguration(
            footer_key="footer", column_keys={"column": ["n"]}, plaintext_footer=not hides_footer
        ),
    )
    with pq.ParquetWriter(out, many.schema, encryption_properties=locks) as writer:
        writer.write_table(many.slice(0, 5))


add("locked", lambda out: write_locked(out, True))
add("lockedColumn", lambda out: write_locked(out, False))

with tempfile.TemporaryDirectory() as folder:
    path = os.path.join(folder, "duckdb.parquet")
    duckdb.sql(
        f"copy (select 1::hugeint as big, 'x' as t, interval 90 minute as lasts, "
        f"timestamptz '2024-01-01 00:00+00' as at, uuid '00000000-0000-0000-0000-000000000001' as id) "
        f"to '{path}' (format parquet)"
    )
    samples["duckdb"] = Path(path).read_bytes()

odd = pa.table(
    {
        "n": [1.0, 2.0, 3.0, float("inf")],
        "note": ["", "", "a", "b"],
        "day": ["2024-03-01", "2024-03-02", "2024-03-02", "2024-03-04"],
        "label": [1, 2, 3, 4],
    }
)
add("odd", lambda out: pq.write_table(odd, out))
same_name = pa.Table.from_arrays([pa.array([1]), pa.array(["b"])], names=["a", "a"])
add("sameName", lambda out: pq.write_table(same_name, out))

lines = "\n".join(
    f"  {name}:\n    '{base64.b64encode(content).decode()}'," for name, content in samples.items()
)
target = Path(__file__).parent.parent / "apps/client/app/utils/parquet/samples.test-helper.ts"
target.write_text(
    f"// Made by scripts/parquet-samples.py.\nexport const parquetSamples = {{\n{lines}\n}};\n"
)
print({name: len(content) for name, content in samples.items()})
