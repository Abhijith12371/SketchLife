// N-body gravity with a symplectic (kick–drift–kick leapfrog) integrator.
// Units are screen-scaled: px, seconds and "mass units"; G is chosen so a
// planet 120 px from a 1000-mass star takes about 5 s per orbit.

import type { SimObject, SimulationConfig } from '../schema';
import { param } from '../schema';
import { dist, type P } from '../sketch/geometry';
import { PALETTE, SERIES_COLORS, SimEngine, drawLabel, fmt, type Readout, type Sample, type SeriesInfo } from './engine';
import { hexA } from './physics';

export const G_BASE = 3000;
const SUBSTEP = 1 / 600;
const SOFTENING2 = 4;

interface OBody {
  id: string;
  obj: SimObject;
  x: number;
  y: number;
  vx: number;
  vy: number;
  m: number;
  r: number;
  color: string;
  alive: boolean;
  trail: P[];
  // orbit period measurement around its primary
  parent?: string;
  lastAngle?: number;
  swept: number;
  sweepStart: number;
  periods: number[];
}

export class OrbitalEngine extends SimEngine {
  bodies: OBody[] = [];
  stars: { x: number; y: number; r: number; a: number }[] = [];
  events: string[] = [];
  drag: { id: string; offset: P } | null = null;
  private acc = 0;
  private trailTimer = 0;

