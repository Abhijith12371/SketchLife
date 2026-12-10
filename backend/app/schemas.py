"""Pydantic mirror of frontend/src/lib/schema.ts.

Everything the model returns must pass these models before it reaches the
browser. The AI never returns code: only data with bounded, finite numbers.
"""

from __future__ import annotations

import math
import re
from typing import Annotated, Any, Literal, Union

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from .expr import FUNCTIONS, MAX_EXPR_LENGTH, check_expr, check_template

SimType = Literal["physics", "orbital", "circuit", "mechanical", "ecosystem", "custom", "unsupported"]
ObjectType = Literal[
    "circle", "box", "polygon", "anchor", "ground", "ramp", "wall",
    "star", "planet", "moon",
    "battery", "bulb", "resistor", "switch",
    "gear", "pulley",
    "species",
]
ConnectionType = Literal["rod", "rope", "spring", "pivot", "orbit", "wire", "mesh", "belt", "axle", "eats"]

Id = Annotated[str, StringConstraints(min_length=1, max_length=40, pattern=r"^[A-Za-z0-9_\-.]+$")]


def Text(n: int):  # noqa: N802 - reads like a type
    return Annotated[str, StringConstraints(max_length=n)]


def Num(lo: float, hi: float):  # noqa: N802
    return Annotated[float, Field(ge=lo, le=hi)]


class Model(BaseModel):
    # Unknown keys from the model are dropped (never executed, never forwarded);
    # NaN / Infinity are rejected everywhere.
    model_config = ConfigDict(extra="ignore", allow_inf_nan=False)


class Vec2(Model):
    x: Num(-5000, 5000)
    y: Num(-5000, 5000)

    @model_validator(mode="before")
    @classmethod
    def _from_pair(cls, v):
        # models sometimes write [x, y]
        if isinstance(v, (list, tuple)) and len(v) == 2:
            return {"x": v[0], "y": v[1]}
        return v


def _lift_xy(v):
    """Accept top-level x/y (a common model slip) as position {x, y}."""
    if isinstance(v, dict) and "position" not in v and "x" in v and "y" in v:
        v = dict(v)
        v["position"] = {"x": v.pop("x"), "y": v.pop("y")}
    return v


class SimObject(Model):
    _lift = model_validator(mode="before")(classmethod(lambda cls, v: _lift_xy(v)))
    id: Id
    type: ObjectType
    label: Text(60) | None = None
    position: Vec2
    radius: Num(1, 400) | None = None
    width: Num(1, 2000) | None = None
    height: Num(1, 2000) | None = None
    angle: Num(-360, 360) | None = None
    vertices: Annotated[list[Vec2], Field(min_length=3, max_length=40)] | None = None
    mass: Num(0.0001, 1e7) | None = None
    velocity: Vec2 | None = None
    restitution: Num(0, 1) | None = None
    friction: Num(0, 1) | None = None
    isStatic: bool | None = None
    angularVelocity: Num(-60, 60) | None = None
    color: Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")] | None = None
    voltage: Num(0, 1000) | None = None
    resistance: Num(0, 1e6) | None = None
    closed: bool | None = None
    teeth: Annotated[int, Field(ge=4, le=200)] | None = None
    rpm: Num(-1000, 1000) | None = None
    population: Num(0, 1e6) | None = None
    role: Literal["producer", "herbivore", "carnivore"] | None = None
    growthRate: Num(0, 10) | None = None
    deathRate: Num(0, 10) | None = None


class Connection(Model):
    id: Id | None = None
    type: ConnectionType
    from_: Id = Field(alias="from")
    to: Id
    fromTerminal: Literal["a", "b"] | None = None
    toTerminal: Literal["a", "b"] | None = None
    length: Num(0, 5000) | None = None
    stiffness: Num(0, 100000) | None = None
    damping: Num(0, 1000) | None = None
    rate: Num(0, 10) | None = None

    model_config = ConfigDict(extra="ignore", allow_inf_nan=False, populate_by_name=True)


