"""
Job Scheduler Python Plugin SDK.

Provides helper functions for Python plugins to communicate with the
Job Scheduler server via the stdout JSON line protocol.

Usage in a plugin's main.py:

    from job_scheduler import JobPlugin

    plugin = JobPlugin()
    params, input_data = plugin.read_input()

    plugin.log_info("Starting work...")
    plugin.report_progress(50, "Halfway done")

    plugin.emit_result(data={"rows": results}, metadata={"rowCount": len(results)})
"""

import json
import sys
from dataclasses import dataclass, field
from typing import Any, Optional


@dataclass
class PluginResult:
    data: Optional[dict] = None
    file_path: Optional[str] = None
    metadata: dict = field(default_factory=lambda: {"sizeBytes": 0})


class JobPlugin:
    """Base class / helper for Python job plugins."""

    def __init__(self):
        self._input_read = False
        self._params: dict = {}
        self._input_data: Optional[dict] = None

    def read_input(self) -> tuple[dict, Optional[dict]]:
        """
        Read parameters and optional input data from stdin.
        Called once at plugin startup.

        Returns:
            (params, input_data) tuple where input_data is the previous
            workflow step's result (None if standalone job).
        """
        if self._input_read:
            return self._params, self._input_data

        try:
            raw = sys.stdin.read()
            if raw.strip():
                payload = json.loads(raw)
                self._params = payload.get("params", {})
                self._input_data = payload.get("input", None)
        except (json.JSONDecodeError, Exception) as e:
            self._emit({"type": "error", "error": f"Failed to read input: {e}"})
            sys.exit(1)

        self._input_read = True
        return self._params, self._input_data

    def report_progress(self, percent: float, message: str = "") -> None:
        """Report progress (0-100) to the scheduler."""
        self._emit({
            "type": "progress",
            "percent": min(100, max(0, percent)),
            "message": message,
        })

    def log_info(self, message: str, data: Optional[dict] = None) -> None:
        self._log("info", message, data)

    def log_warn(self, message: str, data: Optional[dict] = None) -> None:
        self._log("warn", message, data)

    def log_error(self, message: str, data: Optional[dict] = None) -> None:
        self._log("error", message, data)

    def log_debug(self, message: str, data: Optional[dict] = None) -> None:
        self._log("debug", message, data)

    def emit_result(
        self,
        data: Optional[dict] = None,
        file_path: Optional[str] = None,
        metadata: Optional[dict] = None,
    ) -> None:
        """
        Emit the final result of the plugin execution.
        Call this exactly once at the end of execute().

        Args:
            data: JSON-serializable result data (for small results <=1MB)
            file_path: Path to output file (for large results >1MB)
            metadata: Result metadata (rowCount, sizeBytes, mimeType)
        """
        size_bytes = 0
        if data:
            size_bytes = len(json.dumps(data).encode("utf-8"))
        elif file_path:
            import os
            try:
                size_bytes = os.path.getsize(file_path)
            except OSError:
                pass

        meta = metadata or {}
        meta.setdefault("sizeBytes", size_bytes)

        self._emit({
            "type": "result",
            "data": data,
            "filePath": file_path,
            "metadata": meta,
        })

    def emit_error(self, error: str, stack: str = "") -> None:
        """Report a fatal error. The job will be marked as failed."""
        self._emit({
            "type": "error",
            "error": error,
            "stack": stack,
        })

    def _log(self, level: str, message: str, data: Optional[dict] = None) -> None:
        msg: dict[str, Any] = {"type": "log", "level": level, "message": message}
        if data:
            msg["data"] = data
        self._emit(msg)

    def _emit(self, msg: dict) -> None:
        """Write a JSON line to stdout. The server reads these."""
        line = json.dumps(msg, ensure_ascii=False, default=str)
        sys.stdout.write(line + "\n")
        sys.stdout.flush()


def run_plugin(execute_fn):
    """
    Convenience decorator/runner for simple plugins.

    Usage:
        from job_scheduler.plugin import run_plugin

        @run_plugin
        def execute(params, input_data, plugin):
            plugin.log_info("Working...")
            plugin.report_progress(50)
            return {"rows": [...]}  # returned dict is auto-emitted as result
    """
    plugin = JobPlugin()
    params, input_data = plugin.read_input()

    try:
        result = execute_fn(params, input_data, plugin)
        if isinstance(result, dict):
            plugin.emit_result(data=result)
        elif isinstance(result, PluginResult):
            plugin.emit_result(
                data=result.data,
                file_path=result.file_path,
                metadata=result.metadata,
            )
    except Exception as e:
        import traceback
        plugin.emit_error(str(e), traceback.format_exc())
        sys.exit(1)
