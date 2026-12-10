// Rigid-body mechanics on top of Matter.js, with SI units.
//
//   • 1 m = pixelsPerMeter px (default 100)
//   • gravity in m/s², masses in kg, velocities in m/s
//   • springs are real Hooke's-law springs (k in N/m, damping in N·s/m),
//     applied as forces every step, so T = 2π√(m/k) holds
//   • rods and ropes are inextensible Matter constraints

import Matter from 'matter-js';
import decomp from 'poly-decomp';
import type { Connection, SimObject, SimulationConfig } from '../schema';
import { param } from '../schema';
import { clamp, dist, type P } from '../sketch/geometry';
import { PALETTE, SERIES_COLORS, SimEngine, drawGrid, drawLabel, drawSpring, fmt, type Readout, type Sample, type SeriesInfo } from './engine';

const { Engine, Bodies, Body, Composite, Constraint, Events, Query, Vertices, Common } = Matter;
Common.setDecomp(decomp);

const STEP = 1 / 120; // s of simulated time per Matter update
const DYNAMIC_COLORS = ['#22d3ee', '#a78bfa', '#fbbf24', '#34d399', '#fb7185', '#60a5fa'];

interface End {
  body?: Matter.Body;
  point: P; // world point (no body) or offset from body centre
}

interface Spring {
  conn: Connection;
  a: End;
  b: End;
}

export class PhysicsEngine extends SimEngine {
  engine = Engine.create({ positionIterations: 10, velocityIterations: 8, constraintIterations: 6 });
  bodies = new Map<string, Matter.Body>();
  anchors = new Map<string, P>();
  constraints: { conn: Connection; c: Matter.Constraint }[] = [];
  springs: Spring[] = [];
  trails = new Map<string, P[]>();
  drag: { id: string; offset: P; constraint?: Matter.Constraint } | null = null;
  bounds: Matter.Body[] = [];
  acc = 0;
  trailTimer = 0;
  // period measurement for the selected body
  private lastVxSign = 0;
  private crossings: number[] = [];

  constructor(config: SimulationConfig) {
    super(config);
    this.build();
    Events.on(this.engine, 'beforeUpdate', () => this.applyForces());
  }

  get ppm() {
    return param(this.config, 'pixelsPerMeter', 100);
  }
  get g() {
    return param(this.config, 'gravity', 9.81);
  }

  /* ------------------------------------------------------------- building */

  private build() {
    const cfg = this.config;
    this.engine.gravity.x = 0;
    this.engine.gravity.scale = 0.001;
    this.engine.gravity.y = (this.g * this.ppm) / 1000;

    const airDamping = param(cfg, 'damping', 0);
    const globalFriction = (cfg.parameters as Record<string, unknown>).friction;
    let colorIndex = 0;

    for (const o of cfg.objects) {
      if (o.type === 'anchor') {
        this.anchors.set(o.id, { ...o.position });
        continue;
      }
      const isStatic = !!o.isStatic || o.type === 'ground' || o.type === 'wall' || o.type === 'ramp';
      const opts: Matter.IBodyDefinition = {
        isStatic,
        restitution: o.restitution ?? 0.3,
        friction: o.friction ?? (typeof globalFriction === 'number' ? globalFriction : 0.3),
        frictionStatic: (o.friction ?? 0.3) * 1.2 + 0.05,
        frictionAir: airDamping,
        angle: ((o.angle ?? 0) * Math.PI) / 180,
        label: o.id,
      };
      let body: Matter.Body | null = null;
      switch (o.type) {
        case 'circle':
        case 'planet':
        case 'moon':
        case 'star':
          body = Bodies.circle(o.position.x, o.position.y, o.radius ?? 20, opts);
          break;
        case 'box':
        case 'ground':
        case 'wall':
        case 'ramp':
          body = Bodies.rectangle(o.position.x, o.position.y, o.width ?? (o.type === 'box' ? 40 : 200), o.height ?? (o.type === 'box' ? 40 : 20), opts as Matter.IChamferableBodyDefinition);
          break;
        case 'polygon':
          body = polygonBody(o, opts);
          break;
        default:
          continue; // non-mechanical objects are ignored here
      }
      if (!body) continue;
      if (!isStatic) {
        Body.setMass(body, o.mass ?? 1);
        if (o.velocity) Body.setVelocity(body, { x: (o.velocity.x * this.ppm) / 60, y: (o.velocity.y * this.ppm) / 60 });
        body.plugin.color = o.color ?? DYNAMIC_COLORS[colorIndex++ % DYNAMIC_COLORS.length];
      }
      body.plugin.id = o.id;
      this.bodies.set(o.id, body);
      Composite.add(this.engine.world, body);
    }

    for (const c of cfg.connections) this.buildConnection(c);
    this.buildBounds();
    if (!this.selected) this.selected = this.firstDynamic() ?? null;
  }

