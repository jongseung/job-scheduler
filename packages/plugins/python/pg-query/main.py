"""
PG Query Plugin — executes a SQL query against a PostgreSQL database and returns rows.

Requires: psycopg2-binary
"""

import sys
import os

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "..", "..", "python-sdk"))

from job_scheduler.plugin import run_plugin  # noqa: E402


@run_plugin
def execute(params: dict, input_data, plugin) -> dict:  # type: ignore[override]
    try:
        import psycopg2  # type: ignore
        import psycopg2.extras  # type: ignore
    except ImportError:
        raise RuntimeError(
            "psycopg2 is not installed. Install it with: pip install psycopg2-binary"
        )

    connection_string: str = params.get("connection_string", "")
    query: str = params.get("query", "")
    query_params: dict = params.get("query_params") or {}

    if not connection_string:
        raise ValueError("connection_string is required.")
    if not query:
        raise ValueError("query is required.")

    plugin.report_progress(10, "Connecting...")
    conn = psycopg2.connect(connection_string)

    try:
        cur = conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor)
        plugin.report_progress(30, "Executing query...")

        if query_params:
            cur.execute(query, query_params)
        else:
            cur.execute(query)

        if cur.description:  # SELECT query
            plugin.report_progress(70, "Fetching results...")
            rows = [dict(row) for row in cur.fetchall()]
            columns = [desc[0] for desc in cur.description]
            plugin.report_progress(90, f"Fetched {len(rows)} rows")
            plugin.log_info(f"Query returned {len(rows)} rows.", {"rowCount": len(rows)})
            return {"rows": rows, "columns": columns}
        else:  # INSERT/UPDATE/DELETE
            conn.commit()
            affected = cur.rowcount
            plugin.report_progress(90, f"{affected} rows affected")
            plugin.log_info(f"Query affected {affected} rows.", {"affectedRows": affected})
            return {"affected_rows": affected}
    finally:
        conn.close()
