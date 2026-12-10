// The simulation configuration contract shared by the AI, the offline
// analyzer, the examples and every simulation engine. The backend mirrors
// this exactly with Pydantic (backend/app/schemas.py).
//
// The AI never produces code — only data that must pass this schema.

import { z } from 'zod';
import { checkExpr, checkTemplate, FUNCTIONS, MAX_EXPR_LENGTH } from './expr';

export const SIM_TYPES = ['physics', 'orbital', 'circuit', 'mechanical', 'ecosystem', 'custom', 'unsupported'] as const;
export type SimType = (typeof SIM_TYPES)[number];

export const OBJECT_TYPES = [
  // physics
  'circle', 'box', 'polygon', 'anchor', 'ground', 'ramp', 'wall',
  // orbital
  'star', 'planet', 'moon',
  // circuit
  'battery', 'bulb', 'resistor', 'switch',
  // mechanical
  'gear', 'pulley',
  // ecosystem
  'species',
] as const;
export type ObjectType = (typeof OBJECT_TYPES)[number];

export const CONNECTION_TYPES = ['rod', 'rope', 'spring', 'pivot', 'orbit', 'wire', 'mesh', 'belt', 'axle', 'eats'] as const;
export type ConnectionType = (typeof CONNECTION_TYPES)[number];

const finite = z.number().refine(Number.isFinite, 'must be a finite number');
const num = (min: number, max: number) => finite.pipe(z.number().min(min).max(max));
const id = z.string().min(1).max(40).regex(/^[A-Za-z0-9_\-.]+$/, 'ids may only contain letters, digits, _ - .');
const text = (max: number) => z.string().max(max);

export const Vec2 = z.object({ x: num(-5000, 5000), y: num(-5000, 5000) });
export type Vec2 = z.infer<typeof Vec2>;

export const SimObject = z.object({
  id,
  type: z.enum(OBJECT_TYPES),
  label: text(60).optional(),
  position: Vec2,
  radius: num(1, 400).optional(),
  width: num(1, 2000).optional(),
  height: num(1, 2000).optional(),
  angle: num(-360, 360).optional(), // degrees
  vertices: z.array(Vec2).min(3).max(40).optional(), // polygon, relative to position
  mass: num(0.0001, 1e7).optional(),
  velocity: Vec2.optional(), // physics: m/s · orbital: px/s
  restitution: num(0, 1).optional(),
  friction: num(0, 1).optional(),
  isStatic: z.boolean().optional(),
  angularVelocity: num(-60, 60).optional(), // rad/s motor drive
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  // circuit
  voltage: num(0, 1000).optional(),
  resistance: num(0, 1e6).optional(),
  closed: z.boolean().optional(),
  // mechanical
  teeth: z.number().int().min(4).max(200).optional(),
  rpm: num(-1000, 1000).optional(),
  // ecosystem
  population: num(0, 1e6).optional(),
  role: z.enum(['producer', 'herbivore', 'carnivore']).optional(),
  growthRate: num(0, 10).optional(),
  deathRate: num(0, 10).optional(),
});
export type SimObject = z.infer<typeof SimObject>;

export const Connection = z.object({
  id: id.optional(),
  type: z.enum(CONNECTION_TYPES),
  from: id,
  to: id,
  fromTerminal: z.enum(['a', 'b']).optional(),
  toTerminal: z.enum(['a', 'b']).optional(),
  length: num(0, 5000).optional(), // px
  stiffness: num(0, 100000).optional(), // N/m for springs
  damping: num(0, 1000).optional(),
  rate: num(0, 10).optional(), // eats: predation rate
});
export type Connection = z.infer<typeof Connection>;

export const Parameters = z.object({
  gravity: num(-100, 100).optional(), // m/s², positive = down
  damping: num(0, 1).optional(), // air resistance
  timeScale: num(0.05, 10).optional(),
  pixelsPerMeter: num(5, 2000).optional(),
  friction: num(0, 1).optional(), // global override
  gravityStrength: num(0, 20).optional(), // orbital G multiplier
  showTrails: z.boolean().optional(),
  motorRpm: num(-1000, 1000).optional(),
  carryingCapacity: num(1, 1e6).optional(),
  efficiency: num(0, 1).optional(),
}).catchall(z.union([finite, z.boolean()]));
export type Parameters = z.infer<typeof Parameters>;

