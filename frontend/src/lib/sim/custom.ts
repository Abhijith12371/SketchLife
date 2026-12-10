// General-purpose engine for "custom" simulations described as data:
// state variables integrated with RK4 from their rate formulas, constants
// (live sliders), derived values, events and formula-driven shapes. All
// formulas are compiled by the safe expression language in ../expr.ts.

import { compile, compileTemplate, namesIn, parse, type Compiled, type Scope } from '../expr';
import type { CustomModel, SimulationConfig } from '../schema';
import { drawGrid, drawLabel, fmt, PALETTE, SERIES_COLORS, SimEngine, type Readout, type Sample, type SeriesInfo } from './engine';

const SUBSTEP = 1 / 240;
const MAX_TRAIL = 600;

interface CVar { id: string; label: string; unit: string; rate?: Compiled; min?: number; max?: number; chart: boolean }
interface CShape {
  kind: string;
  x: Compiled; y: Compiled;
  r?: Compiled; w?: Compiled; h?: Compiled; x2?: Compiled; y2?: Compiled; angle?: Compiled;
  opacity?: Compiled; visible?: Compiled;
  text?: (s: Scope) => string;
  color: string; fill: boolean; lineWidth: number; size: number; label?: string;
  trail: { x: number; y: number }[];
}

export function constantValue(cfg: SimulationConfig, id: string): number | undefined {
  const v = (cfg.parameters as Record<string, unknown>)[id];
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  return cfg.model?.constants.find((c) => c.id === id)?.value;
}

export class CustomEngine extends SimEngine {
  private m: CustomModel;
  private vars: CVar[] = [];
  private initial: { id: string; f: Compiled }[] = [];
  private derived: { id: string; label: string; unit: string; f: Compiled; chart: boolean }[] = [];
  private events: { when: Compiled; set: { id: string; f: Compiled }[]; once: boolean; fired: boolean; was: boolean; message?: string }[] = [];
  private shapes: CShape[] = [];
  private stopWhen?: Compiled;
  private scope: Scope = {};
  private stopped = false;
  private messages: { text: string; at: number }[] = [];
  private error: string | null = null;
  /** Constants that starting values depend on: changing them restarts the run. */
  private initialDeps = new Set<string>();

  constructor(config: SimulationConfig) {
    super(config);
    if (!config.model) throw new Error('A custom simulation needs a model.');
    this.m = config.model;
    const m = this.m;
    this.initial = m.variables.map((v) => ({ id: v.id, f: compile(v.initial) }));
    for (const v of m.variables) if (typeof v.initial === 'string') namesIn(parse(v.initial), this.initialDeps);
    this.vars = m.variables.map((v) => ({ id: v.id, label: v.label ?? v.id, unit: v.unit ?? '', rate: v.rate !== undefined ? compile(v.rate) : undefined, min: v.min, max: v.max, chart: v.chart ?? true }));
    this.derived = m.derived.map((d) => ({ id: d.id, label: d.label ?? d.id, unit: d.unit ?? '', f: compile(d.expr), chart: d.chart ?? false }));
    this.events = m.events.map((e) => ({ when: compile(e.when), set: e.set.map((a) => ({ id: a.variable, f: compile(a.value) })), once: e.once ?? false, fired: false, was: false, message: e.message }));
    this.shapes = m.shapes.map((s) => ({
      kind: s.kind,
      x: compile(s.x), y: compile(s.y),
      r: s.r !== undefined ? compile(s.r) : undefined,
      w: s.w !== undefined ? compile(s.w) : undefined,
      h: s.h !== undefined ? compile(s.h) : undefined,
      x2: s.x2 !== undefined ? compile(s.x2) : undefined,
      y2: s.y2 !== undefined ? compile(s.y2) : undefined,
      angle: s.angle !== undefined ? compile(s.angle) : undefined,
      opacity: s.opacity !== undefined ? compile(s.opacity) : undefined,
      visible: s.visible !== undefined ? compile(s.visible) : undefined,
      text: s.text ? compileTemplate(s.text) : undefined,
      color: s.color ?? (s.kind === 'text' ? '#e5e7eb' : '#a78bfa'),
      fill: s.fill ?? (s.kind === 'circle' || s.kind === 'rect'),
      lineWidth: s.lineWidth ?? 2,
      size: s.size ?? 14,
      label: s.label,
      trail: [],
    }));
    this.stopWhen = m.stopWhen !== undefined ? compile(m.stopWhen) : undefined;
    this.reset();
  }

  private reset() {
    const s: Scope = { t: 0, W: this.world.width, H: this.world.height };
    for (const c of this.m.constants) s[c.id] = constantValue(this.config, c.id) ?? c.value;
    for (const v of this.initial) s[v.id] = v.f(s);
    this.scope = s;
    this.time = 0;
    this.stopped = false;
    this.messages = [];
    for (const e of this.events) { e.fired = false; e.was = false; }
    for (const sh of this.shapes) sh.trail = [];
    this.computeDerived(this.scope);
    for (const e of this.events) e.was = !!e.when(this.scope);
  }

