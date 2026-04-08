"""
DB Query Plugin — executes a SQL query and returns rows as JSON.

Supported databases:
  - mysql:  requires pymysql
  - mssql:  requires pymssql
  - impala: requires impyla + thrift_sasl
"""

import sys
import os

# Allow running standalone (python main.py) and as part of the scheduler
sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "..", "..", "python-sdk"))

from job_scheduler.plugin import run_plugin, PluginResult  # noqa: E402


def _connect_mysql(connection_string: str):
    try:
        import pymysql  # type: ignore
    except ImportError:
        raise RuntimeError(
            "pymysql is not installed. Install it with: pip install pymysql"
        )
    # pymysql accepts a DSN string via from_url or keyword args.
    # We support both a URL-style string (mysql://user:pass@host/db) and
    # a plain DSN dict by parsing it here.
    import urllib.parse

    url = urllib.parse.urlparse(connection_string)
    return pymysql.connect(
        host=url.hostname or "localhost",
        port=url.port or 3306,
        user=url.username or "",
        password=url.password or "",
        database=url.path.lstrip("/") if url.path else "",
        cursorclass=pymysql.cursors.DictCursor,
    )


def _connect_mssql(connection_string: str):
    try:
        import pymssql  # type: ignore
    except ImportError:
        raise RuntimeError(
            "pymssql is not installed. Install it with: pip install pymssql"
        )
    # pymssql supports connection strings of the form:
    #   mssql://user:pass@host:port/database
    import urllib.parse

    url = urllib.parse.urlparse(connection_string)
    return pymssql.connect(
        server=url.hostname or "localhost",
        port=url.port or 1433,
        user=url.username or "",
        password=url.password or "",
        database=url.path.lstrip("/") if url.path else "",
        as_dict=True,
    )


def _connect_impala(connection_string: str):
    try:
        from impala.dbapi import connect as impala_connect  # type: ignore
    except ImportError:
        raise RuntimeError(
            "impyla is not installed. Install it with: pip install impyla thrift_sasl"
        )
    import urllib.parse

    url = urllib.parse.urlparse(connection_string)
    kwargs: dict = {
        "host": url.hostname or "localhost",
        "port": url.port or 21050,
        "database": url.path.lstrip("/") if url.path else None,
    }
    if url.username:
        kwargs["user"] = url.username
    if url.password:
        kwargs["password"] = url.password
        kwargs["auth_mechanism"] = "PLAIN"
    return impala_connect(**kwargs)


def _cursor_to_rows(cursor) -> tuple[list[dict], list[str]]:
    """Convert a cursor result set to (rows, columns)."""
    if cursor.description is None:
        return [], []
    columns = [d[0] for d in cursor.description]
    raw_rows = cursor.fetchall()
    if raw_rows and isinstance(raw_rows[0], dict):
        # DictCursor (pymysql / pymssql as_dict)
        rows = [dict(r) for r in raw_rows]
    else:
        rows = [dict(zip(columns, row)) for row in raw_rows]
    return rows, columns


@run_plugin
def execute(params: dict, input_data, plugin) -> dict:  # type: ignore[override]
    db_type: str = params.get("db_type", "")
    connection_string: str = params.get("connection_string", "")
    query: str = params.get("query", "")
    query_params: dict = params.get("query_params") or {}

    if db_type not in ("mssql", "mysql", "impala"):
        raise ValueError(f"Unsupported db_type: {db_type!r}. Must be mssql, mysql, or impala.")
    if not connection_string:
        raise ValueError("connection_string is required.")
    if not query:
        raise ValueError("query is required.")

    plugin.log_info(f"Connecting to {db_type}...")
    plugin.report_progress(10, f"Connecting to {db_type}...")

    if db_type == "mysql":
        conn = _connect_mysql(connection_string)
    elif db_type == "mssql":
        conn = _connect_mssql(connection_string)
    else:
        conn = _connect_impala(connection_string)

    plugin.log_info("Connected. Executing query...")
    plugin.report_progress(30, "Executing query...")

    try:
        cursor = conn.cursor()
        if query_params:
            cursor.execute(query, query_params)
        else:
            cursor.execute(query)

        plugin.report_progress(70, "Fetching results...")
        rows, columns = _cursor_to_rows(cursor)
    finally:
        try:
            conn.close()
        except Exception:
            pass

    plugin.log_info(f"Query returned {len(rows)} rows.", {"rowCount": len(rows)})
    plugin.report_progress(100, f"Done — {len(rows)} rows")

    return {"rows": rows, "columns": columns}
