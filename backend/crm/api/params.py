"""Query-string helpers matching how src/lib/api/http.ts encodes params."""
import json

from rest_framework.exceptions import ValidationError


def qlist(request, key: str) -> list[str]:
    return [v for v in request.query_params.getlist(key) if v]


def qint(request, key: str, default: int, lo: int = 1, hi: int = 100_000) -> int:
    try:
        return max(lo, min(hi, int(request.query_params.get(key, default))))
    except (TypeError, ValueError):
        return default


def qsort(request, allowed: dict[str, str], default: tuple[str, str]) -> tuple[str, str]:
    """`sort` arrives as JSON: {"field": "createdAt", "dir": "desc"} → (orm_field, dir)."""
    raw = request.query_params.get("sort")
    field, direction = default
    if raw:
        try:
            s = json.loads(raw)
            field, direction = s.get("field", field), s.get("dir", direction)
        except (ValueError, AttributeError):
            pass
    if field not in allowed:
        field = default[0]
    return allowed[field], "asc" if direction == "asc" else "desc"


def body(request, *required: str) -> dict:
    data = request.data if isinstance(request.data, dict) else {}
    missing = [k for k in required if data.get(k) in (None, "")]
    if missing:
        raise ValidationError({k: "This field is required." for k in missing})
    return data


def paginate(qs_or_list, request, default_size: int = 25):
    page = qint(request, "page", 1)
    size = qint(request, "pageSize", default_size)
    count = len(qs_or_list) if isinstance(qs_or_list, list) else qs_or_list.count()
    start = (page - 1) * size
    return qs_or_list[start : start + size], count, page, size
