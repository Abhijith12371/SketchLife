"""Input sanitization for user-provided text and drawing primitives."""

from __future__ import annotations

import math
import re
from typing import Any

_CONTROL = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f​-‏‪-‮⁦-⁩]")

PRIMITIVE_KINDS = {"circle", "rect", "polygon", "line", "arrow", "path", "text", "image"}


def clean_text(value: str | None, max_len: int) -> str:
    """Strip control / bidi characters, collapse whitespace and truncate."""
    if not value:
        return ""
    value = _CONTROL.sub("", str(value))
    value = re.sub(r"\s+", " ", value).strip()
    return value[:max_len]


def _num(v: Any) -> float | None:
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v) or abs(v) > 10000:
        return None
    return round(float(v), 1)


def _pt(p: Any) -> tuple[float, float] | None:
    if not isinstance(p, dict):
        return None
    x, y = _num(p.get("x")), _num(p.get("y"))
    return None if x is None or y is None else (x, y)


def describe_primitives(prims: list[dict[str, Any]], limit: int = 200) -> str:
    """Compact, model-friendly text description of the vector strokes.

    Coordinates are in the 800 x 600 sketch space (origin top-left, y down).
    Malformed entries are skipped, never echoed raw.
    """
    lines: list[str] = []
    for i, p in enumerate(prims[:limit]):
        if not isinstance(p, dict) or p.get("kind") not in PRIMITIVE_KINDS:
            continue
        k = p["kind"]
        if k == "circle":
            cx, cy, r = _num(p.get("cx")), _num(p.get("cy")), _num(p.get("r"))
            if None not in (cx, cy, r):
                lines.append(f"#{i} circle center=({cx:.0f},{cy:.0f}) r={r:.0f}")
        elif k in ("rect", "image"):
            x, y, w, h = (_num(p.get(key)) for key in ("x", "y", "w", "h"))
            if None not in (x, y, w, h):
                ang = _num(p.get("angle")) or 0
                lines.append(f"#{i} {k} center=({x + w / 2:.0f},{y + h / 2:.0f}) size={w:.0f}x{h:.0f}" + (f" angle={ang:.0f}deg" if ang else ""))
        elif k == "text":
            x, y = _num(p.get("x")), _num(p.get("y"))
            t = clean_text(p.get("text"), 60)
            if x is not None and y is not None and t:
                lines.append(f'#{i} text "{t}" at ({x:.0f},{y:.0f})')
        else:
            pts = [q for q in (_pt(q) for q in (p.get("points") or [])[:400]) if q]
            if len(pts) < 2:
                continue
            if len(pts) > 8:  # keep the outline readable
                step = max(1, len(pts) // 8)
                pts = pts[::step] + [pts[-1]]
            pts_s = " ".join(f"({x:.0f},{y:.0f})" for x, y in pts)
            closed = " closed" if k == "polygon" else ""
            lines.append(f"#{i} {k}{closed} {pts_s}" + (" (head at the last point)" if k == "arrow" else ""))
    return "\n".join(lines) if lines else "(no vector strokes)"