  private computeDerived(s: Scope) {
    for (const d of this.derived) s[d.id] = d.f(s);
  }

  /** dX/dt for every variable at state `s` (derived values recomputed first). */
  private rates(s: Scope): number[] {
    this.computeDerived(s);
    return this.vars.map((v) => (v.rate ? v.rate(s) : 0));
  }

  private rk4(dt: number) {
    const s0 = this.scope;
    const ids = this.vars.map((v) => v.id);
    const at = (k: number[] | null, h: number): Scope => {
      const s: Scope = { ...s0, t: s0.t + h };
      if (k) ids.forEach((id, i) => { s[id] = s0[id] + k[i] * h; });
      return s;
    };
    const k1 = this.rates({ ...s0 });
    const k2 = this.rates(at(k1, dt / 2));
    const k3 = this.rates(at(k2, dt / 2));
    const k4 = this.rates(at(k3, dt));
    const next: Scope = { ...s0, t: s0.t + dt };
    this.vars.forEach((v, i) => {
      let x = s0[v.id] + (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
      if (v.min !== undefined && x < v.min) x = v.min;
      if (v.max !== undefined && x > v.max) x = v.max;
      next[v.id] = x;
    });
    this.computeDerived(next);
    this.scope = next;
  }

  private fireEvents() {
    for (const e of this.events) {
      const now = !!e.when(this.scope);
      // events fire on the rising edge (false → true), "once" events only the first time
      if (now && !e.was && !(e.once && e.fired)) {
        const values = e.set.map((a) => [a.id, a.f(this.scope)] as const);
        for (const [id, v] of values) this.scope[id] = v;
        this.computeDerived(this.scope);
        e.fired = true;
        if (e.message) this.messages = [{ text: e.message, at: this.time }, ...this.messages].slice(0, 4);
      }
      e.was = now;
    }
  }

  step(dt: number): void {
    if (this.stopped || this.error) return;
    const scale = typeof this.config.parameters.timeScale === 'number' ? this.config.parameters.timeScale : 1;
    let remaining = dt * scale;
    try {
      while (remaining > 1e-9) {
        const h = Math.min(SUBSTEP, remaining);
        this.rk4(h);
        this.fireEvents();
        remaining -= h;
        this.time = this.scope.t;
        if (this.stopWhen && this.stopWhen(this.scope)) {
          this.stopped = true;
          break;
        }
      }
    } catch (e) {
      this.error = (e as Error).message;
    }
    for (const sh of this.shapes) {
      if (sh.kind !== 'trail') continue;
      const x = sh.x(this.scope), y = sh.y(this.scope);
      const last = sh.trail[sh.trail.length - 1];
      if (Number.isFinite(x) && Number.isFinite(y) && (!last || Math.hypot(last.x - x, last.y - y) > 1.5)) {
        sh.trail.push({ x, y });
        if (sh.trail.length > MAX_TRAIL) sh.trail.shift();
      }
    }
  }

  draw(ctx: CanvasRenderingContext2D): void {
    const { width, height } = this.world;
    if (this.m.background === 'plain') {
      ctx.fillStyle = PALETTE.bg;
      ctx.fillRect(0, 0, width, height);
    } else drawGrid(ctx, width, height);
    const s = this.scope;
    const val = (f: Compiled | undefined, fallback: number) => {
      if (!f) return fallback;
      try {
        const v = f(s);
        return Number.isFinite(v) ? v : fallback;
      } catch {
        return fallback;
      }
    };
    for (const sh of this.shapes) {
      if (sh.visible && !val(sh.visible, 1)) continue;
      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, val(sh.opacity, 1)));
      ctx.strokeStyle = sh.color;
      ctx.fillStyle = sh.color;
      ctx.lineWidth = sh.lineWidth;
      const x = val(sh.x, 0), y = val(sh.y, 0);
      const ang = (val(sh.angle, 0) * Math.PI) / 180;
      switch (sh.kind) {
        case 'circle': {
          ctx.beginPath();
          ctx.arc(x, y, Math.max(0, val(sh.r, 10)), 0, Math.PI * 2);
          if (sh.fill) ctx.fill(); else ctx.stroke();
          break;
        }
        case 'rect': {
          const w = val(sh.w, 20), h = val(sh.h, 20);
          ctx.translate(x, y);
          ctx.rotate(ang);
          if (sh.fill) ctx.fillRect(-w / 2, -h / 2, w, h); else ctx.strokeRect(-w / 2, -h / 2, w, h);
          break;
        }
        case 'line': case 'arrow': {
          const x2 = val(sh.x2, x), y2 = val(sh.y2, y);
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          if (sh.kind === 'arrow' && Math.hypot(x2 - x, y2 - y) > 2) {
            const a = Math.atan2(y2 - y, x2 - x), l = 8 + sh.lineWidth * 2;
            ctx.beginPath();
            ctx.moveTo(x2, y2);
            ctx.lineTo(x2 - l * Math.cos(a - 0.45), y2 - l * Math.sin(a - 0.45));
            ctx.lineTo(x2 - l * Math.cos(a + 0.45), y2 - l * Math.sin(a + 0.45));
            ctx.closePath();
            ctx.fill();
          }
          break;
        }
        case 'text': {
          let str = sh.label ?? '';
          if (sh.text) {
            try { str = sh.text(s); } catch { str = '—'; }
          }
          ctx.font = `500 ${sh.size}px Inter, system-ui, sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          // keep unrotated text on screen even if the model placed it as if left-aligned
          let tx = x;
          if (!ang) {
            const half = ctx.measureText(str).width / 2;
            tx = Math.min(Math.max(x, half + 6), this.world.width - half - 6);
          }
          ctx.translate(tx, y);
          ctx.rotate(ang);
          ctx.fillText(str, 0, 0);
          break;
        }
        case 'trail': {
          if (sh.trail.length > 1) {
            ctx.beginPath();
            sh.trail.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
            ctx.globalAlpha *= 0.6;
            ctx.setLineDash([4, 4]);
            ctx.stroke();
          }
          break;
        }
      }
      ctx.restore();
      if (sh.label && sh.kind !== 'text') drawLabel(ctx, sh.label, x, y - val(sh.r, val(sh.h, 20) / 2) - 14);
    }
    this.messages.forEach((m, i) => drawLabel(ctx, m.text, width / 2, 24 + i * 22, PALETTE.amber));
    if (this.stopped) drawLabel(ctx, 'Finished — press restart to run again', width / 2, height - 24, PALETTE.green);
    if (this.error) drawLabel(ctx, `Formula error: ${this.error}`, width / 2, height / 2, PALETTE.rose);
  }

  /** Shapes evaluated at the current state, for drawing the scene as a sketch. */
  snapshot(): { kind: string; x: number; y: number; r?: number; w?: number; h?: number; x2?: number; y2?: number; angle?: number; text?: string }[] {
    const s = this.scope;
    const v = (f?: Compiled) => {
      if (!f) return undefined;
      try { const n = f(s); return Number.isFinite(n) ? n : undefined; } catch { return undefined; }
    };
    return this.shapes
      .filter((sh) => sh.kind !== 'trail' && (!sh.visible || v(sh.visible)) && (v(sh.opacity) ?? 1) > 0.05)
      .map((sh) => {
        let text: string | undefined = sh.label;
        if (sh.text) { try { text = sh.text(s); } catch { text = undefined; } }
        return { kind: sh.kind, x: v(sh.x) ?? 0, y: v(sh.y) ?? 0, r: v(sh.r), w: v(sh.w), h: v(sh.h), x2: v(sh.x2), y2: v(sh.y2), angle: v(sh.angle), text };
      });
  }

  sample(): Sample {
    const out: Sample = { t: this.time };
    for (const v of this.vars) if (v.chart) out[v.id] = this.scope[v.id];
    for (const d of this.derived) if (d.chart) out[d.id] = this.scope[d.id];
    return out;
  }

  series(): SeriesInfo[] {
    const list = [
      ...this.vars.filter((v) => v.chart).map((v) => ({ key: v.id, label: v.label, unit: v.unit })),
      ...this.derived.filter((d) => d.chart).map((d) => ({ key: d.id, label: d.label, unit: d.unit })),
    ];
    return list.slice(0, 10).map((x, i) => ({ ...x, color: SERIES_COLORS[i % SERIES_COLORS.length] }));
  }

  readouts(): Readout[] {
    const values = [
      ...this.vars.map((v) => ({ name: v.label, value: `${fmt(this.scope[v.id])}${v.unit ? ' ' + v.unit : ''}` })),
      ...this.derived.map((d) => ({ name: d.label, value: `${fmt(this.scope[d.id])}${d.unit ? ' ' + d.unit : ''}` })),
    ];
    return values.length ? [{ id: '__model', label: 'Live values', values: values.slice(0, 24) }] : [];
  }

  warnings(): string[] {
    const w: string[] = [];
    if (this.error) w.push(`A formula failed: ${this.error}`);
    const bad = this.vars.find((v) => !Number.isFinite(this.scope[v.id]));
    if (bad) w.push(`"${bad.label}" stopped being a finite number — try gentler values.`);
    return w;
  }

  setParameter(key: string, value: number | boolean): boolean {
    (this.config.parameters as Record<string, number | boolean>)[key] = value;
    if (key === 'timeScale') return true;
    if (this.m.constants.some((c) => c.id === key) && typeof value === 'number') {
      if (this.initialDeps.has(key)) return false; // rebuild so the run restarts from the new start values
      this.scope[key] = value;
      this.computeDerived(this.scope);
      return true;
    }
    return false;
  }
}