  private buildBounds() {
    for (const b of this.bounds) Composite.remove(this.engine.world, b);
    this.bounds = [];
    if ((this.config.parameters as Record<string, unknown>).bounds === false) return;
    const { width: w, height: h } = this.world;
    const t = 400;
    const opts = { isStatic: true, friction: 0.4, restitution: 0.3, label: '__bounds' };
    this.bounds = [
      Bodies.rectangle(w / 2, h + t / 2, w + 2 * t, t, opts),
      Bodies.rectangle(-t / 2, h / 2 - h, t, h * 4, opts),
      Bodies.rectangle(w + t / 2, h / 2 - h, t, h * 4, opts),
    ];
    Composite.add(this.engine.world, this.bounds);
  }

  private end(id: string): End | null {
    const anchor = this.anchors.get(id);
    if (anchor) return { point: { ...anchor } };
    const body = this.bodies.get(id);
    if (!body) return null;
    return { body, point: { x: 0, y: 0 } };
  }

  private buildConnection(c: Connection) {
    const a = this.end(c.from);
    const b = this.end(c.to);
    if (!a || !b) return;
    const worldOf = (e: End) => (e.body ? { x: e.body.position.x + e.point.x, y: e.body.position.y + e.point.y } : e.point);

    if (c.type === 'spring') {
      this.springs.push({ conn: { ...c, length: c.length ?? dist(worldOf(a), worldOf(b)) }, a, b });
      return;
    }
    if (c.type === 'pivot') {
      // pin the movable end to the other end's position (or to its own centre if both are bodies)
      const movable = a.body && !a.body.isStatic ? a : b;
      const other = movable === a ? b : a;
      const pin = other.body ? other.body.position : other.point;
      const mb = movable.body!;
      const constraint = Constraint.create({
        bodyA: mb,
        pointA: { x: pin.x - mb.position.x, y: pin.y - mb.position.y },
        bodyB: other.body,
        pointB: other.body ? { x: 0, y: 0 } : { ...pin },
        length: 0,
        stiffness: 1,
      });
      this.constraints.push({ conn: c, c: constraint });
      Composite.add(this.engine.world, constraint);
      return;
    }
    if (c.type !== 'rod' && c.type !== 'rope') return;

    // If a rod's length was specified (e.g. "make the pendulum longer"), move
    // the free end along the rod so the constraint starts satisfied.
    const pa = worldOf(a), pb = worldOf(b);
    const current = dist(pa, pb);
    let length = c.length ?? current;
    if (c.length && Math.abs(c.length - current) > 1 && current > 0) {
      const mover = b.body && !b.body.isStatic ? b.body : a.body && !a.body.isStatic ? a.body : null;
      if (mover) {
        const fixed = mover === b.body ? pa : pb;
        const k = c.length / current;
        Body.setPosition(mover, { x: fixed.x + (mover.position.x - fixed.x) * k, y: fixed.y + (mover.position.y - fixed.y) * k });
      } else length = current;
    }
    const constraint = Constraint.create({
      bodyA: a.body,
      pointA: a.body ? a.point : pa,
      bodyB: b.body,
      pointB: b.body ? b.point : pb,
      length,
      stiffness: 1,
      damping: 0,
    });
    this.constraints.push({ conn: c, c: constraint });
    Composite.add(this.engine.world, constraint);
  }

  private firstDynamic(): string | undefined {
    for (const [id, b] of this.bodies) if (!b.isStatic) return id;
    return undefined;
  }

