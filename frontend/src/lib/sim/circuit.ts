// DC circuit solver (nodal analysis) + animated renderer.
//
// Every component has two terminals, "a" and "b". A wire joins two terminals
// into one electrical node. Batteries are ideal sources (b = +) with a small
// internal resistance; bulbs and resistors are ohmic; switches are a 1 mΩ
// link when closed and absent when open. Missing terminals on a wire default
// to from.b → to.a, i.e. the wire follows the direction of current.

import type { Connection, SimObject, SimulationConfig } from '../schema';
import { param } from '../schema';
import type { P } from '../sketch/geometry';
import { PALETTE, SERIES_COLORS, SimEngine, drawGrid, drawLabel, fmt, type Readout, type Sample, type SeriesInfo } from './engine';
import { hexA } from './physics';

export const COMPONENT_TYPES = ['battery', 'bulb', 'resistor', 'switch'] as const;
const SHORT_CIRCUIT_AMPS = 20;

export interface CircuitSolution {
  ok: boolean;
  /** current through each component, flowing a → b inside it (A) */
  current: Record<string, number>;
  /** voltage across each component, V(a) − V(b) (V) */
  voltage: Record<string, number>;
  power: Record<string, number>;
  nodeOf: Record<string, number>; // "id.a" → node index
  batteryCurrent: number;
  shortCircuit: boolean;
  issues: string[];
}

const comps = (cfg: SimulationConfig) => cfg.objects.filter((o) => (COMPONENT_TYPES as readonly string[]).includes(o.type));

export function wireTerminals(c: Connection): [string, string] {
  return [`${c.from}.${c.fromTerminal ?? 'b'}`, `${c.to}.${c.toTerminal ?? 'a'}`];
}

