"""Apply validated edit operations to a configuration (mirror of applyOperations in schema.ts).

Modify-with-AI asks the model for a list of operations instead of a whole new
config, so the existing simulation is edited rather than regenerated.
"""

from __future__ import annotations

from typing import Any

from .schemas import SimulationConfig, dump


def _same(c: dict[str, Any], a: str, b: str) -> bool:
    return (c["from"] == a and c["to"] == b) or (c["from"] == b and c["to"] == a)


def apply_operations(config: SimulationConfig, operations: list[Any]) -> tuple[SimulationConfig, list[str]]:
    cfg = dump(config)
    notes: list[str] = []
    for op in operations:
        o = dump(op)
        kind = o["op"]
        if kind == "set_parameter":
            cfg.setdefault("parameters", {})[o["key"]] = o["value"]
        elif kind == "update_object":
            target = next((x for x in cfg["objects"] if x["id"] == o["id"]), None)
            if target is None:
                notes.append(f'No object "{o["id"]}" to update.')
            else:
                target.update(o["changes"])
        elif kind == "add_object":
            obj = dict(o["object"])
            base, n = obj["id"], 2
            while any(x["id"] == obj["id"] for x in cfg["objects"]):
                obj["id"] = f"{base}{n}"
                n += 1
            cfg["objects"].append(obj)
        elif kind == "remove_object":
            cfg["objects"] = [x for x in cfg["objects"] if x["id"] != o["id"]]
            cfg["connections"] = [c for c in cfg["connections"] if o["id"] not in (c["from"], c["to"])]
        elif kind == "add_connection":
            cfg["connections"].append(o["connection"])
        elif kind == "remove_connection":
            cfg["connections"] = [c for c in cfg["connections"] if not _same(c, o["from"], o["to"])]
        elif kind == "update_connection":
            target = next((c for c in cfg["connections"] if _same(c, o["from"], o["to"])), None)
            if target is None:
                notes.append(f'No connection {o["from"]} -> {o["to"]} to update.')
            else:
                target.update(o["changes"])
        elif kind == "set_model":
            cfg["model"] = o["model"]
        elif kind == "set_meta":
            for key in ("title", "description", "explanation"):
                if o.get(key):
                    cfg[key] = o[key]
    return SimulationConfig.model_validate(cfg), notes