  /* ------------------------------------------------------------- stepping */

  private applyForces() {
    const ppm = this.ppm;
    for (const s of this.springs) {
      const pa = s.a.body ? { x: s.a.body.position.x + s.a.point.x, y: s.a.body.position.y + s.a.point.y } : s.a.point;
      const pb = s.b.body ? { x: s.b.body.position.x + s.b.point.x, y: s.b.body.position.y + s.b.point.y } : s.b.point;
      const dx = pb.x - pa.x, dy = pb.y - pa.y;
      const len = Math.hypot(dx, dy) || 1e-6;
      const ux = dx / len, uy = dy / len;
      const extension = (len - (s.conn.length ?? len)) / ppm; // m
      const va = s.a.body ? Body.getVelocity(s.a.body) : { x: 0, y: 0 };
      const vb = s.b.body ? Body.getVelocity(s.b.body) : { x: 0, y: 0 };
      const vRel = (((vb.x - va.x) * ux + (vb.y - va.y) * uy) * 60) / ppm; // m/s along spring
      const k = s.conn.stiffness ?? 20;
      const c = s.conn.damping ?? 0;
      const F = k * extension + c * vRel; // N, positive = pull together
      const f = (F * ppm) / 1e6; // Matter force units (see header)
      if (s.a.body && !s.a.body.isStatic) Body.applyForce(s.a.body, s.a.body.position, { x: f * ux, y: f * uy });
      if (s.b.body && !s.b.body.isStatic) Body.applyForce(s.b.body, s.b.body.position, { x: -f * ux, y: -f * uy });
    }
    for (const o of this.config.objects) {
      if (!o.angularVelocity) continue;
      const b = this.bodies.get(o.id);
      if (b && !b.isStatic) Body.setAngularVelocity(b, o.angularVelocity / 60);
    }
  }

  step(dt: number) {
    this.acc += dt;
    let n = 0;
    while (this.acc >= STEP && n < 600) {
      Engine.update(this.engine, STEP * 1000);
      this.acc -= STEP;
      this.time += STEP;
      n++;
      this.trackPeriod();
    }
    this.trailTimer += dt;
    if (this.trailTimer > 1 / 30) {
      this.trailTimer = 0;
      for (const [id, b] of this.bodies) {
        if (b.isStatic) continue;
        const t = this.trails.get(id) ?? [];
        t.push({ x: b.position.x, y: b.position.y });
        if (t.length > 240) t.shift();
        this.trails.set(id, t);
      }
    }
  }

  private trackPeriod() {
    const b = this.selected ? this.bodies.get(this.selected) : undefined;
    if (!b || b.isStatic) return;
    const v = Body.getVelocity(b);
    // oscillations along whichever axis moves most
    const comp = Math.abs(v.x) > Math.abs(v.y) * 0.5 ? v.x : v.y;
    if (Math.abs(comp) < 0.002) return; // ignore numerical noise near rest
    const s = Math.sign(comp);
    if (this.lastVxSign && s !== this.lastVxSign) {
      this.crossings.push(this.time);
      if (this.crossings.length > 6) this.crossings.shift();
    }
    this.lastVxSign = s;
  }

  measuredPeriod(): number | null {
    const c = this.crossings;
    if (c.length < 3) return null;
    const periods: number[] = [];
    for (let i = 2; i < c.length; i++) periods.push(c[i] - c[i - 2]);
    return periods.reduce((s, x) => s + x, 0) / periods.length;
  }

  /* ------------------------------------------------------------- live edits */

  setParameter(key: string, value: number | boolean) {
    (this.config.parameters as Record<string, number | boolean>)[key] = value;
    if (key === 'gravity' || key === 'pixelsPerMeter') {
      this.engine.gravity.y = (this.g * this.ppm) / 1000;
      return key === 'gravity';
    }
    if (key === 'damping' && typeof value === 'number') {
      for (const b of this.bodies.values()) b.frictionAir = value;
      return true;
    }
    if (key === 'friction' && typeof value === 'number') {
      for (const b of this.bodies.values()) b.friction = value;
      return true;
    }
    if (key === 'showTrails') return true;
    if (key === 'bounds') {
      this.buildBounds();
      return true;
    }
    return false;
  }