class Parameters(Model):
    model_config = ConfigDict(extra="allow", allow_inf_nan=False)
    gravity: Num(-100, 100) | None = None
    damping: Num(0, 1) | None = None
    timeScale: Num(0.05, 10) | None = None
    pixelsPerMeter: Num(5, 2000) | None = None
    friction: Num(0, 1) | None = None
    gravityStrength: Num(0, 20) | None = None
    showTrails: bool | None = None
    motorRpm: Num(-1000, 1000) | None = None
    carryingCapacity: Num(1, 1e6) | None = None
    efficiency: Num(0, 1) | None = None

    @model_validator(mode="after")
    def _extras_are_scalars(self) -> "Parameters":
        # extra parameters must be finite numbers or booleans with short keys
        for k, v in (self.model_extra or {}).items():
            ok = len(k) <= 40 and (isinstance(v, bool) or (isinstance(v, (int, float)) and math.isfinite(v) and abs(v) <= 1e7))
            if not ok:
                raise ValueError(f"parameter {k!r} must be a finite number or boolean")
        return self


class Principle(Model):
    name: Text(80)
    formula: Text(160) | None = None
    description: Text(600)

    @model_validator(mode="before")
    @classmethod
    def _from_text(cls, v):
        # a plain sentence becomes {name: first words, description: sentence}
        if isinstance(v, str):
            words = v.split()
            return {"name": " ".join(words[:6]).rstrip(".,:;") or "Principle", "description": v}
        if isinstance(v, dict) and "name" not in v and isinstance(v.get("title"), str):
            return {**v, "name": v["title"]}
        return v


class Recognized(Model):
    label: Text(80)
    kind: Text(40)
    confidence: Num(0, 1)
    objectId: Id | None = None


class SimObjectPatch(Model):
    type: ObjectType | None = None
    label: Text(60) | None = None
    position: Vec2 | None = None
    radius: Num(1, 400) | None = None
    width: Num(1, 2000) | None = None
    height: Num(1, 2000) | None = None
    angle: Num(-360, 360) | None = None
    vertices: Annotated[list[Vec2], Field(min_length=3, max_length=40)] | None = None
    mass: Num(0.0001, 1e7) | None = None
    velocity: Vec2 | None = None
    restitution: Num(0, 1) | None = None
    friction: Num(0, 1) | None = None
    isStatic: bool | None = None
    angularVelocity: Num(-60, 60) | None = None
    color: Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")] | None = None
    voltage: Num(0, 1000) | None = None
    resistance: Num(0, 1e6) | None = None
    closed: bool | None = None
    teeth: Annotated[int, Field(ge=4, le=200)] | None = None
    rpm: Num(-1000, 1000) | None = None
    population: Num(0, 1e6) | None = None
    role: Literal["producer", "herbivore", "carnivore"] | None = None
    growthRate: Num(0, 10) | None = None
    deathRate: Num(0, 10) | None = None


class ConnectionPatch(Model):
    type: ConnectionType | None = None
    fromTerminal: Literal["a", "b"] | None = None
    toTerminal: Literal["a", "b"] | None = None
    length: Num(0, 5000) | None = None
    stiffness: Num(0, 100000) | None = None
    damping: Num(0, 1000) | None = None
    rate: Num(0, 10) | None = None


class SetParameter(Model):
    op: Literal["set_parameter"]
    key: Annotated[str, StringConstraints(min_length=1, max_length=40)]
    value: Union[bool, float]


class UpdateObject(Model):
    op: Literal["update_object"]
    id: Id
    changes: SimObjectPatch


class AddObject(Model):
    op: Literal["add_object"]
    object: SimObject


class RemoveObject(Model):
    op: Literal["remove_object"]
    id: Id


class AddConnection(Model):
    op: Literal["add_connection"]
    connection: Connection


class RemoveConnection(Model):
    op: Literal["remove_connection"]
    from_: Id = Field(alias="from")
    to: Id
    model_config = ConfigDict(extra="ignore", allow_inf_nan=False, populate_by_name=True)


class UpdateConnection(Model):
    op: Literal["update_connection"]
    from_: Id = Field(alias="from")
    to: Id
    changes: ConnectionPatch
    model_config = ConfigDict(extra="ignore", allow_inf_nan=False, populate_by_name=True)


# ------------------------------------------------------------------ custom models
# A general simulation described as data: variables with rate formulas,
# constants (sliders), derived values, events and formula-driven shapes.
# Formulas are checked by app.expr (syntax, whitelisted functions, declared
# names); the browser evaluates them with its own safe parser. Never eval'd.