export function solveCircuit(cfg: SimulationConfig): CircuitSolution {
  const parts = comps(cfg);
  const issues: string[] = [];
  const parent: Record<string, string> = {};
  const find = (k: string): string => (parent[k] === undefined || parent[k] === k ? k : (parent[k] = find(parent[k])));
  const union = (a: string, b: string) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  for (const p of parts) for (const t of ['a', 'b']) parent[`${p.id}.${t}`] = `${p.id}.${t}`;
  const ids = new Set(parts.map((p) => p.id));
  for (const c of cfg.connections) {
    if (c.type !== 'wire' || !ids.has(c.from) || !ids.has(c.to)) continue;
    const [x, y] = wireTerminals(c);
    union(x, y);
  }

  const roots: Record<string, number> = {};
  const nodeOf: Record<string, number> = {};
  for (const p of parts) for (const t of ['a', 'b']) {
    const r = find(`${p.id}.${t}`);
    if (roots[r] === undefined) roots[r] = Object.keys(roots).length;
    nodeOf[`${p.id}.${t}`] = roots[r];
  }
  const n = Object.keys(roots).length;
  const batteries = parts.filter((p) => p.type === 'battery');
  const ground = batteries.length ? nodeOf[`${batteries[0].id}.a`] : 0;

  // Build G·v = I, eliminating the ground node.
  const G = Array.from({ length: n }, () => new Array(n).fill(0));
  const I = new Array(n).fill(0);
  const stamp = (a: number, b: number, g: number) => {
    G[a][a] += g; G[b][b] += g; G[a][b] -= g; G[b][a] -= g;
  };
  const conductance = (p: SimObject) => {
    if (p.type === 'switch') return p.closed === false ? 0 : 1000;
    const R = Math.max(p.resistance ?? (p.type === 'bulb' ? 12 : 10), 1e-3);
    return 1 / R;
  };
  for (const p of parts) {
    const a = nodeOf[`${p.id}.a`], b = nodeOf[`${p.id}.b`];
    if (a === b) continue;
    if (p.type === 'battery') {
      const r = Math.max(p.resistance ?? 0.1, 1e-3);
      const V = p.voltage ?? 6;
      stamp(a, b, 1 / r);
      I[b] += V / r; // Norton equivalent: source pushes current into +
      I[a] -= V / r;
    } else {
      const g = conductance(p);
      if (g > 0) stamp(a, b, g);
    }
  }
  for (let i = 0; i < n; i++) G[i][i] += 1e-9; // tiny leak keeps floating nodes solvable
  const keep = [...Array(n).keys()].filter((i) => i !== ground);
  const A = keep.map((i) => keep.map((j) => G[i][j]));
  const B = keep.map((i) => I[i]);
  const x = gaussian(A, B);
  const v = new Array(n).fill(0);
  if (!x) return { ok: false, current: {}, voltage: {}, power: {}, nodeOf, batteryCurrent: 0, shortCircuit: false, issues: ['The circuit equations could not be solved.'] };
  keep.forEach((i, k) => (v[i] = x[k]));

  const current: Record<string, number> = {};
  const voltage: Record<string, number> = {};
  const power: Record<string, number> = {};
  for (const p of parts) {
    const va = v[nodeOf[`${p.id}.a`]], vb = v[nodeOf[`${p.id}.b`]];
    voltage[p.id] = va - vb;
    if (p.type === 'battery') {
      const r = Math.max(p.resistance ?? 0.1, 1e-3);
      // internal current a → b: source EMF lifts b above a
      current[p.id] = ((p.voltage ?? 6) - (vb - va)) / r;
      power[p.id] = (vb - va) * current[p.id];
    } else {
      current[p.id] = (va - vb) * conductance(p);
      power[p.id] = (va - vb) * current[p.id];
    }
    if (Math.abs(current[p.id]) < 1e-9) current[p.id] = 0;
  }
  const batteryCurrent = batteries.reduce((s, b) => s + Math.abs(current[b.id]), 0);
  const shortCircuit = batteryCurrent > SHORT_CIRCUIT_AMPS;
  if (!batteries.length) issues.push('There is no battery, so no current can flow.');
  if (shortCircuit) issues.push(`Short circuit! ${batteryCurrent.toFixed(1)} A is flowing — in real life the battery would overheat.`);
  for (const p of parts) {
    const wired = cfg.connections.filter((c) => c.type === 'wire' && (c.from === p.id || c.to === p.id)).length;
    if (wired === 0) issues.push(`${p.label || p.id} is not connected.`);
  }
  if (batteries.length && batteryCurrent < 1e-6 && !parts.some((p) => p.type === 'switch' && p.closed === false)) {
    issues.push('The circuit is not a closed loop, so no current flows.');
  }
  return { ok: true, current, voltage, power, nodeOf, batteryCurrent, shortCircuit, issues };
}