  updateObject(id: string, changes: Partial<SimObject>) {
    const o = this.config.objects.find((x) => x.id === id);
    const b = this.bodies.get(id);
    if (!o || !b) return false;
    const structural = ['position', 'radius', 'width', 'height', 'vertices', 'type', 'isStatic', 'angle'];
    if (Object.keys(changes).some((k) => structural.includes(k))) return false;
    Object.assign(o, changes);
    if (changes.mass !== undefined && !b.isStatic) Body.setMass(b, changes.mass);
    if (changes.friction !== undefined) b.friction = changes.friction;
    if (changes.restitution !== undefined) b.restitution = changes.restitution;
    if (changes.velocity && !b.isStatic) Body.setVelocity(b, { x: (changes.velocity.x * this.ppm) / 60, y: (changes.velocity.y * this.ppm) / 60 });
    if (changes.color) b.plugin.color = changes.color;
    return true;
  }

  /* ------------------------------------------------------------- pointer */

  hitTest(p: P): string | null {
    const all = [...this.bodies.values()];
    const hits = Query.point(all, p);
    const dyn = hits.find((b) => !b.isStatic) ?? hits[0];
    if (dyn) return dyn.plugin.id;
    for (const [id, a] of this.anchors) if (dist(a, p) < 12) return id;
    return null;
  }

  pointerDown(p: P) {
    const id = this.hitTest(p);
    if (!id) return null;
    this.selected = id;
    this.crossings = [];
    const b = this.bodies.get(id);
    if (b && !b.isStatic) {
      const offset = { x: p.x - b.position.x, y: p.y - b.position.y };
      if (this.running) {
        const c = Constraint.create({ pointA: { ...p }, bodyB: b, pointB: offset, length: 0, stiffness: 0.12, damping: 0.08 });
        Composite.add(this.engine.world, c);
        this.drag = { id, offset, constraint: c };
      } else {
        this.drag = { id, offset };
      }
    }
    return id;
  }

  pointerMove(p: P) {
    if (!this.drag) return;
    if (this.drag.constraint) {
      this.drag.constraint.pointA = { ...p };
      return;
    }
    const b = this.bodies.get(this.drag.id)!;
    Body.setPosition(b, { x: p.x - this.drag.offset.x, y: p.y - this.drag.offset.y });
    Body.setVelocity(b, { x: 0, y: 0 });
    this.trails.delete(this.drag.id);
  }

  pointerUp() {
    if (this.drag?.constraint) Composite.remove(this.engine.world, this.drag.constraint);
    this.drag = null;
  }

  /* ------------------------------------------------------------- read-outs */

  private stats(id: string | null) {
    const b = id ? this.bodies.get(id) : undefined;
    if (!b || b.isStatic) return null;
    const ppm = this.ppm;
    const v = Body.getVelocity(b);
    const vx = (v.x * 60) / ppm, vy = (-v.y * 60) / ppm;
    const speed = Math.hypot(vx, vy);
    const m = b.mass;
    const h = (this.world.height - b.position.y) / ppm;
    const ke = 0.5 * m * speed * speed;
    const pe = m * this.g * h;
    return { vx, vy, speed, h, x: b.position.x / ppm, ke, pe, m };
  }

  series(): SeriesInfo[] {
    return [
      { key: 'height', label: 'Height', unit: 'm', color: SERIES_COLORS[0] },
      { key: 'speed', label: 'Speed', unit: 'm/s', color: SERIES_COLORS[1] },
      { key: 'ke', label: 'Kinetic energy', unit: 'J', color: SERIES_COLORS[2] },
      { key: 'pe', label: 'Potential energy', unit: 'J', color: SERIES_COLORS[3] },
      { key: 'energy', label: 'Total energy', unit: 'J', color: SERIES_COLORS[4] },
    ];
  }

  /** The selected object, or the first moving one so charts work without a selection. */
  get tracked(): string | null {
    if (this.selected && this.stats(this.selected)) return this.selected;
    return this.config.objects.find((o) => this.stats(o.id))?.id ?? null;
  }

