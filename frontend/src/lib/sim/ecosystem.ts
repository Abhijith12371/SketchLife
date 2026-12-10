// Food-chain population dynamics (generalised Lotka–Volterra), integrated
// with RK4:
//   producers:  dN/dt = r N (1 − N/K) − Σ a N P
//   consumers:  dP/dt = e Σ a N P − m P − (eaten by others)

import type { SimObject, SimulationConfig } from '../schema';
import { param } from '../schema';
import { dist, type P } from '../sketch/geometry';
import { PALETTE, SERIES_COLORS, SimEngine, drawGrid, drawLabel, fmt, type Readout, type Sample, type SeriesInfo } from './engine';
import { arrow, hexA } from './physics';

const H = 0.01;

export interface EcoModel {
  ids: string[];
  derivative: (N: number[]) => number[];
}

export function ecoModel(cfg: SimulationConfig): EcoModel {
  const species = cfg.objects.filter((o) => o.type === 'species');
  const ids = species.map((s) => s.id);
  const idx = new Map(ids.map((id, i) => [id, i]));
  const K = param(cfg, 'carryingCapacity', 1000);
  const e = param(cfg, 'efficiency', 0.3);
  const links = cfg.connections
    .filter((c) => c.type === 'eats' && idx.has(c.from) && idx.has(c.to))
    .map((c) => ({ pred: idx.get(c.from)!, prey: idx.get(c.to)!, a: c.rate ?? 0.01 }));
  const isProducer = species.map((s) => s.role === 'producer' || (!s.role && !links.some((l) => l.pred === idx.get(s.id))));
  return {
    ids,
    derivative: (N) => {
      const d = N.map((n, i) => {
        const s = species[i];
        return isProducer[i] ? (s.growthRate ?? 0.8) * n * (1 - n / K) : -(s.deathRate ?? 0.3) * n;
      });
      for (const l of links) {
        const flow = l.a * N[l.prey] * N[l.pred];
        d[l.prey] -= flow;
        d[l.pred] += e * flow;
      }
      return d;
    },
  };
}

export function rk4(f: (n: number[]) => number[], N: number[], h: number): number[] {
  const k1 = f(N);
  const k2 = f(N.map((n, i) => n + (h / 2) * k1[i]));
  const k3 = f(N.map((n, i) => n + (h / 2) * k2[i]));
  const k4 = f(N.map((n, i) => n + h * k3[i]));
  return N.map((n, i) => Math.max(0, n + (h / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i])));
}

interface Agent { x: number; y: number; vx: number; vy: number }

export class EcosystemEngine extends SimEngine {
  model: EcoModel;
  N: number[];
  agents = new Map<string, Agent[]>();
  extinct = new Set<string>();
  private acc = 0;
  private seed = 11;

  constructor(config: SimulationConfig) {
    super(config);
    this.model = ecoModel(this.config);
    this.N = this.model.ids.map((id) => this.obj(id).population ?? 10);
    this.selected = this.model.ids[0] ?? null;
  }

  private obj(id: string) {
    return this.config.objects.find((o) => o.id === id)!;
  }

  private rnd() {
    this.seed = (this.seed * 16807) % 2147483647;
    return this.seed / 2147483647;
  }

  step(dt: number) {
    this.acc += dt * param(this.config, 'timeScale', 1);
    while (this.acc >= H) {
      this.N = rk4(this.model.derivative, this.N, H);
      this.acc -= H;
      this.time += H;
    }
    this.N.forEach((n, i) => {
      const id = this.model.ids[i];
      if (n < 0.5 && !this.extinct.has(id)) {
        this.extinct.add(id);
        this.N[i] = 0;
      }
    });
    this.moveAgents(dt);
  }

  private moveAgents(dt: number) {
    this.model.ids.forEach((id, i) => {
      const o = this.obj(id);
      const scale = o.role === 'producer' ? 15 : o.role === 'carnivore' ? 0.5 : 2;
      const target = Math.min(70, Math.round(this.N[i] / scale));
      const list = this.agents.get(id) ?? [];
      while (list.length < target) {
        const a = this.rnd() * Math.PI * 2, r = this.rnd() * 60;
        list.push({ x: o.position.x + Math.cos(a) * r, y: o.position.y + Math.sin(a) * r, vx: 0, vy: 0 });
      }
      list.length = target;
      const speed = o.role === 'producer' ? 0 : o.role === 'carnivore' ? 40 : 28;
      for (const ag of list) {
        ag.vx += (this.rnd() - 0.5) * speed * 0.6;
        ag.vy += (this.rnd() - 0.5) * speed * 0.6;
        const dx = o.position.x - ag.x, dy = o.position.y - ag.y;
        ag.vx += dx * 0.02;
        ag.vy += dy * 0.02;
        ag.vx *= 0.9;
        ag.vy *= 0.9;
        ag.x += ag.vx * dt;
        ag.y += ag.vy * dt;
      }
      this.agents.set(id, list);
    });
  }

