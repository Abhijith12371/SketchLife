// Kinematic gear trains: meshing gears counter-rotate with ω₂ = −ω₁ r₁/r₂,
// belts keep the direction, axles lock two wheels together. An inconsistent
// loop (e.g. three gears meshed in a triangle) is detected as a jam.

import type { SimObject, SimulationConfig } from '../schema';
import { param } from '../schema';
import { dist, type P } from '../sketch/geometry';
import { PALETTE, SERIES_COLORS, SimEngine, drawGrid, drawLabel, fmt, type Readout, type Sample, type SeriesInfo } from './engine';
import { hexA } from './physics';

const RPM = (2 * Math.PI) / 60; // rad/s per rpm

export interface GearSolution {
  omega: Record<string, number>; // rad/s, positive = clockwise on screen
  jammed: boolean;
  driverId?: string;
  issues: string[];
}

const wheels = (cfg: SimulationConfig) => cfg.objects.filter((o) => o.type === 'gear' || o.type === 'pulley');

export function solveGears(cfg: SimulationConfig): GearSolution {
  const ws = wheels(cfg);
  const byId = new Map(ws.map((w) => [w.id, w]));
  const omega: Record<string, number> = {};
  const issues: string[] = [];
  const drivers = ws.filter((w) => typeof w.rpm === 'number' && w.rpm !== 0);
  const driver = drivers[0] ?? ws[0];
  if (!driver) return { omega, jammed: false, issues: ['No gears to turn.'] };
  const motorRpm = (cfg.parameters as Record<string, unknown>).motorRpm;
  const rpm = typeof motorRpm === 'number' ? motorRpm : driver.rpm ?? 30;

  const edges = cfg.connections.filter((c) => ['mesh', 'belt', 'axle'].includes(c.type) && byId.has(c.from) && byId.has(c.to));
  const queue: string[] = [driver.id];
  omega[driver.id] = rpm * RPM;
  let jammed = false;
  while (queue.length) {
    const id = queue.shift()!;
    const a = byId.get(id)!;
    for (const e of edges) {
      if (e.from !== id && e.to !== id) continue;
      const otherId = e.from === id ? e.to : e.from;
      const b = byId.get(otherId)!;
      const ra = a.radius ?? 30, rb = b.radius ?? 30;
      const w = e.type === 'axle' ? omega[id] : e.type === 'belt' ? (omega[id] * ra) / rb : (-omega[id] * ra) / rb;
      if (omega[otherId] === undefined) {
        omega[otherId] = w;
        queue.push(otherId);
      } else if (Math.abs(omega[otherId] - w) > 1e-6 * Math.max(1, Math.abs(w))) {
        jammed = true;
      }
    }
  }
  // extra drivers that disagree with the first one also jam the train
  for (const d of drivers.slice(1)) if (omega[d.id] !== undefined && Math.abs(omega[d.id] - (d.rpm ?? 0) * RPM) > 1e-6) jammed = true;
  if (jammed) {
    issues.push('The gear train is jammed: some gears would have to turn in two directions at once (an odd loop of meshed gears).');
    for (const k of Object.keys(omega)) omega[k] = 0;
  }
  for (const w of ws) if (omega[w.id] === undefined) {
    omega[w.id] = 0;
    if (w.id !== driver.id) issues.push(`${w.label || w.id} isn't connected to the motor, so it stays still.`);
  }
  return { omega, jammed, driverId: driver.id, issues };
}

export class MechanicalEngine extends SimEngine {
  solution: GearSolution;
  angle = new Map<string, number>();
  beltPhase = 0;

  constructor(config: SimulationConfig) {
    super(config);
    this.solution = solveGears(this.config);
    this.selected = this.solution.driverId ?? null;
    // offset meshed partners by half a tooth so teeth interleave
    const byId = new Map(wheels(this.config).map((w) => [w.id, w]));
    for (const c of this.config.connections) {
      if (c.type !== 'mesh') continue;
      const a = byId.get(c.from), b = byId.get(c.to);
      if (!a || !b) continue;
      const toward = Math.atan2(a.position.y - b.position.y, a.position.x - b.position.x);
      const teeth = b.teeth ?? Math.max(6, Math.round((b.radius ?? 30) / 3.3));
      this.angle.set(b.id, toward + Math.PI / teeth);
    }
  }

  step(dt: number) {
    const ts = param(this.config, 'timeScale', 1);
    this.time += dt * ts;
    for (const [id, w] of Object.entries(this.solution.omega)) this.angle.set(id, (this.angle.get(id) ?? 0) + w * dt * ts);
    this.beltPhase += dt * ts;
  }

  setParameter(key: string, value: number | boolean) {
    (this.config.parameters as Record<string, number | boolean>)[key] = value;
    if (key === 'motorRpm') this.solution = solveGears(this.config);
    return true;
  }

  updateObject(id: string, changes: Partial<SimObject>) {
    const o = this.config.objects.find((x) => x.id === id);
    if (!o || changes.position) return false;
    Object.assign(o, changes);
    this.solution = solveGears(this.config);
    return true;
  }