  sample(): Sample {
    const s = this.stats(this.tracked);
    if (!s) return { t: this.time };
    return { t: this.time, height: s.h, speed: s.speed, ke: s.ke, pe: s.pe, energy: s.ke + s.pe };
  }

  readouts(): Readout[] {
    const out: Readout[] = [];
    for (const o of this.config.objects) {
      const s = this.stats(o.id);
      if (!s) continue;
      const values = [
        { name: 'mass', value: `${fmt(s.m)} kg` },
        { name: 'speed', value: `${fmt(s.speed)} m/s` },
        { name: 'height', value: `${fmt(s.h)} m` },
        { name: 'kinetic energy', value: `${fmt(s.ke)} J` },
      ];
      if (o.id === this.selected) {
        const T = this.measuredPeriod();
        if (T && this.connectedToSomething(o.id)) values.push({ name: 'measured period', value: `${fmt(T)} s` });
      }
      out.push({ id: o.id, label: o.label || o.id, values });
    }
    return out;
  }

  private connectedToSomething(id: string) {
    return this.config.connections.some((c) => c.from === id || c.to === id);
  }

  warnings(): string[] {
    const w: string[] = [];
    if (this.bodies.size === 0) w.push('No mechanical objects to simulate.');
    if (![...this.bodies.values()].some((b) => !b.isStatic)) w.push('Everything is fixed in place, so nothing will move.');
    for (const b of this.bodies.values()) {
      if (!b.isStatic && (Math.abs(b.position.x) > 6000 || Math.abs(b.position.y) > 6000)) {
        w.push(`${b.plugin.id} has left the scene.`);
        break;
      }
    }
    if (Math.abs(this.g) > 50) w.push('Gravity is extreme; the simulation may become unstable.');
    return w;
  }

  /* ------------------------------------------------------------- drawing */