export const Principle = z.object({
  name: text(80),
  formula: text(160).optional(),
  description: text(600),
});

export const Recognized = z.object({
  label: text(80),
  kind: text(40),
  confidence: num(0, 1),
  objectId: id.optional(),
});

// Operations describe *edits* to a config (used by Modify-with-AI and What-If).
export const Operation = z.discriminatedUnion('op', [
  z.object({ op: z.literal('set_parameter'), key: z.string().min(1).max(40), value: z.union([finite, z.boolean()]) }),
  z.object({ op: z.literal('update_object'), id, changes: SimObject.partial().omit({ id: true }) }),
  z.object({ op: z.literal('add_object'), object: SimObject }),
  z.object({ op: z.literal('remove_object'), id }),
  z.object({ op: z.literal('add_connection'), connection: Connection }),
  z.object({ op: z.literal('remove_connection'), from: id, to: id }),
  z.object({ op: z.literal('update_connection'), from: id, to: id, changes: Connection.partial().omit({ from: true, to: true }) }),
  z.object({ op: z.literal('set_model'), model: z.lazy(() => CustomModel) }),
  z.object({ op: z.literal('set_meta'), title: text(80).optional(), description: text(500).optional(), explanation: text(3000).optional() }),
]);
export type Operation = z.infer<typeof Operation>;

export const WhatIf = z.object({
  question: text(160),
  operations: z.array(Operation).max(10),
  prediction: text(500),
});
export type WhatIf = z.infer<typeof WhatIf>;

/* ------------------------------------------------------------ custom models
 * A general way to describe a simulation as data: state variables that change
 * by formulas (dX/dt), constants the user can slide, derived values, events,
 * and shapes whose position/size/visibility are formulas. Formulas use the
 * safe expression language in ./expr.ts — they are parsed, never eval'd. */

export const RESERVED_NAMES = new Set(['t', 'W', 'H', 'pi', 'PI', 'e', 'E', ...Object.keys(FUNCTIONS)]);
const ident = z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,23}$/, 'names must start with a letter and use letters, digits or _ (max 24)')
  .refine((n) => !RESERVED_NAMES.has(n), 'this name is reserved');
