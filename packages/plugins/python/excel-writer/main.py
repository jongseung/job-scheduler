"""
Excel Writer Plugin — writes row data from a previous workflow step into an .xlsx file.

Requires: openpyxl
  pip install openpyxl
"""

import sys
import os

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "..", "..", "python-sdk"))

from job_scheduler.plugin import JobPlugin, PluginResult  # noqa: E402


def main() -> None:
    try:
        import openpyxl  # type: ignore
    except ImportError:
        raise RuntimeError(
            "openpyxl is not installed. Install it with: pip install openpyxl"
        )

    plugin = JobPlugin()
    params, input_data = plugin.read_input()

    output_path: str = params.get("output_path", "")
    sheets: list = params.get("sheets", [])
    template_path: str | None = params.get("template_path")

    if not output_path:
        plugin.emit_error("output_path is required.")
        sys.exit(1)
    if not sheets:
        plugin.emit_error("sheets must contain at least one entry.")
        sys.exit(1)

    plugin.log_info("Starting Excel write", {"output_path": output_path, "sheets": len(sheets)})
    plugin.report_progress(5, "Opening workbook...")

    if template_path:
        wb = openpyxl.load_workbook(template_path)
        plugin.log_info(f"Loaded template: {template_path}")
    else:
        wb = openpyxl.Workbook()
        # Remove the default empty sheet
        if "Sheet" in wb.sheetnames:
            del wb["Sheet"]

    total_rows_written = 0
    num_sheets = len(sheets)

    for sheet_idx, sheet_def in enumerate(sheets):
        sheet_name: str = sheet_def.get("name", f"Sheet{sheet_idx + 1}")
        data_key: str = sheet_def.get("data_key", "rows")

        # Get the row data for this sheet from input_data
        # input_data structure: { "data": { "rows": [...] }, "metadata": {...} }
        rows: list[dict] = []
        if input_data and isinstance(input_data, dict):
            # First check input_data.data (PluginResult structure)
            data_obj = input_data.get("data", {}) or {}
            if isinstance(data_obj, dict):
                raw = data_obj.get(data_key) or data_obj.get("rows") or []
            else:
                raw = []
            # Fallback: check top-level (in case input is flat)
            if not raw:
                raw = input_data.get(data_key) or input_data.get("rows") or []
            if isinstance(raw, list):
                rows = raw

        plugin.log_info(f"Writing sheet '{sheet_name}'", {"rowCount": len(rows), "data_key": data_key})

        if sheet_name in wb.sheetnames:
            ws = wb[sheet_name]
        else:
            ws = wb.create_sheet(title=sheet_name)

        if not rows:
            plugin.log_info(f"Sheet '{sheet_name}': no rows to write, creating empty sheet.")
        else:
            # Determine columns from first row
            columns = list(rows[0].keys()) if isinstance(rows[0], dict) else []

            if columns:
                # Write header
                ws.append(columns)
                # Write data rows
                for row in rows:
                    ws.append([row.get(c) for c in columns])
            else:
                # rows is a list of lists / primitives
                for row in rows:
                    if isinstance(row, (list, tuple)):
                        ws.append(list(row))
                    else:
                        ws.append([row])

        total_rows_written += len(rows)
        pct = int(10 + ((sheet_idx + 1) / num_sheets) * 80)
        plugin.report_progress(pct, f"Wrote sheet '{sheet_name}'")

    plugin.report_progress(90, "Saving file...")

    # Ensure output directory exists
    out_dir = os.path.dirname(output_path)
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    wb.save(output_path)

    file_size = os.path.getsize(output_path)
    plugin.log_info("Excel file saved", {"output_path": output_path, "sizeBytes": file_size})
    plugin.report_progress(100, "Done")

    plugin.emit_result(
        file_path=output_path,
        metadata={
            "rowCount": total_rows_written,
            "sizeBytes": file_size,
            "mimeType": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        },
    )


if __name__ == "__main__":
    main()