function gaussian(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    if (Math.abs(M[piv][c]) < 1e-15) return null;
    [M[c], M[piv]] = [M[piv], M[c]];
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

/* =========================================================================
   engine
   ========================================================================= */

const HALF: Record<string, number> = { battery: 40, bulb: 30, resistor: 36, switch: 30 };

export class CircuitEngine extends SimEngine {
  solution: CircuitSolution;
  phase = new Map<string, number>();

  constructor(config: SimulationConfig) {
    super(config);
    this.solution = solveCircuit(this.config);
    this.selected = comps(this.config).find((p) => p.type === 'bulb')?.id ?? null;
  }

  private resolve() {
    this.solution = solveCircuit(this.config);
  }

  terminal(o: SimObject, t: 'a' | 'b'): P {
    const half = HALF[o.type] ?? 30;
    const ang = ((o.angle ?? 0) * Math.PI) / 180;
    const s = t === 'a' ? -1 : 1;
    return { x: o.position.x + Math.cos(ang) * half * s, y: o.position.y + Math.sin(ang) * half * s };
  }

  private wirePath(c: Connection): P[] | null {
    const A = this.config.objects.find((o) => o.id === c.from);
    const B = this.config.objects.find((o) => o.id === c.to);
    if (!A || !B) return null;
    const [ta, tb] = wireTerminals(c).map((k) => k.split('.')[1] as 'a' | 'b');
    const p = this.terminal(A, ta), q = this.terminal(B, tb);
    if (Math.abs(p.x - q.x) < 2 || Math.abs(p.y - q.y) < 2) return [p, q];
    const vertical = Math.abs(Math.sin(((A.angle ?? 0) * Math.PI) / 180)) > 0.7;
    return vertical ? [p, { x: p.x, y: q.y }, q] : [p, { x: q.x, y: p.y }, q];
  }

  /** Current along a wire from its `from` end to its `to` end. */
  private wireCurrent(c: Connection): number {
    const [ka, kb] = wireTerminals(c);
    const count = (k: string) => this.config.connections.filter((x) => x.type === 'wire' && wireTerminals(x).includes(k)).length;
    const out = (k: string) => {
      const [id, t] = k.split('.');
      const i = this.solution.current[id] ?? 0;
      return t === 'b' ? i : -i; // current leaving the component through this terminal
    };
    if (count(ka) === 1) return out(ka);
    if (count(kb) === 1) return -out(kb);
    return 0;
  }

  step(dt: number) {
    this.time += dt;
    const speed = 60;
    for (const c of this.config.connections) {
      if (c.type !== 'wire') continue;
      const key = `${c.from}.${c.fromTerminal}-${c.to}.${c.toTerminal}`;
      this.phase.set(key, (this.phase.get(key) ?? 0) + this.wireCurrent(c) * speed * dt);
    }
    for (const o of comps(this.config)) this.phase.set(o.id, (this.phase.get(o.id) ?? 0) + (this.solution.current[o.id] ?? 0) * speed * dt);
  }

  setParameter(key: string, value: number | boolean) {
    (this.config.parameters as Record<string, number | boolean>)[key] = value;
    return true;
  }

  updateObject(id: string, changes: Partial<SimObject>) {
    const o = this.config.objects.find((x) => x.id === id);
    if (!o) return false;
    Object.assign(o, changes);
    this.resolve();
    return true;
  }

  hitTest(p: P) {
    for (const o of comps(this.config)) {
      const half = HALF[o.type] ?? 30;
      if (Math.hypot(p.x - o.position.x, p.y - o.position.y) < half + 6) return o.id;
    }
    return null;
  }

  pointerDown(p: P) {
    const id = this.hitTest(p);
    if (!id) return null;
    this.selected = id;
    const o = this.config.objects.find((x) => x.id === id)!;
    if (o.type === 'switch') {
      o.closed = o.closed === false;
      this.resolve();
      this.onObjectChange?.(id, { closed: o.closed });
    }
    return id;
  }

  series(): SeriesInfo[] {
    const s: SeriesInfo[] = [{ key: 'I', label: 'Battery current', unit: 'A', color: SERIES_COLORS[0] }];
    comps(this.config).filter((o) => o.type === 'bulb').forEach((o, i) => s.push({ key: `P_${o.id}`, label: `${o.label || o.id} power`, unit: 'W', color: SERIES_COLORS[(i + 1) % SERIES_COLORS.length] }));
    return s;
  }

  sample(): Sample {
    const out: Sample = { t: this.time, I: this.solution.batteryCurrent };
    for (const o of comps(this.config)) if (o.type === 'bulb') out[`P_${o.id}`] = Math.abs(this.solution.power[o.id] ?? 0);
    return out;
  }

  readouts(): Readout[] {
    return comps(this.config).map((o) => {
      const values = [
        { name: 'current', value: `${fmt(Math.abs(this.solution.current[o.id] ?? 0), 3)} A` },
        { name: 'voltage', value: `${fmt(Math.abs(this.solution.voltage[o.id] ?? 0))} V` },
      ];
      if (o.type === 'bulb' || o.type === 'resistor') values.push({ name: 'power', value: `${fmt(Math.abs(this.solution.power[o.id] ?? 0))} W` }, { name: 'resistance', value: `${fmt(o.resistance ?? 12)} Ω` });
      if (o.type === 'battery') values.push({ name: 'EMF', value: `${fmt(o.voltage ?? 6)} V` });
      if (o.type === 'switch') values.push({ name: 'state', value: o.closed === false ? 'open' : 'closed' });
      return { id: o.id, label: o.label || o.id, values };
    });
  }

  warnings() {
    return this.solution.issues;
  }

  /* ------------------------------------------------------------- drawing */

  draw(ctx: CanvasRenderingContext2D) {
    const { width: w, height: h } = this.world;
    drawGrid(ctx, w, h, 20);
    const ratedPower = param(this.config, 'bulbRatedPower', 3);

    // wires
    for (const c of this.config.connections) {
      if (c.type !== 'wire') continue;
      const path = this.wirePath(c);
      if (!path) continue;
      const I = this.wireCurrent(c);
      ctx.beginPath();
      path.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.strokeStyle = Math.abs(I) > 1e-6 ? '#94a3b8' : '#475569';
      ctx.lineWidth = 3;
      ctx.lineJoin = 'round';
      ctx.stroke();
      if (Math.abs(I) > 1e-6) {
        const key = `${c.from}.${c.fromTerminal}-${c.to}.${c.toTerminal}`;
        this.drawCharges(ctx, path, this.phase.get(key) ?? 0, I);
      }
    }

    for (const o of comps(this.config)) {
      const a = this.terminal(o, 'a'), b = this.terminal(o, 'b');
      const I = this.solution.current[o.id] ?? 0;
      const ang = ((o.angle ?? 0) * Math.PI) / 180;
      ctx.save();
      ctx.translate(o.position.x, o.position.y);
      ctx.rotate(ang);
      const half = HALF[o.type];
      const sel = o.id === this.selected;
      ctx.lineWidth = 3;
      ctx.strokeStyle = sel ? PALETTE.cyan : PALETTE.ink;
      if (o.type === 'battery') {
        ctx.beginPath();
        ctx.moveTo(-half, 0); ctx.lineTo(-8, 0);
        ctx.moveTo(8, 0); ctx.lineTo(half, 0);
        ctx.stroke();
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(-6, -10); ctx.lineTo(-6, 10); ctx.stroke(); // short plate (−, a)
        ctx.beginPath(); ctx.moveTo(6, -22); ctx.lineTo(6, 22); ctx.strokeStyle = sel ? PALETTE.cyan : PALETTE.amber; ctx.stroke(); // long plate (+, b)
        ctx.fillStyle = PALETTE.amber;
        ctx.font = '600 14px Inter, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('+', 20, -14);
        ctx.fillStyle = PALETTE.muted;
        ctx.fillText('−', -20, -14);
      } else if (o.type === 'resistor') {
        ctx.beginPath();
        ctx.moveTo(-half, 0); ctx.lineTo(-24, 0);
        for (let i = 0; i < 6; i++) ctx.lineTo(-24 + 8 * i + 4, i % 2 ? 9 : -9);
        ctx.lineTo(24, 0); ctx.lineTo(half, 0);
        ctx.stroke();
      } else if (o.type === 'switch') {
        ctx.beginPath();
        ctx.moveTo(-half, 0); ctx.lineTo(-14, 0);
        ctx.moveTo(14, 0); ctx.lineTo(half, 0);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(-14, 0);
        if (o.closed === false) ctx.lineTo(10, -16); else ctx.lineTo(14, 0);
        ctx.strokeStyle = o.closed === false ? PALETTE.rose : PALETTE.green;
        ctx.stroke();
        for (const x of [-14, 14]) { ctx.beginPath(); ctx.arc(x, 0, 3.5, 0, Math.PI * 2); ctx.fillStyle = PALETTE.ink; ctx.fill(); }
      } else if (o.type === 'bulb') {
        const P = Math.abs(this.solution.power[o.id] ?? 0);
        const glow = Math.min(1, P / ratedPower);
        if (glow > 0.01) {
          const g = ctx.createRadialGradient(0, 0, 4, 0, 0, 20 + 70 * glow);
          g.addColorStop(0, `rgba(253, 224, 71, ${0.85 * Math.sqrt(glow)})`);
          g.addColorStop(1, 'rgba(253, 224, 71, 0)');
          ctx.fillStyle = g;
          ctx.beginPath(); ctx.arc(0, 0, 20 + 70 * glow, 0, Math.PI * 2); ctx.fill();
        }
        ctx.beginPath(); ctx.moveTo(-half, 0); ctx.lineTo(-18, 0); ctx.moveTo(18, 0); ctx.lineTo(half, 0); ctx.stroke();
        ctx.beginPath(); ctx.arc(0, 0, 18, 0, Math.PI * 2);
        ctx.fillStyle = glow > 0.01 ? `rgba(254, 240, 138, ${0.25 + 0.75 * glow})` : '#1e293b';
        ctx.fill(); ctx.stroke();
        ctx.beginPath(); // filament
        ctx.moveTo(-12, 0); ctx.lineTo(-6, -7); ctx.lineTo(0, 7); ctx.lineTo(6, -7); ctx.lineTo(12, 0);
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = glow > 0.01 ? '#f59e0b' : '#64748b';
        ctx.stroke();
      }
      ctx.restore();

      // charges through the component body
      if (Math.abs(I) > 1e-6 && o.type !== 'battery') this.drawCharges(ctx, [a, b], this.phase.get(o.id) ?? 0, I);

      const nameOffset = Math.abs(Math.sin(ang)) > 0.7 ? { x: 0, y: 0, dx: 1 } : { x: 0, y: -1, dx: 0 };
      const lx = o.position.x + (nameOffset.dx ? 64 : 0);
      const ly = o.position.y + (nameOffset.y ? -36 : 0);
      drawLabel(ctx, o.label || o.id, lx, ly - 10, sel ? PALETTE.cyan : PALETTE.ink, nameOffset.dx ? 'left' : 'center');
      const reading = o.type === 'battery' ? `${fmt(o.voltage ?? 6, 1)} V · ${fmt(Math.abs(I), 2)} A` : o.type === 'switch' ? (o.closed === false ? 'open — click' : 'closed — click') : `${fmt(Math.abs(I), 2)} A · ${fmt(Math.abs(this.solution.voltage[o.id] ?? 0), 1)} V`;
      drawLabel(ctx, reading, lx, ly + 8, PALETTE.muted, nameOffset.dx ? 'left' : 'center');
    }

    if (this.solution.shortCircuit) drawLabel(ctx, '⚠ SHORT CIRCUIT', w / 2, 24, PALETTE.rose);
  }

  private drawCharges(ctx: CanvasRenderingContext2D, path: P[], phase: number, I: number) {
    const spacing = 18;
    const segs: { a: P; b: P; len: number; start: number }[] = [];
    let total = 0;
    for (let i = 1; i < path.length; i++) {
      const len = Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y);
      segs.push({ a: path[i - 1], b: path[i], len, start: total });
      total += len;
    }
    if (total < 1) return;
    const off = ((phase % spacing) + spacing) % spacing;
    const r = Math.min(4, 2 + Math.abs(I) * 1.5);
    ctx.fillStyle = hexA('#22d3ee', Math.min(1, 0.5 + Math.abs(I)));
    for (let d = off; d < total; d += spacing) {
      const s = segs.find((x) => d >= x.start && d <= x.start + x.len);
      if (!s || s.len === 0) continue;
      const t = (d - s.start) / s.len;
      ctx.beginPath();
      ctx.arc(s.a.x + (s.b.x - s.a.x) * t, s.a.y + (s.b.y - s.a.y) * t, r, 0, Math.PI * 2);
      ctx.fill();
    }
    void I;
  }
}