const Expr = z.union([finite, z.string().min(1).max(MAX_EXPR_LENGTH)]);
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const CustomVariable = z.object({
  id: ident, label: text(60).optional(), unit: text(20).optional(),
  initial: Expr, rate: Expr.optional(), min: finite.optional(), max: finite.optional(), chart: z.boolean().optional(),
});
export const CustomConstant = z.object({
  id: ident, label: text(60).optional(), unit: text(20).optional(),
  value: finite, min: finite, max: finite, step: finite.optional(),
});
export const CustomDerived = z.object({
  id: ident, label: text(60).optional(), unit: text(20).optional(), expr: Expr, chart: z.boolean().optional(),
});
export const CustomEvent = z.object({
  when: Expr,
  set: z.array(z.object({ variable: ident, value: Expr })).max(10).default([]),
  message: text(160).optional(),
  once: z.boolean().optional(),
});
export const SHAPE_KINDS = ['circle', 'rect', 'line', 'arrow', 'text', 'trail'] as const;
export const CustomShape = z.object({
  kind: z.enum(SHAPE_KINDS),
  x: Expr, y: Expr,
  r: Expr.optional(), w: Expr.optional(), h: Expr.optional(),
  x2: Expr.optional(), y2: Expr.optional(),
  angle: Expr.optional(), // degrees
  opacity: Expr.optional(),
  visible: Expr.optional(),
  color: hex.optional(),
  fill: z.boolean().optional(),
  lineWidth: num(0.5, 20).optional(),
  text: text(160).optional(), // may contain {expression:digits} placeholders
  size: num(8, 48).optional(),
  label: text(60).optional(),
});
export const CustomModel = z.object({
  variables: z.array(CustomVariable).max(30).default([]),
  constants: z.array(CustomConstant).max(20).default([]),
  derived: z.array(CustomDerived).max(30).default([]),
  events: z.array(CustomEvent).max(12).default([]),
  shapes: z.array(CustomShape).max(120).default([]),
  stopWhen: Expr.optional(),
  background: z.enum(['grid', 'plain']).optional(),
}).superRefine((m, ctx) => {
  const issue = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });
  const all = [...m.variables, ...m.constants, ...m.derived].map((x) => x.id);
  const dup = all.find((n, i) => all.indexOf(n) !== i);
  if (dup) issue([], `the name "${dup}" is declared twice`);
  const base = ['t', 'W', 'H'];
  const constants = new Set([...base, ...m.constants.map((c) => c.id)]);
  m.variables.forEach((v, i) => {
    const known = new Set([...constants, ...m.variables.slice(0, i).map((x) => x.id)]);
    const err = checkExpr(v.initial, known);
    if (err) issue(['variables', i, 'initial'], err);
    if (v.min !== undefined && v.max !== undefined && v.min > v.max) issue(['variables', i], 'min is greater than max');
  });
  m.constants.forEach((c, i) => {
    if (c.min > c.max) issue(['constants', i], 'min is greater than max');
  });
  const state = [...constants, ...m.variables.map((v) => v.id)];
  m.derived.forEach((d, i) => {
    const err = checkExpr(d.expr, new Set([...state, ...m.derived.slice(0, i).map((x) => x.id)]));
    if (err) issue(['derived', i, 'expr'], err);
  });
  const known = new Set([...state, ...m.derived.map((d) => d.id)]);
  const vars = new Set(m.variables.map((v) => v.id));
  m.variables.forEach((v, i) => {
    const err = v.rate !== undefined ? checkExpr(v.rate, known) : null;
    if (err) issue(['variables', i, 'rate'], err);
  });
  m.events.forEach((ev, i) => {
    const err = checkExpr(ev.when, known);
    if (err) issue(['events', i, 'when'], err);
    ev.set.forEach((a, j) => {
      if (!vars.has(a.variable)) issue(['events', i, 'set', j, 'variable'], `"${a.variable}" is not a variable`);
      const e2 = checkExpr(a.value, known);
      if (e2) issue(['events', i, 'set', j, 'value'], e2);
    });
  });
  m.shapes.forEach((sh, i) => {
    for (const key of ['x', 'y', 'r', 'w', 'h', 'x2', 'y2', 'angle', 'opacity', 'visible'] as const) {
      const v = sh[key];
      if (v === undefined) continue;
      const err = checkExpr(v, known);
      if (err) issue(['shapes', i, key], err);
    }
    if (sh.text) {
      const err = checkTemplate(sh.text, known);
      if (err) issue(['shapes', i, 'text'], err);
    }
  });
  if (m.stopWhen !== undefined) {
    const err = checkExpr(m.stopWhen, known);
    if (err) issue(['stopWhen'], err);
  }
});
export type CustomModel = z.infer<typeof CustomModel>;

export const SimulationConfig = z.object({
  version: z.literal(1).default(1),
  title: z.string().min(1).max(80),
  simulationType: z.enum(SIM_TYPES),
  description: text(500).default(''),
  world: z.object({ width: num(100, 4000), height: num(100, 4000) }).default({ width: 800, height: 600 }),
  objects: z.array(SimObject).max(80).default([]),
  connections: z.array(Connection).max(150).default([]),
  parameters: Parameters.default({}),
  assumptions: z.array(text(300)).max(20).default([]),
  ambiguities: z.array(text(300)).max(20).default([]),
  explanation: text(3000).default(''),
  principles: z.array(Principle).max(10).default([]),
  suggestedExperiments: z.array(text(300)).max(10).default([]),
  whatIf: z.array(WhatIf).max(8).default([]),
  recognized: z.array(Recognized).max(80).default([]),
  confidence: num(0, 1).default(0.5),
  clarificationQuestion: text(300).optional(),
  fidelity: z.enum(['educational', 'approximate', 'precise']).default('educational'),
  source: z.enum(['gemini', 'offline', 'example', 'shared']).optional(),
  /** Only for simulationType "custom". */
  model: CustomModel.optional(),
});
export type SimulationConfig = z.infer<typeof SimulationConfig>;