  constructor(config: SimulationConfig) {
    super(config);
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 140; i++) this.stars.push({ x: rnd() * this.world.width, y: rnd() * this.world.height, r: rnd() * 1.2 + 0.2, a: rnd() * 0.5 + 0.15 });
    this.build();
  }

  get G() {
    return G_BASE * param(this.config, 'gravityStrength', 1);
  }

  private build() {
    const colors = ['#38bdf8', '#f97316', '#a78bfa', '#34d399', '#f472b6', '#facc15'];
    let ci = 0;
    this.bodies = this.config.objects
      .filter((o) => ['star', 'planet', 'moon', 'circle'].includes(o.type))
      .map((o) => ({
        id: o.id,
        obj: o,
        x: o.position.x,
        y: o.position.y,
        vx: 0,
        vy: 0,
        m: o.mass ?? (o.type === 'star' ? 1000 : o.type === 'moon' ? 0.5 : 10),
        r: o.radius ?? (o.type === 'star' ? 30 : o.type === 'moon' ? 4 : 10),
        color: o.color ?? (o.type === 'star' ? '#fbbf24' : colors[ci++ % colors.length]),
        alive: true,
        trail: [],
        swept: 0,
        sweepStart: 0,
        periods: [],
      }));

    // initial velocities: drawn velocity, or a circular orbit around the primary
    const byMass = [...this.bodies].sort((a, b) => b.m - a.m);
    for (const b of byMass) {
      b.parent = this.primaryOf(b)?.id;
      if (b.obj.velocity) {
        b.vx = b.obj.velocity.x;
        b.vy = b.obj.velocity.y;
        continue;
      }
      const p = b.parent ? this.get(b.parent) : undefined;
      if (!p) continue;
      this.circularize(b, p);
    }
    // remove net drift so the system stays centred
    const M = this.bodies.reduce((s, b) => s + b.m, 0);
    const px = this.bodies.reduce((s, b) => s + b.m * b.vx, 0) / M;
    const py = this.bodies.reduce((s, b) => s + b.m * b.vy, 0) / M;
    for (const b of this.bodies) { b.vx -= px; b.vy -= py; }
    if (!this.selected) this.selected = this.bodies.find((b) => b.obj.type === 'planet')?.id ?? this.bodies[0]?.id ?? null;
  }

  private get(id: string) {
    return this.bodies.find((b) => b.id === id && b.alive);
  }

  /** The body that dominates this one's motion: an explicit orbit link, else the strongest pull from a heavier body. */
  private primaryOf(b: OBody): OBody | undefined {
    const link = this.config.connections.find((c) => c.type === 'orbit' && c.from === b.id);
    if (link) {
      const p = this.get(link.to);
      if (p) return p;
    }
    let best: OBody | undefined, bestPull = 0;
    for (const o of this.bodies) {
      if (o === b || !o.alive || o.m <= b.m) continue;
      const pull = o.m / Math.max(1, (o.x - b.x) ** 2 + (o.y - b.y) ** 2);
      if (pull > bestPull) { bestPull = pull; best = o; }
    }
    return best;
  }

  private circularize(b: OBody, p: OBody) {
    const dx = b.x - p.x, dy = b.y - p.y;
    const d = Math.hypot(dx, dy) || 1;
    const v = Math.sqrt((this.G * (p.m + b.m)) / d);
    // counter-clockwise on screen
    b.vx = p.vx + (dy / d) * v;
    b.vy = p.vy - (dx / d) * v;
  }

  step(dt: number) {
    this.acc += dt * param(this.config, 'timeScale', 1);
    let n = 0;
    while (this.acc >= SUBSTEP && n < 20000) {
      this.leapfrog(SUBSTEP);
      this.acc -= SUBSTEP;
      this.time += SUBSTEP;
      n++;
    }
    this.trailTimer += dt;
    if (this.trailTimer > 1 / 40) {
      this.trailTimer = 0;
      for (const b of this.bodies) {
        if (!b.alive || b.obj.type === 'star') continue;
        b.trail.push({ x: b.x, y: b.y });
        if (b.trail.length > 500) b.trail.shift();
      }
    }
  }

  private accel(): { ax: number; ay: number }[] {
    const G = this.G;
    const acc = this.bodies.map(() => ({ ax: 0, ay: 0 }));
    for (let i = 0; i < this.bodies.length; i++) {
      const a = this.bodies[i];
      if (!a.alive) continue;
      for (let j = i + 1; j < this.bodies.length; j++) {
        const b = this.bodies[j];
        if (!b.alive) continue;
        const dx = b.x - a.x, dy = b.y - a.y;
        const r2 = dx * dx + dy * dy + SOFTENING2;
        const inv = G / (r2 * Math.sqrt(r2));
        acc[i].ax += dx * inv * b.m;
        acc[i].ay += dy * inv * b.m;
        acc[j].ax -= dx * inv * a.m;
        acc[j].ay -= dy * inv * a.m;
      }
    }
    return acc;
  }

  private leapfrog(h: number) {
    const dragged = this.drag?.id;
    let acc = this.accel();
    this.bodies.forEach((b, i) => {
      if (!b.alive || b.id === dragged) return;
      b.vx += acc[i].ax * h * 0.5;
      b.vy += acc[i].ay * h * 0.5;
      b.x += b.vx * h;
      b.y += b.vy * h;
    });
    acc = this.accel();
    this.bodies.forEach((b, i) => {
      if (!b.alive || b.id === dragged) return;
      b.vx += acc[i].ax * h * 0.5;
      b.vy += acc[i].ay * h * 0.5;
    });
    this.collisions();
    this.measure();
  }

  private collisions() {
    for (const a of this.bodies) {
      if (!a.alive) continue;
      for (const b of this.bodies) {
        if (a === b || !b.alive) continue;
        if (Math.hypot(a.x - b.x, a.y - b.y) < (a.r + b.r) * 0.7) {
          const [big, small] = a.m >= b.m ? [a, b] : [b, a];
          const M = big.m + small.m;
          big.vx = (big.vx * big.m + small.vx * small.m) / M;
          big.vy = (big.vy * big.m + small.vy * small.m) / M;
          big.m = M;
          small.alive = false;
          this.events.push(`${small.obj.label || small.id} crashed into ${big.obj.label || big.id}.`);
        }
      }
      if (a.alive && Math.hypot(a.x - this.world.width / 2, a.y - this.world.height / 2) > 5000) {
        a.alive = false;
        this.events.push(`${a.obj.label || a.id} escaped the system.`);
      }
    }
  }

  private measure() {
    for (const b of this.bodies) {
      if (!b.alive || !b.parent) continue;
      const p = this.get(b.parent);
      if (!p) continue;
      const ang = Math.atan2(b.y - p.y, b.x - p.x);
      if (b.lastAngle !== undefined) {
        let d = ang - b.lastAngle;
        if (d > Math.PI) d -= 2 * Math.PI;
        if (d < -Math.PI) d += 2 * Math.PI;
        b.swept += d;
        if (Math.abs(b.swept) >= 2 * Math.PI) {
          b.periods.push(this.time - b.sweepStart);
          if (b.periods.length > 4) b.periods.shift();
          b.swept = 0;
          b.sweepStart = this.time;
        }
      } else b.sweepStart = this.time;
      b.lastAngle = ang;
    }
  }

  /* ------------------------------------------------------------- live edits */

  setParameter(key: string, value: number | boolean) {
    (this.config.parameters as Record<string, number | boolean>)[key] = value;
    return ['gravityStrength', 'timeScale', 'showTrails'].includes(key);
  }

  updateObject(id: string, changes: Partial<SimObject>) {
    const b = this.bodies.find((x) => x.id === id);
    if (!b) return false;
    if (changes.position || changes.type || changes.velocity) return false;
    Object.assign(b.obj, changes);
    if (changes.mass !== undefined) b.m = changes.mass;
    if (changes.radius !== undefined) b.r = changes.radius;
    if (changes.color) b.color = changes.color;
    return true;
  }

  /* ------------------------------------------------------------- pointer */

  hitTest(p: P) {
    let best: OBody | undefined, bestD = Infinity;
    for (const b of this.bodies) {
      if (!b.alive) continue;
      const d = Math.hypot(p.x - b.x, p.y - b.y);
      if (d < b.r + 10 && d < bestD) { bestD = d; best = b; }
    }
    return best?.id ?? null;
  }

  pointerDown(p: P) {
    const id = this.hitTest(p);
    if (!id) return null;
    this.selected = id;
    const b = this.get(id)!;
    this.drag = { id, offset: { x: p.x - b.x, y: p.y - b.y } };
    return id;
  }

  pointerMove(p: P) {
    if (!this.drag) return;
    const b = this.get(this.drag.id);
    if (!b) return;
    b.x = p.x - this.drag.offset.x;
    b.y = p.y - this.drag.offset.y;
    b.trail = [];
  }

  pointerUp() {
    if (!this.drag) return;
    const b = this.get(this.drag.id);
    this.drag = null;
    if (!b || b.obj.type === 'star') return;
    // drop it into a fresh circular orbit around whatever now dominates it
    const p = this.primaryOf(b);
    if (p) {
      b.parent = p.id;
      this.circularize(b, p);
      b.periods = [];
      b.swept = 0;
      b.lastAngle = undefined;
    }
  }

  /* ------------------------------------------------------------- read-outs */

  series(): SeriesInfo[] {
    return [
      { key: 'distance', label: 'Distance to primary', unit: 'px', color: SERIES_COLORS[0] },
      { key: 'speed', label: 'Orbital speed', unit: 'px/s', color: SERIES_COLORS[1] },
    ];
  }

  sample(): Sample {
    const b = (this.selected ? this.get(this.selected) : undefined) ?? this.bodies.find((x) => x.alive && x.parent);
    const p = b?.parent ? this.get(b.parent) : undefined;
    if (!b || !p) return { t: this.time };
    return { t: this.time, distance: dist(b, p), speed: Math.hypot(b.vx - p.vx, b.vy - p.vy) };
  }

  readouts(): Readout[] {
    return this.bodies.filter((b) => b.alive).map((b) => {
      const p = b.parent ? this.get(b.parent) : undefined;
      const values = [{ name: 'mass', value: fmt(b.m, 1) }];
      if (p) {
        const r = dist(b, p);
        const predicted = 2 * Math.PI * Math.sqrt(r ** 3 / (this.G * (p.m + b.m)));
        values.push({ name: `distance to ${p.obj.label || p.id}`, value: `${fmt(r, 0)} px` });
        values.push({ name: 'speed', value: `${fmt(Math.hypot(b.vx - p.vx, b.vy - p.vy), 1)} px/s` });
        values.push({ name: 'Kepler period (circular)', value: `${fmt(predicted, 2)} s` });
        if (b.periods.length) values.push({ name: 'measured period', value: `${fmt(b.periods[b.periods.length - 1], 2)} s` });
      }
      return { id: b.id, label: b.obj.label || b.id, values };
    });
  }

  warnings() {
    const w = [...this.events.slice(-3)];
    if (this.bodies.length < 2) w.push('An orbit needs at least two bodies.');
    if (param(this.config, 'gravityStrength', 1) === 0) w.push('Gravity is switched off — bodies fly in straight lines.');
    return w;
  }

  /* ------------------------------------------------------------- drawing */

  draw(ctx: CanvasRenderingContext2D) {
    const { width: w, height: h } = this.world;
    ctx.fillStyle = '#06070b';
    ctx.fillRect(0, 0, w, h);
    for (const s of this.stars) {
      ctx.fillStyle = `rgba(226,232,240,${s.a})`;
      ctx.fillRect(s.x, s.y, s.r, s.r);
    }
    const trails = (this.config.parameters as Record<string, unknown>).showTrails !== false;
    for (const b of this.bodies) {
      if (!b.alive || !trails || b.trail.length < 2) continue;
      for (let i = 1; i < b.trail.length; i++) {
        ctx.strokeStyle = hexA(b.color, (i / b.trail.length) * 0.55);
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(b.trail[i - 1].x, b.trail[i - 1].y);
        ctx.lineTo(b.trail[i].x, b.trail[i].y);
        ctx.stroke();
      }
    }
    for (const b of this.bodies) {
      if (!b.alive) continue;
      if (b.obj.type === 'star') {
        const g = ctx.createRadialGradient(b.x, b.y, b.r * 0.2, b.x, b.y, b.r * 2.6);
        g.addColorStop(0, hexA(b.color, 0.9));
        g.addColorStop(0.4, hexA(b.color, 0.25));
        g.addColorStop(1, hexA(b.color, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r * 2.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      const g2 = ctx.createRadialGradient(b.x - b.r * 0.4, b.y - b.r * 0.4, b.r * 0.1, b.x, b.y, b.r);
      g2.addColorStop(0, '#ffffff');
      g2.addColorStop(0.25, b.color);
      g2.addColorStop(1, hexA(b.color, 0.55));
      ctx.fillStyle = g2;
      ctx.fill();
      if (b.id === this.selected) {
        ctx.strokeStyle = PALETTE.cyan;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r + 6, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (b.obj.type !== 'moon' || b.id === this.selected) drawLabel(ctx, b.obj.label || b.id, b.x, b.y + b.r + 14, b.id === this.selected ? PALETTE.cyan : PALETTE.muted);
    }
  }
}