RESERVED_NAMES = {"t", "W", "H", "pi", "PI", "e", "E", *FUNCTIONS}
Ident = Annotated[str, StringConstraints(pattern=r"^[A-Za-z_][A-Za-z0-9_]{0,23}$")]
Expr = Union[float, Annotated[str, StringConstraints(min_length=1, max_length=MAX_EXPR_LENGTH)]]
Hex = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]


class CustomVariable(Model):
    id: Ident
    label: Text(60) | None = None
    unit: Text(20) | None = None
    initial: Expr
    rate: Expr | None = None
    min: float | None = None
    max: float | None = None
    chart: bool | None = None


class CustomConstant(Model):
    id: Ident
    label: Text(60) | None = None
    unit: Text(20) | None = None
    value: float
    min: float
    max: float
    step: float | None = None


class CustomDerived(Model):
    id: Ident
    label: Text(60) | None = None
    unit: Text(20) | None = None
    expr: Expr
    chart: bool | None = None


class EventAssignment(Model):
    variable: Ident
    value: Expr


class CustomEvent(Model):
    when: Expr
    set: Annotated[list[EventAssignment], Field(max_length=10)] = Field(default_factory=list)
    message: Text(160) | None = None
    once: bool | None = None


class CustomShape(Model):
    kind: Literal["circle", "rect", "line", "arrow", "text", "trail"]
    x: Expr
    y: Expr
    r: Expr | None = None
    w: Expr | None = None
    h: Expr | None = None
    x2: Expr | None = None
    y2: Expr | None = None
    angle: Expr | None = None
    opacity: Expr | None = None
    visible: Expr | None = None
    color: Hex | None = None
    fill: bool | None = None
    lineWidth: Num(0.5, 20) | None = None
    text: Text(160) | None = None
    size: Num(8, 48) | None = None
    label: Text(60) | None = None


class CustomModel(Model):
    variables: Annotated[list[CustomVariable], Field(max_length=30)] = Field(default_factory=list)
    constants: Annotated[list[CustomConstant], Field(max_length=20)] = Field(default_factory=list)
    derived: Annotated[list[CustomDerived], Field(max_length=30)] = Field(default_factory=list)
    events: Annotated[list[CustomEvent], Field(max_length=12)] = Field(default_factory=list)
    shapes: Annotated[list[CustomShape], Field(max_length=120)] = Field(default_factory=list)
    stopWhen: Expr | None = None
    background: Literal["grid", "plain"] | None = None

    @model_validator(mode="after")
    def _check_formulas(self):
        errors: list[str] = []
        names = [x.id for x in [*self.variables, *self.constants, *self.derived]]
        for n in names:
            if n in RESERVED_NAMES:
                errors.append(f'"{n}" is a reserved name')
        dup = next((n for i, n in enumerate(names) if n in names[:i]), None)
        if dup:
            errors.append(f'the name "{dup}" is declared twice')
        base = {"t", "W", "H"}
        consts = base | {c.id for c in self.constants}
        for i, v in enumerate(self.variables):
            if err := check_expr(v.initial, consts | {x.id for x in self.variables[:i]}):
                errors.append(f"variables[{i}].initial: {err}")
            if v.min is not None and v.max is not None and v.min > v.max:
                errors.append(f"variables[{i}]: min is greater than max")
        for i, c in enumerate(self.constants):
            if c.min > c.max:
                errors.append(f"constants[{i}]: min is greater than max")
        state = consts | {v.id for v in self.variables}
        for i, d in enumerate(self.derived):
            if err := check_expr(d.expr, state | {x.id for x in self.derived[:i]}):
                errors.append(f"derived[{i}].expr: {err}")
        known = state | {d.id for d in self.derived}
        variables = {v.id for v in self.variables}
        for i, v in enumerate(self.variables):
            if v.rate is not None and (err := check_expr(v.rate, known)):
                errors.append(f"variables[{i}].rate: {err}")
        for i, ev in enumerate(self.events):
            if err := check_expr(ev.when, known):
                errors.append(f"events[{i}].when: {err}")
            for j, a in enumerate(ev.set):
                if a.variable not in variables:
                    errors.append(f'events[{i}].set[{j}]: "{a.variable}" is not a variable')
                if err := check_expr(a.value, known):
                    errors.append(f"events[{i}].set[{j}].value: {err}")
        for i, sh in enumerate(self.shapes):
            for key in ("x", "y", "r", "w", "h", "x2", "y2", "angle", "opacity", "visible"):
                v = getattr(sh, key)
                if v is not None and (err := check_expr(v, known)):
                    errors.append(f"shapes[{i}].{key}: {err}")
            if sh.text and (err := check_template(sh.text, known)):
                errors.append(f"shapes[{i}].text: {err}")
        if self.stopWhen is not None and (err := check_expr(self.stopWhen, known)):
            errors.append(f"stopWhen: {err}")
        if errors:
            raise ValueError("; ".join(errors[:12]))
        return self