  hitTest(p: P) {
    for (const w of wheels(this.config)) if (dist(p, w.position) < (w.radius ?? 30)) return w.id;
    return null;
  }

  pointerDown(p: P) {
    const id = this.hitTest(p);
    if (id) this.selected = id;
    return id;
  }

  series(): SeriesInfo[] {
    return wheels(this.config).slice(0, 6).map((w, i) => ({ key: `rpm_${w.id}`, label: `${w.label || w.id}`, unit: 'rpm', color: SERIES_COLORS[i % SERIES_COLORS.length] }));
  }

  sample(): Sample {
    const s: Sample = { t: this.time };
    for (const w of wheels(this.config)) s[`rpm_${w.id}`] = (this.solution.omega[w.id] ?? 0) / RPM;
    return s;
  }

  readouts(): Readout[] {
    return wheels(this.config).map((w) => {
      const rpm = (this.solution.omega[w.id] ?? 0) / RPM;
      const values = [
        { name: 'speed', value: `${fmt(Math.abs(rpm), 1)} rpm` },
        { name: 'direction', value: Math.abs(rpm) < 1e-6 ? 'still' : rpm > 0 ? 'clockwise' : 'anticlockwise' },
        { name: 'radius', value: `${fmt(w.radius ?? 30, 0)} px` },
      ];
      if (w.type === 'gear') values.push({ name: 'teeth', value: String(w.teeth ?? Math.round((w.radius ?? 30) / 3.3)) });
      return { id: w.id, label: w.label || w.id, values };
    });
  }

  warnings() {
    return this.solution.issues;
  }

  draw(ctx: CanvasRenderingContext2D) {
    const { width: w, height: h } = this.world;
    drawGrid(ctx, w, h, 20);
    const byId = new Map(wheels(this.config).map((x) => [x.id, x]));

    // belts (external tangents) with moving dashes
    for (const c of this.config.connections) {
      if (c.type !== 'belt') continue;
      const a = byId.get(c.from), b = byId.get(c.to);
      if (!a || !b) continue;
      const ra = a.radius ?? 30, rb = b.radius ?? 30;
      const d = dist(a.position, b.position);
      const base = Math.atan2(b.position.y - a.position.y, b.position.x - a.position.x);
      const off = Math.acos(Math.max(-1, Math.min(1, (ra - rb) / d)));
      const surfaceSpeed = Math.abs((this.solution.omega[a.id] ?? 0) * ra);
      for (const s of [1, -1]) {
        const t = base + s * off;
        ctx.beginPath();
        ctx.moveTo(a.position.x + Math.cos(t) * ra, a.position.y + Math.sin(t) * ra);
        ctx.lineTo(b.position.x + Math.cos(t) * rb, b.position.y + Math.sin(t) * rb);
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.setLineDash([8, 10]);
        ctx.lineDashOffset = -this.beltPhase * surfaceSpeed * s * Math.sign(this.solution.omega[a.id] ?? 0);
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }

    for (const g of wheels(this.config)) {
      const r = g.radius ?? 30;
      const ang = this.angle.get(g.id) ?? 0;
      const color = g.color ?? PALETTE.violetSoft;
      const sel = g.id === this.selected;
      ctx.save();
      ctx.translate(g.position.x, g.position.y);
      ctx.rotate(ang);
      ctx.beginPath();
      if (g.type === 'gear') {
        const teeth = g.teeth ?? Math.max(6, Math.round(r / 3.3));
        const depth = Math.min(8, r * 0.18);
        for (let i = 0; i < teeth; i++) {
          const a0 = (i / teeth) * Math.PI * 2;
          const step = (Math.PI * 2) / teeth;
          const pts = [[a0, r - depth], [a0 + step * 0.15, r], [a0 + step * 0.45, r], [a0 + step * 0.6, r - depth]];
          for (const [a, rr] of pts) ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        ctx.closePath();
      } else {
        ctx.arc(0, 0, r, 0, Math.PI * 2);
      }
      ctx.fillStyle = hexA(color, 0.18);
      ctx.fill();
      ctx.strokeStyle = sel ? '#ffffff' : color;
      ctx.lineWidth = 2;
      ctx.stroke();
      // spokes + hub
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 0.18, Math.sin(a) * r * 0.18);
        ctx.lineTo(Math.cos(a) * r * 0.7, Math.sin(a) * r * 0.7);
        ctx.strokeStyle = hexA(color, 0.7);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, Math.max(4, r * 0.14), 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
      const rpm = (this.solution.omega[g.id] ?? 0) / RPM;
      drawLabel(ctx, `${g.label || g.id} · ${fmt(Math.abs(rpm), 0)} rpm ${Math.abs(rpm) < 1e-6 ? '' : rpm > 0 ? '↻' : '↺'}`, g.position.x, g.position.y + r + 16, sel ? PALETTE.cyan : PALETTE.muted);
    }
    if (this.solution.jammed) drawLabel(ctx, '⚠ JAMMED — an odd loop of meshed gears cannot turn', w / 2, 24, PALETTE.rose);
  }
}