  setParameter(key: string, value: number | boolean) {
    (this.config.parameters as Record<string, number | boolean>)[key] = value;
    this.model = ecoModel(this.config);
    return true;
  }

  updateObject(id: string, changes: Partial<SimObject>) {
    const o = this.config.objects.find((x) => x.id === id);
    if (!o || changes.position || changes.type) return false;
    Object.assign(o, changes);
    this.model = ecoModel(this.config);
    if (changes.population !== undefined) {
      this.N[this.model.ids.indexOf(id)] = changes.population;
      this.extinct.delete(id);
    }
    return true;
  }

  hitTest(p: P) {
    for (const id of this.model.ids) if (dist(p, this.obj(id).position) < 60) return id;
    return null;
  }

  pointerDown(p: P) {
    const id = this.hitTest(p);
    if (id) this.selected = id;
    return id;
  }

  series(): SeriesInfo[] {
    return this.model.ids.map((id, i) => ({ key: `N_${id}`, label: this.obj(id).label || id, unit: '', color: this.obj(id).color ?? SERIES_COLORS[i % SERIES_COLORS.length] }));
  }

  sample(): Sample {
    const s: Sample = { t: this.time };
    this.model.ids.forEach((id, i) => (s[`N_${id}`] = this.N[i]));
    return s;
  }

  readouts(): Readout[] {
    const d = this.model.derivative(this.N);
    return this.model.ids.map((id, i) => ({
      id,
      label: this.obj(id).label || id,
      values: [
        { name: 'population', value: fmt(this.N[i], 0) },
        { name: 'trend', value: Math.abs(d[i]) < 0.05 ? 'stable' : d[i] > 0 ? `growing (+${fmt(d[i], 1)}/t)` : `shrinking (${fmt(d[i], 1)}/t)` },
        { name: 'role', value: this.obj(id).role ?? 'species' },
      ],
    }));
  }

  warnings() {
    const w = [...this.extinct].map((id) => `${this.obj(id).label || id} went extinct.`);
    if (!this.config.connections.some((c) => c.type === 'eats')) w.push('No feeding relationships were found — populations evolve independently.');
    return w;
  }

  draw(ctx: CanvasRenderingContext2D) {
    const { width: w, height: h } = this.world;
    drawGrid(ctx, w, h, 40);
    for (const c of this.config.connections) {
      if (c.type !== 'eats') continue;
      const pred = this.config.objects.find((o) => o.id === c.to), eater = this.config.objects.find((o) => o.id === c.from);
      if (!pred || !eater) continue;
      // arrow follows energy: from food (to) to eater (from)
      const a = pred.position, b = eater.position;
      const d = dist(a, b) || 1;
      const ux = (b.x - a.x) / d, uy = (b.y - a.y) / d;
      arrow(ctx, { x: a.x + ux * 62, y: a.y + uy * 62 }, { x: b.x - ux * 62, y: b.y - uy * 62 }, 'rgba(148,163,184,0.7)');
    }
    this.model.ids.forEach((id, i) => {
      const o = this.obj(id);
      const color = o.color ?? SERIES_COLORS[i % SERIES_COLORS.length];
      const sel = id === this.selected;
      ctx.beginPath();
      ctx.arc(o.position.x, o.position.y, 58, 0, Math.PI * 2);
      ctx.fillStyle = hexA(color, 0.06);
      ctx.fill();
      ctx.strokeStyle = sel ? PALETTE.cyan : hexA(color, 0.4);
      ctx.lineWidth = sel ? 2 : 1;
      ctx.stroke();
      for (const ag of this.agents.get(id) ?? []) {
        ctx.beginPath();
        if (o.role === 'producer') {
          ctx.moveTo(ag.x, ag.y + 4);
          ctx.lineTo(ag.x - 2, ag.y - 4);
          ctx.moveTo(ag.x, ag.y + 4);
          ctx.lineTo(ag.x + 2, ag.y - 4);
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        } else {
          ctx.arc(ag.x, ag.y, o.role === 'carnivore' ? 4 : 3, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
        }
      }
      drawLabel(ctx, `${o.label || id}`, o.position.x, o.position.y - 72, sel ? PALETTE.cyan : PALETTE.ink);
      drawLabel(ctx, this.extinct.has(id) ? 'extinct' : fmt(this.N[i], 0), o.position.x, o.position.y + 72, this.extinct.has(id) ? PALETTE.rose : PALETTE.muted);
    });
  }
}