class SetModel(Model):
    op: Literal["set_model"]
    model: CustomModel


class SetMeta(Model):
    op: Literal["set_meta"]
    title: Text(80) | None = None
    description: Text(500) | None = None
    explanation: Text(3000) | None = None


Operation = Annotated[
    Union[SetParameter, UpdateObject, AddObject, RemoveObject, AddConnection, RemoveConnection, UpdateConnection, SetModel, SetMeta],
    Field(discriminator="op"),
]


class WhatIf(Model):
    question: Text(160)
    operations: Annotated[list[Operation], Field(max_length=10)]
    prediction: Text(500)

    @model_validator(mode="before")
    @classmethod
    def _from_changes(cls, v):
        # {title, description, changes: {param: value}} -> standard form
        if not isinstance(v, dict) or "operations" in v:
            return v
        v = dict(v)
        changes = v.pop("changes", None)
        if isinstance(changes, dict):
            v["operations"] = [{"op": "set_parameter", "key": k, "value": val} for k, val in changes.items()]
        v.setdefault("question", v.pop("title", None))
        v.setdefault("prediction", v.pop("description", None) or "")
        return v


class World(Model):
    width: Num(100, 4000) = 800
    height: Num(100, 4000) = 600


class SimulationConfig(Model):
    version: Literal[1] = 1
    title: Annotated[str, StringConstraints(min_length=1, max_length=80)]
    simulationType: SimType
    description: Text(500) = ""
    world: World = Field(default_factory=World)
    objects: Annotated[list[SimObject], Field(max_length=80)] = Field(default_factory=list)
    connections: Annotated[list[Connection], Field(max_length=150)] = Field(default_factory=list)
    parameters: Parameters = Field(default_factory=Parameters)
    assumptions: Annotated[list[Text(300)], Field(max_length=20)] = Field(default_factory=list)
    ambiguities: Annotated[list[Text(300)], Field(max_length=20)] = Field(default_factory=list)
    explanation: Text(3000) = ""
    principles: Annotated[list[Principle], Field(max_length=10)] = Field(default_factory=list)
    suggestedExperiments: Annotated[list[Text(300)], Field(max_length=10)] = Field(default_factory=list)
    whatIf: Annotated[list[WhatIf], Field(max_length=8)] = Field(default_factory=list)
    recognized: Annotated[list[Recognized], Field(max_length=80)] = Field(default_factory=list)
    confidence: Num(0, 1) = 0.5
    clarificationQuestion: Text(300) | None = None
    fidelity: Literal["educational", "approximate", "precise"] = "educational"
    source: Literal["gemini", "offline", "example", "shared"] | None = None
    model: CustomModel | None = None  # only for simulationType "custom"

    @model_validator(mode="before")
    @classmethod
    def _tolerate(cls, v):
        # fidelity given as a number -> use the default label
        if isinstance(v, dict) and not isinstance(v.get("fidelity"), str) and "fidelity" in v:
            v = {k: val for k, val in v.items() if k != "fidelity"}
        return v


# ------------------------------------------------------------------ experimental code mode
# The AI writes JavaScript for things no data model can describe. The server
# never runs it; the browser runs it only inside a sandboxed iframe + worker
# with no network and a watchdog. These checks are hygiene, not the boundary.

CODE_MAX_CHARS = 20000