/** What the analyze step reports before a config is built. */
export const SketchAnalysis = z.object({
  summary: text(600),
  intendedSimulation: z.enum(SIM_TYPES),
  confidence: num(0, 1),
  supported: z.boolean(),
  unsupportedReason: text(500).optional(),
  objects: z.array(z.object({
    id,
    label: text(80),
    kind: text(40),
    position: Vec2,
    size: num(0, 2000).optional(),
    handwrittenText: text(120).optional(),
    confidence: num(0, 1),
  })).max(80),
  relationships: z.array(z.object({
    from: id,
    to: id,
    kind: text(60),
    description: text(200).optional(),
  })).max(150),
  annotations: z.array(text(160)).max(40).default([]),
  ambiguities: z.array(text(300)).max(20).default([]),
  clarificationQuestion: text(300).optional(),
});
export type SketchAnalysis = z.infer<typeof SketchAnalysis>;

export interface ValidationResult {
  config: SimulationConfig | null;
  errors: string[];
  fixes: string[];
}

/**
 * Validate untrusted JSON into a config, then repair what can be repaired
 * safely (dangling references, duplicate ids) and report every change.
 */
export function validateConfig(input: unknown): ValidationResult {
  const parsed = SimulationConfig.safeParse(input);
  if (!parsed.success) {
    return {
      config: null,
      errors: parsed.error.issues.slice(0, 12).map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
      fixes: [],
    };
  }
  const config = parsed.data;
  const fixes: string[] = [];

  const seen = new Set<string>();
  config.objects = config.objects.filter((o) => {
    if (seen.has(o.id)) {
      fixes.push(`Removed duplicate object id "${o.id}".`);
      return false;
    }
    seen.add(o.id);
    return true;
  });

  config.connections = config.connections.filter((c) => {
    if (!seen.has(c.from) || !seen.has(c.to)) {
      fixes.push(`Dropped ${c.type} connection ${c.from} → ${c.to}: it references an object that does not exist.`);
      return false;
    }
    if (c.from === c.to) {
      fixes.push(`Dropped ${c.type} connection from "${c.from}" to itself.`);
      return false;
    }
    return true;
  });

  if (config.simulationType === 'custom') {
    if (!config.model || (!config.model.variables.length && !config.model.shapes.length)) {
      return { config: null, errors: ['A custom simulation needs a model with variables and shapes.'], fixes };
    }
    return { config, errors: [], fixes };
  }
  if (config.simulationType !== 'unsupported' && config.objects.length === 0) {
    return { config: null, errors: ['The configuration contains no objects to simulate.'], fixes };
  }
  return { config, errors: [], fixes };
}

/** Apply edit operations immutably. Unknown ids are reported, not thrown. */
export function applyOperations(config: SimulationConfig, ops: Operation[]): { config: SimulationConfig; notes: string[] } {
  const next: SimulationConfig = structuredClone(config);
  const notes: string[] = [];
  for (const op of ops) {
    switch (op.op) {
      case 'set_parameter':
        (next.parameters as Record<string, number | boolean>)[op.key] = op.value;
        break;
      case 'update_object': {
        const o = next.objects.find((x) => x.id === op.id);
        if (o) Object.assign(o, op.changes);
        else notes.push(`No object "${op.id}" to update.`);
        break;
      }
      case 'add_object': {
        let objId = op.object.id;
        let n = 2;
        while (next.objects.some((x) => x.id === objId)) objId = `${op.object.id}${n++}`;
        next.objects.push({ ...op.object, id: objId });
        break;
      }
      case 'remove_object':
        next.objects = next.objects.filter((x) => x.id !== op.id);
        next.connections = next.connections.filter((c) => c.from !== op.id && c.to !== op.id);
        break;
      case 'add_connection':
        next.connections.push(op.connection);
        break;
      case 'remove_connection':
        next.connections = next.connections.filter(
          (c) => !((c.from === op.from && c.to === op.to) || (c.from === op.to && c.to === op.from)),
        );
        break;
      case 'update_connection': {
        const c = next.connections.find(
          (x) => (x.from === op.from && x.to === op.to) || (x.from === op.to && x.to === op.from),
        );
        if (c) Object.assign(c, op.changes);
        else notes.push(`No connection ${op.from} → ${op.to} to update.`);
        break;
      }
      case 'set_model':
        next.model = op.model;
        break;
      case 'set_meta':
        if (op.title) next.title = op.title;
        if (op.description) next.description = op.description;
        if (op.explanation) next.explanation = op.explanation;
        break;
    }
  }
  return { config: next, notes };
}

export function param(config: SimulationConfig, key: string, fallback: number): number {
  const v = (config.parameters as Record<string, unknown>)[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}
