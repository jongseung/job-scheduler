"""
Conditional Plugin — 워크플로우 조건 분기

조건식 예:
  row_count > 0         — 결과 행이 있는지
  row_count >= 10       — 10개 이상인지
  has_field('title')    — title 필드가 있는지
  status == 'ok'        — 상태값 확인
  data_size > 1024      — 데이터 크기 확인
"""
import json
import sys
import os

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "..", "..", "python-sdk"))
from job_scheduler.plugin import JobPlugin


def main():
    plugin = JobPlugin()
    params, input_data = plugin.read_input()

    condition = params.get("condition", "true")
    on_true_msg = params.get("on_true_message", "Condition met")
    on_false_action = params.get("on_false_action", "fail")

    # Build evaluation context from input data
    rows = []
    data = {}
    if input_data and isinstance(input_data, dict):
        data = input_data.get("data", {})
        if isinstance(data, dict):
            rows = data.get("rows", [])

    ctx = {
        "row_count": len(rows),
        "data_size": len(json.dumps(data)) if data else 0,
        "has_data": bool(data),
        "has_rows": len(rows) > 0,
        "status": data.get("status", data.get("statusCode", "")),
    }

    # Helper functions
    def has_field(field_name):
        if rows:
            return field_name in rows[0]
        return field_name in data if isinstance(data, dict) else False

    def field_value(field_name, default=None):
        if rows and field_name in rows[0]:
            return rows[0][field_name]
        return data.get(field_name, default) if isinstance(data, dict) else default

    ctx["has_field"] = has_field
    ctx["field_value"] = field_value
    ctx["int"] = int
    ctx["float"] = float
    ctx["str"] = str
    ctx["len"] = len
    ctx["True"] = True
    ctx["False"] = False

    plugin.log_info(f"Evaluating condition: {condition}")
    plugin.log_info(f"Context: row_count={ctx['row_count']}, data_size={ctx['data_size']}")
    plugin.report_progress(50, "Evaluating...")

    try:
        result = eval(condition, {"__builtins__": {}}, ctx)
    except Exception as e:
        plugin.emit_error(f"Condition evaluation failed: {e}")
        return

    plugin.log_info(f"Result: {result}")

    if result:
        plugin.log_info(on_true_msg)
        plugin.report_progress(100, "Condition: TRUE")
        # Pass through input data to next step
        plugin.emit_result(
            data=data if isinstance(data, dict) else {"result": data},
            metadata={"sizeBytes": ctx["data_size"]}
        )
    else:
        if on_false_action == "fail":
            plugin.emit_error(f"Condition not met: {condition}")
        elif on_false_action == "warn":
            plugin.log_warn(f"Condition not met: {condition} — continuing with empty data")
            plugin.report_progress(100, "Condition: FALSE (warn)")
            plugin.emit_result(data={"rows": [], "condition_met": False}, metadata={"sizeBytes": 0})
        else:  # skip
            plugin.log_info(f"Condition not met: {condition} — skipping")
            plugin.report_progress(100, "Condition: FALSE (skip)")
            plugin.emit_result(data={"rows": [], "skipped": True}, metadata={"sizeBytes": 0})


if __name__ == "__main__":
    main()