class CodeControl(Model):
    key: Ident
    label: Text(60) | None = None
    unit: Text(20) | None = None
    min: float
    max: float
    step: float | None = None
    value: float

    @model_validator(mode="after")
    def _range(self):
        if self.min > self.max:
            raise ValueError("min is greater than max")
        if not self.min <= self.value <= self.max:
            raise ValueError("value must be between min and max")
        return self


class CodeSimulation(Model):
    title: Annotated[str, StringConstraints(min_length=1, max_length=80)]
    description: Text(500) = ""
    explanation: Text(3000) = ""
    assumptions: Annotated[list[Text(300)], Field(max_length=20)] = Field(default_factory=list)
    controls: Annotated[list[CodeControl], Field(max_length=12)] = Field(default_factory=list)
    code: Annotated[str, StringConstraints(min_length=20, max_length=CODE_MAX_CHARS)]

    @model_validator(mode="after")
    def _contract(self):
        missing = [f for f in ("setup", "update", "draw") if not re.search(r"(?<![A-Za-z0-9_$])function\s+" + f + r"\s*\(", self.code)]
        if missing:
            raise ValueError("code must define " + ", ".join(f"function {m}(...)" for m in missing))
        keys = [c.key for c in self.controls]
        if len(set(keys)) != len(keys):
            raise ValueError("control keys must be unique")
        return self


class AnalyzedObject(Model):
    _lift = model_validator(mode="before")(classmethod(lambda cls, v: _lift_xy(v)))
    id: Id
    label: Text(80)
    kind: Text(40)
    position: Vec2
    size: Num(0, 2000) | None = None
    handwrittenText: Text(120) | None = None
    confidence: Num(0, 1)


class Relationship(Model):
    from_: Id = Field(alias="from")
    to: Id
    kind: Text(60)
    description: Text(200) | None = None
    model_config = ConfigDict(extra="ignore", allow_inf_nan=False, populate_by_name=True)


class SketchAnalysis(Model):
    summary: Text(600)
    intendedSimulation: SimType
    confidence: Num(0, 1)
    supported: bool
    unsupportedReason: Text(500) | None = None
    objects: Annotated[list[AnalyzedObject], Field(max_length=80)]
    relationships: Annotated[list[Relationship], Field(max_length=150)]
    annotations: Annotated[list[Text(160)], Field(max_length=40)] = Field(default_factory=list)
    ambiguities: Annotated[list[Text(300)], Field(max_length=20)] = Field(default_factory=list)
    clarificationQuestion: Text(300) | None = None


class ModifyResponseModel(Model):
    operations: Annotated[list[Operation], Field(max_length=20)]
    summary: Text(300) = ""


class ExplainResponseModel(Model):
    answer: Text(4000)


def dump(model: BaseModel) -> dict[str, Any]:
    """Serialize with the wire names ("from", not "from_") and without nulls."""
    return model.model_dump(by_alias=True, exclude_none=True, mode="json")


def repair_config(cfg: SimulationConfig) -> tuple[SimulationConfig | None, list[str], list[str]]:
    """Same safe repairs as the frontend's validateConfig. Returns (config, errors, fixes)."""
    fixes: list[str] = []
    seen: set[str] = set()
    objects = []
    for o in cfg.objects:
        if o.id in seen:
            fixes.append(f'Removed duplicate object id "{o.id}".')
            continue
        seen.add(o.id)
        objects.append(o)
    connections = []
    for c in cfg.connections:
        if c.from_ not in seen or c.to not in seen:
            fixes.append(f"Dropped {c.type} connection {c.from_} -> {c.to}: it references an object that does not exist.")
            continue
        if c.from_ == c.to:
            fixes.append(f'Dropped {c.type} connection from "{c.from_}" to itself.')
            continue
        connections.append(c)
    cfg = cfg.model_copy(update={"objects": objects, "connections": connections})
    if cfg.simulationType == "custom":
        if cfg.model is None or (not cfg.model.variables and not cfg.model.shapes):
            return None, ["A custom simulation needs a model with variables and shapes."], fixes
        return cfg, [], fixes
    if cfg.simulationType != "unsupported" and not cfg.objects:
        return None, ["The configuration contains no objects to simulate."], fixes
    return cfg, [], fixes
