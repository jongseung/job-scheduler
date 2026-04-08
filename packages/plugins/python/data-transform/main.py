"""
Data Transform Plugin — 데이터 전처리 엔진

지원 작업:
  - filter: 조건에 맞는 행만 남기기
  - map: 필드 변환/추가
  - sort: 정렬
  - limit: 행 수 제한
  - dedupe: 중복 제거
  - select: 특정 필드만 선택
  - rename: 필드명 변경
  - aggregate: 그룹별 집계

사용 예:
  operations_json: '[
    {"type":"filter","field":"score","op":"contains","value":"points"},
    {"type":"map","expression":"score_num=int(score.replace(\" points\",\"\"))"},
    {"type":"sort","field":"score_num","order":"desc"},
    {"type":"limit","count":10},
    {"type":"select","fields":["title","score_num"]}
  ]'
"""
import json
import sys
import os
import re

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "..", "..", "..", "python-sdk"))
from job_scheduler.plugin import JobPlugin


def apply_filter(rows, op_config):
    field = op_config.get("field", "")
    op = op_config.get("op", "==")
    value = op_config.get("value", "")

    def match(row):
        val = str(row.get(field, ""))
        if op == "==": return val == str(value)
        if op == "!=": return val != str(value)
        if op == "contains": return str(value).lower() in val.lower()
        if op == "not_contains": return str(value).lower() not in val.lower()
        if op == "starts_with": return val.lower().startswith(str(value).lower())
        if op == "ends_with": return val.lower().endswith(str(value).lower())
        if op == "empty": return not val.strip()
        if op == "not_empty": return bool(val.strip())
        try:
            num_val = float(val)
            num_cmp = float(value)
            if op == ">": return num_val > num_cmp
            if op == ">=": return num_val >= num_cmp
            if op == "<": return num_val < num_cmp
            if op == "<=": return num_val <= num_cmp
        except (ValueError, TypeError):
            pass
        return True

    return [r for r in rows if match(r)]


def apply_map(rows, op_config):
    expression = op_config.get("expression", "")
    if "=" not in expression:
        return rows
    field_name, expr = expression.split("=", 1)
    field_name = field_name.strip()
    expr = expr.strip()

    result = []
    for row in rows:
        new_row = dict(row)
        try:
            # Safe eval with row fields as local variables
            local_vars = {k: v for k, v in row.items()}
            local_vars["int"] = int
            local_vars["float"] = float
            local_vars["str"] = str
            local_vars["len"] = len
            local_vars["re"] = re
            new_row[field_name] = eval(expr, {"__builtins__": {}}, local_vars)
        except Exception:
            new_row[field_name] = None
        result.append(new_row)
    return result


def apply_sort(rows, op_config):
    field = op_config.get("field", "")
    order = op_config.get("order", "asc")
    reverse = order == "desc"

    def sort_key(row):
        val = row.get(field)
        if val is None:
            return (1, "")
        try:
            return (0, float(val))
        except (ValueError, TypeError):
            return (0, str(val))

    return sorted(rows, key=sort_key, reverse=reverse)


def apply_limit(rows, op_config):
    count = int(op_config.get("count", 10))
    offset = int(op_config.get("offset", 0))
    return rows[offset:offset + count]


def apply_dedupe(rows, op_config):
    field = op_config.get("field")
    seen = set()
    result = []
    for row in rows:
        key = str(row.get(field, "")) if field else json.dumps(row, sort_keys=True)
        if key not in seen:
            seen.add(key)
            result.append(row)
    return result


def apply_select(rows, op_config):
    fields = op_config.get("fields", [])
    if not fields:
        return rows
    return [{f: row.get(f) for f in fields} for row in rows]


def apply_rename(rows, op_config):
    mapping = op_config.get("mapping", {})
    if not mapping:
        return rows
    return [{mapping.get(k, k): v for k, v in row.items()} for row in rows]


def apply_aggregate(rows, op_config):
    group_by = op_config.get("group_by", "")
    agg_field = op_config.get("field", "")
    agg_func = op_config.get("func", "count")

    groups = {}
    for row in rows:
        key = str(row.get(group_by, "__all__"))
        if key not in groups:
            groups[key] = []
        groups[key].append(row)

    result = []
    for key, group_rows in groups.items():
        agg_row = {group_by: key}
        if agg_func == "count":
            agg_row[f"{agg_field}_count"] = len(group_rows)
        elif agg_func == "sum":
            agg_row[f"{agg_field}_sum"] = sum(float(r.get(agg_field, 0)) for r in group_rows)
        elif agg_func == "avg":
            vals = [float(r.get(agg_field, 0)) for r in group_rows]
            agg_row[f"{agg_field}_avg"] = sum(vals) / len(vals) if vals else 0
        elif agg_func == "min":
            agg_row[f"{agg_field}_min"] = min((r.get(agg_field) for r in group_rows), default=None)
        elif agg_func == "max":
            agg_row[f"{agg_field}_max"] = max((r.get(agg_field) for r in group_rows), default=None)
        result.append(agg_row)
    return result


OPERATIONS = {
    "filter": apply_filter,
    "map": apply_map,
    "sort": apply_sort,
    "limit": apply_limit,
    "dedupe": apply_dedupe,
    "select": apply_select,
    "rename": apply_rename,
    "aggregate": apply_aggregate,
}


def main():
    plugin = JobPlugin()
    params, input_data = plugin.read_input()

    # Get input rows
    rows = []
    if input_data and isinstance(input_data, dict):
        data = input_data.get("data", {})
        if isinstance(data, dict):
            rows = data.get("rows", [])
        if not rows and isinstance(data, list):
            rows = data

    plugin.log_info(f"Input: {len(rows)} rows")

    # Parse operations
    ops = params.get("operations") or []
    if not ops and params.get("operations_json"):
        try:
            ops = json.loads(params["operations_json"])
        except json.JSONDecodeError as e:
            plugin.emit_error(f"Invalid operations JSON: {e}")
            return

    if not ops:
        plugin.log_warn("No operations specified, passing data through")
        plugin.emit_result(data={"rows": rows}, metadata={"rowCount": len(rows), "sizeBytes": 0})
        return

    # Apply operations sequentially
    current = rows
    for i, op in enumerate(ops):
        op_type = op.get("type", "")
        handler = OPERATIONS.get(op_type)
        if not handler:
            plugin.log_warn(f"Unknown operation: {op_type}, skipping")
            continue

        before = len(current)
        current = handler(current, op)
        after = len(current)
        plugin.log_info(f"Step {i+1}/{len(ops)}: {op_type} ({before} -> {after} rows)")
        plugin.report_progress(int((i + 1) / len(ops) * 90), f"{op_type}: {after} rows")

    plugin.report_progress(100, f"Done: {len(current)} rows")
    result_json = json.dumps({"rows": current})
    plugin.emit_result(
        data={"rows": current},
        metadata={"rowCount": len(current), "sizeBytes": len(result_json.encode())}
    )


if __name__ == "__main__":
    main()
