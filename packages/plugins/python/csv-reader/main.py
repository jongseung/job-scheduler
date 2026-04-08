"""
CSV Reader Plugin — reads a CSV or TSV file and outputs rows as structured data.
"""

import sys
import os
import csv

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "..", "..", "python-sdk"))

from job_scheduler.plugin import run_plugin  # noqa: E402


@run_plugin
def execute(params: dict, input_data, plugin) -> dict:  # type: ignore[override]
    file_path: str = params.get("file_path", "")
    delimiter: str = params.get("delimiter", ",")
    encoding: str = params.get("encoding", "utf-8")
    max_rows: int = int(params.get("max_rows", 0) or 0)

    if not file_path:
        raise ValueError("file_path is required.")

    if not os.path.exists(file_path):
        raise FileNotFoundError(f"File not found: {file_path}")

    plugin.report_progress(10, f"Opening file: {file_path}")
    plugin.log_info(f"Reading CSV file: {file_path}", {"delimiter": delimiter, "encoding": encoding})

    rows = []
    columns = []

    with open(file_path, newline="", encoding=encoding) as f:
        reader = csv.DictReader(f, delimiter=delimiter)
        columns = list(reader.fieldnames or [])

        plugin.report_progress(30, "Reading rows...")

        for i, row in enumerate(reader):
            if max_rows > 0 and i >= max_rows:
                break
            rows.append(dict(row))

    plugin.report_progress(90, f"Read {len(rows)} rows")
    plugin.log_info(f"CSV read complete.", {"rowCount": len(rows), "columns": len(columns)})
    plugin.report_progress(100, f"Done — {len(rows)} rows")

    return {"rows": rows, "columns": columns}
