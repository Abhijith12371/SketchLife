import type { SimObject, SimulationConfig } from '../schema';
import type { P } from '../sketch/geometry';

export interface SeriesInfo {
  key: string;
  label: string;
  unit: string;
  color: string;
}

export type Sample = { t: number } & Record<string, number>;

export interface Readout {
  id: string;
  label: string;
  values: { name: string; value: string }[];
}

export const PALETTE = {
  bg: '#0b0c11',
  grid: 'rgba(148, 163, 184, 0.06)',
  gridStrong: 'rgba(148, 163, 184, 0.12)',
  ink: '#e5e7eb',
  muted: '#94a3b8',
  dim: '#475569',
  violet: '#8b5cf6',
  violetSoft: '#a78bfa',
  cyan: '#22d3ee',
  amber: '#fbbf24',
  green: '#34d399',
  rose: '#fb7185',
  static: '#334155',
  staticEdge: '#64748b',
};

export const SERIES_COLORS = ['#22d3ee', '#a78bfa', '#fbbf24', '#34d399', '#fb7185', '#60a5fa', '#f472b6'];

/**
 * Base class for every simulation. Coordinates are in the config's world
 * space (800 × 600 by default); the canvas applies the world → screen fit.
 */
export abstract class SimEngine {
  config: SimulationConfig;
  time = 0;
  selected: string | null = null;
  running = false;
  /** Set by the host so engine-initiated edits (e.g. clicking a switch) reach the store. */
  onObjectChange?: (id: string, changes: Partial<SimObject>) => void;

  constructor(config: SimulationConfig) {
    this.config = structuredClone(config);
  }

  abstract step(dt: number): void;
  abstract draw(ctx: CanvasRenderingContext2D): void;
  abstract sample(): Sample;
  abstract series(): SeriesInfo[];

  readouts(): Readout[] {
    return [];
  }
  warnings(): string[] {
    return [];
  }
  /** Returns true if the change was applied live (no rebuild needed). */
  setParameter(_key: string, _value: number | boolean): boolean {
    return false;
  }
  /** Returns true if the change was applied live (no rebuild needed). */
  updateObject(_id: string, _changes: Partial<SimObject>): boolean {
    return false;
  }
  /** Returns the id of the object under the pointer, if any. */
  pointerDown(_p: P): string | null {
    return null;
  }
  pointerMove(_p: P): void {}
  pointerUp(_p: P): void {}
  hitTest(_p: P): string | null {
    return null;
  }
  dispose(): void {}

  get world() {
    return this.config.world;
  }
}

export function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number, step = 40) {
  ctx.fillStyle = PALETTE.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.lineWidth = 1;
  for (let x = 0; x <= w; x += step) {
    ctx.strokeStyle = x % (step * 5) === 0 ? PALETTE.gridStrong : PALETTE.grid;
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, h);
    ctx.stroke();
  }
  for (let y = 0; y <= h; y += step) {
    ctx.strokeStyle = y % (step * 5) === 0 ? PALETTE.gridStrong : PALETTE.grid;
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
    ctx.stroke();
  }
}

export function drawLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color = PALETTE.muted, align: CanvasTextAlign = 'center') {
  ctx.font = '500 12px Inter, system-ui, sans-serif';
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(11,12,17,0.75)';
  const w = ctx.measureText(text).width;
  const bx = align === 'center' ? x - w / 2 : align === 'left' ? x : x - w;
  ctx.fillRect(bx - 4, y - 9, w + 8, 18);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

export function drawSpring(ctx: CanvasRenderingContext2D, a: P, b: P, color: string, coils = 12, amp = 9) {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
  const lead = Math.min(12, len * 0.12);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(a.x + ux * lead, a.y + uy * lead);
  const body = len - 2 * lead;
  for (let i = 1; i <= coils; i++) {
    const t = lead + (body * (i - 0.5)) / coils;
    const s = i % 2 ? 1 : -1;
    ctx.lineTo(a.x + ux * t - uy * amp * s, a.y + uy * t + ux * amp * s);
  }
  ctx.lineTo(b.x - ux * lead, b.y - uy * lead);
  ctx.lineTo(b.x, b.y);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
}

export function fmt(v: number, digits = 2) {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a !== 0 && (a < 0.01 || a >= 1e5)) return v.toExponential(1);
  return v.toFixed(digits);
}