  draw(ctx: CanvasRenderingContext2D) {
    const { width: w, height: h } = this.world;
    drawGrid(ctx, w, h, this.ppm >= 40 ? this.ppm / 2 : this.ppm * 2);

    // scale bar
    ctx.strokeStyle = PALETTE.dim;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(16, h - 16);
    ctx.lineTo(16 + this.ppm, h - 16);
    ctx.stroke();
    drawLabel(ctx, '1 m', 16 + this.ppm / 2, h - 30, PALETTE.muted);

    if ((this.config.parameters as Record<string, unknown>).showTrails !== false) {
      for (const [id, trail] of this.trails) {
        const b = this.bodies.get(id);
        if (!b || trail.length < 2) continue;
        ctx.beginPath();
        trail.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.strokeStyle = hexA(b.plugin.color ?? PALETTE.cyan, 0.35);
        ctx.lineWidth = 2;
        ctx.setLineDash([2, 5]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    for (const b of this.bodies.values()) if (b.isStatic) this.drawBody(ctx, b);
    for (const { conn, c } of this.constraints) {
      const a = c.bodyA ? { x: c.bodyA.position.x + c.pointA.x, y: c.bodyA.position.y + c.pointA.y } : c.pointA;
      const b = c.bodyB ? { x: c.bodyB.position.x + c.pointB.x, y: c.bodyB.position.y + c.pointB.y } : c.pointB;
      if (conn.type === 'pivot') continue;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = conn.type === 'rope' ? '#c4a484' : PALETTE.ink;
      ctx.lineWidth = conn.type === 'rope' ? 2 : 3;
      ctx.stroke();
    }
    for (const s of this.springs) {
      const a = s.a.body ? s.a.body.position : s.a.point;
      const b = s.b.body ? s.b.body.position : s.b.point;
      drawSpring(ctx, a, b, PALETTE.cyan);
    }
    for (const b of this.bodies.values()) if (!b.isStatic) this.drawBody(ctx, b);
    for (const [id, a] of this.anchors) {
      ctx.beginPath();
      ctx.arc(a.x, a.y, 6, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.bg;
      ctx.fill();
      ctx.strokeStyle = id === this.selected ? PALETTE.cyan : PALETTE.ink;
      ctx.lineWidth = 2;
      ctx.stroke();
    }
    for (const { conn, c } of this.constraints) {
      if (conn.type !== 'pivot') continue;
      const p = c.bodyB ? c.bodyB.position : c.pointB;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
      ctx.fillStyle = PALETTE.ink;
      ctx.fill();
    }

    // velocity vector of the selection
    const sel = this.selected ? this.bodies.get(this.selected) : undefined;
    if (sel && !sel.isStatic) {
      const v = Body.getVelocity(sel);
      const scale = 6;
      if (Math.hypot(v.x, v.y) > 0.05) arrow(ctx, sel.position, { x: sel.position.x + v.x * scale, y: sel.position.y + v.y * scale }, PALETTE.amber);
    }

    for (const o of this.config.objects) {
      if (!o.label || o.type === 'ground') continue;
      const b = this.bodies.get(o.id);
      const p = b ? b.position : this.anchors.get(o.id);
      if (!p) continue;
      const r = b ? (b.bounds.max.y - b.bounds.min.y) / 2 : 6;
      drawLabel(ctx, o.label, p.x, p.y - r - 14, o.id === this.selected ? PALETTE.cyan : PALETTE.muted);
    }
  }

  private drawBody(ctx: CanvasRenderingContext2D, b: Matter.Body) {
    const parts = b.parts.length > 1 ? b.parts.slice(1) : [b];
    const selected = b.plugin.id === this.selected;
    const color: string = b.isStatic ? PALETTE.staticEdge : b.plugin.color;
    for (const part of parts) {
      ctx.beginPath();
      if (part.circleRadius && parts.length === 1) {
        ctx.arc(part.position.x, part.position.y, part.circleRadius, 0, Math.PI * 2);
      } else {
        part.vertices.forEach((v, i) => (i ? ctx.lineTo(v.x, v.y) : ctx.moveTo(v.x, v.y)));
        ctx.closePath();
      }
      ctx.fillStyle = b.isStatic ? PALETTE.static : hexA(color, 0.22);
      ctx.fill();
      ctx.strokeStyle = selected ? '#ffffff' : color;
      ctx.lineWidth = selected ? 2.5 : 2;
      ctx.stroke();
    }
    if (!b.isStatic && b.circleRadius) {
      // spoke shows rotation
      ctx.beginPath();
      ctx.moveTo(b.position.x, b.position.y);
      ctx.lineTo(b.position.x + Math.cos(b.angle) * b.circleRadius * 0.8, b.position.y + Math.sin(b.angle) * b.circleRadius * 0.8);
      ctx.strokeStyle = hexA(color, 0.8);
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  dispose() {
    Events.off(this.engine, 'beforeUpdate', undefined as never);
    Composite.clear(this.engine.world, false, true);
    Engine.clear(this.engine);
  }
}

function polygonBody(o: SimObject, opts: Matter.IBodyDefinition) {
  const verts = (o.vertices ?? []).map((v) => ({ x: v.x + o.position.x, y: v.y + o.position.y }));
  if (verts.length < 3) return null;
  try {
    const body = Bodies.fromVertices(o.position.x, o.position.y, [verts], opts);
    if (body && Number.isFinite(body.area) && body.area > 0) {
      // fromVertices centres on the centre of mass; keep the drawn placement
      const c = Vertices.centre(verts);
      Body.setPosition(body, { x: body.position.x + (c.x - o.position.x), y: body.position.y + (c.y - o.position.y) });
      return body;
    }
  } catch {
    /* fall through to the hull */
  }
  const hull = Vertices.hull(verts as unknown as Matter.Vector[] as never);
  return Bodies.fromVertices(o.position.x, o.position.y, [hull], opts);
}

export function hexA(hex: string, a: number) {
  if (!hex.startsWith('#') || hex.length !== 7) return hex;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${clamp(a, 0, 1)})`;
}

export function arrow(ctx: CanvasRenderingContext2D, a: P, b: P, color: string) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.lineTo(b.x - 9 * Math.cos(ang - 0.45), b.y - 9 * Math.sin(ang - 0.45));
  ctx.lineTo(b.x - 9 * Math.cos(ang + 0.45), b.y - 9 * Math.sin(ang + 0.45));
  ctx.closePath();
  ctx.fill();
}
