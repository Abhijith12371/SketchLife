// Draws a simulation configuration as a hand-drawn-style sketch, so a scene
// that was described in words also appears on the paper canvas, where it can
// be edited and brought to life again like any other drawing.

import type { SimObject, SimulationConfig } from '../schema';
import type { Primitive } from '../sketch/primitives';
import type { P } from '../sketch/geometry';
import { CustomEngine } from '../sim/custom';

const HALF: Record<string, number> = { battery: 40, bulb: 30, resistor: 36, switch: 30 };
const r1 = (v: number) => Math.round(v * 10) / 10;

function terminal(o: SimObject, t: 'a' | 'b'): P {
  const half = HALF[o.type] ?? 30;
  const ang = ((o.angle ?? 0) * Math.PI) / 180;
  const s = t === 'a' ? -1 : 1;
  return { x: o.position.x + Math.cos(ang) * half * s, y: o.position.y + Math.sin(ang) * half * s };
}

/** Point on the edge of an object, heading toward `toward` (so lines stop at the outline). */
function edge(o: SimObject, toward: P): P {
  const dx = toward.x - o.position.x, dy = toward.y - o.position.y;
  const d = Math.hypot(dx, dy) || 1;
  const rad = o.radius ?? (o.width && o.height ? Math.min(o.width, o.height) / 2 : 0);
  return { x: o.position.x + (dx / d) * rad, y: o.position.y + (dy / d) * rad };
}

function zigzag(a: P, b: P, coils = 8, amp = 10): P[] {
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len, nx = -uy, ny = ux;
  const lead = Math.min(14, len * 0.15);
  const pts: P[] = [a, { x: a.x + ux * lead, y: a.y + uy * lead }];
  const body = len - 2 * lead;
  for (let i = 1; i < coils * 2; i++) {
    const t = lead + (i / (coils * 2)) * body, s = i % 2 ? amp : -amp;
    pts.push({ x: a.x + ux * t + nx * s, y: a.y + uy * t + ny * s });
  }
  pts.push({ x: b.x - ux * lead, y: b.y - uy * lead }, b);
  return pts.map((p) => ({ x: r1(p.x), y: r1(p.y) }));
}

function circle(cx: number, cy: number, r: number): P[] {
  const n = 48;
  return Array.from({ length: n + 1 }, (_, i) => ({ x: r1(cx + Math.cos((i / n) * 2 * Math.PI) * r), y: r1(cy + Math.sin((i / n) * 2 * Math.PI) * r) }));
}

function objectLabel(o: SimObject): string | null {
  const parts: string[] = [];
  const base = (o.label ?? '').trim();
  switch (o.type) {
    case 'battery': return o.voltage !== undefined ? `${o.voltage} V` : base || 'battery';
    case 'resistor': return o.resistance !== undefined ? `${o.resistance} Ω` : base || 'resistor';
    case 'bulb': return `bulb${o.resistance !== undefined ? ` ${o.resistance} Ω` : ''}`;
    case 'switch': return o.closed === false ? 'switch (open)' : 'switch';
    case 'gear': return `${o.rpm !== undefined ? `motor ${o.rpm} rpm` : base || 'gear'}`;
    case 'species': return `${base || o.id}${o.population !== undefined ? ` (${Math.round(o.population)})` : ''}`;
    case 'anchor': return base || 'pivot';
  }
  if (base && !/\d/.test(base)) parts.push(base);
  if (o.mass !== undefined && !o.isStatic && ['circle', 'box', 'polygon'].includes(o.type)) parts.push(`${o.mass} kg`);
  if (!parts.length && base) parts.push(base);
  return parts.length ? parts.join(' ') : null;
}

export function configToSketch(cfg: SimulationConfig): Primitive[] {
  if (cfg.simulationType === 'custom') return customToSketch(cfg);
  const out: Primitive[] = [];
  const byId = new Map(cfg.objects.map((o) => [o.id, o]));
  const label = (x: number, y: number, text: string | null) => {
    if (text) out.push({ kind: 'text', x: r1(Math.max(30, Math.min(770, x))), y: r1(Math.max(14, Math.min(586, y))), text: text.slice(0, 40) });
  };

  // connections first so shapes sit on top of them
  for (const c of cfg.connections) {
    const A = byId.get(c.from), B = byId.get(c.to);
    if (!A || !B) continue;
    if (c.type === 'rod' || c.type === 'rope' || c.type === 'pivot') {
      out.push({ kind: 'line', points: [edge(A, B.position), edge(B, A.position)] });
    } else if (c.type === 'spring') {
      const a = edge(A, B.position), b = edge(B, A.position);
      out.push({ kind: 'path', points: zigzag(a, b) });
      if (c.stiffness !== undefined) label((a.x + b.x) / 2 + 60, (a.y + b.y) / 2, `k = ${c.stiffness} N/m`);
    } else if (c.type === 'orbit' && cfg.simulationType === 'orbital') {
      const r = Math.hypot(A.position.x - B.position.x, A.position.y - B.position.y);
      if (r > (B.radius ?? 0) + 4) out.push({ kind: 'path', points: circle(B.position.x, B.position.y, r) });
    } else if (c.type === 'wire') {
      const ta = (c.fromTerminal ?? 'b') as 'a' | 'b', tb = (c.toTerminal ?? 'a') as 'a' | 'b';
      const p = terminal(A, ta), q = terminal(B, tb);
      const vertical = Math.abs(Math.sin(((A.angle ?? 0) * Math.PI) / 180)) > 0.7;
      const pts = Math.abs(p.x - q.x) < 2 || Math.abs(p.y - q.y) < 2 ? [p, q] : vertical ? [p, { x: p.x, y: q.y }, q] : [p, { x: q.x, y: p.y }, q];
      out.push(pts.length === 2 ? { kind: 'line', points: [pts[0], pts[1]] } : { kind: 'path', points: pts });
    } else if (c.type === 'belt') {
      const ra = A.radius ?? 30, rb = B.radius ?? 30;
      const dx = B.position.x - A.position.x, dy = B.position.y - A.position.y, d = Math.hypot(dx, dy) || 1;
      const nx = -dy / d, ny = dx / d;
      for (const s of [1, -1]) out.push({ kind: 'line', points: [{ x: A.position.x + nx * ra * s, y: A.position.y + ny * ra * s }, { x: B.position.x + nx * rb * s, y: B.position.y + ny * rb * s }] });
    } else if (c.type === 'eats') {
      // arrow points from food to eater: energy flows up the chain
      const from = edge({ ...B, radius: 30 }, A.position), to = edge({ ...A, radius: 30 }, B.position);
      out.push({ kind: 'arrow', points: [from, to] });
    }
  }

  for (const o of cfg.objects) {
    const { x, y } = o.position;
    switch (o.type) {
      case 'circle': case 'star': case 'planet': case 'moon': case 'pulley': {
        const r = o.radius ?? 15;
        out.push({ kind: 'circle', cx: x, cy: y, r });
        const big = o.type === 'star';
        label(x, y + r + 16, o.type === 'circle' ? objectLabel(o) : o.label ?? o.type);
        if (!big && o.velocity && (o.velocity.x || o.velocity.y) && cfg.simulationType === 'physics') {
          const v = Math.hypot(o.velocity.x, o.velocity.y), len = Math.min(110, 40 + v * 3);
          out.push({ kind: 'arrow', points: [{ x: r1(x + (o.velocity.x / v) * (r + 4)), y: r1(y + (o.velocity.y / v) * (r + 4)) }, { x: r1(x + (o.velocity.x / v) * (r + len)), y: r1(y + (o.velocity.y / v) * (r + len)) }] });
          label(x + (o.velocity.x / v) * (r + len) + 20, y + (o.velocity.y / v) * (r + len) - 14, `${r1(v)} m/s`);
        }
        break;
      }
      case 'gear': {
        const r = o.radius ?? 30, teeth = o.teeth ?? Math.max(6, Math.round(r / 3.3));
        const pts: P[] = [];
        for (let i = 0; i <= teeth * 4; i++) {
          const a = (i / (teeth * 4)) * 2 * Math.PI, rr = i % 4 < 2 ? r + 5 : r - 3;
          pts.push({ x: r1(x + Math.cos(a) * rr), y: r1(y + Math.sin(a) * rr) });
        }
        out.push({ kind: 'path', points: pts }, { kind: 'circle', cx: x, cy: y, r: Math.max(4, r * 0.15) });
        label(x, y + r + 20, objectLabel(o));
        break;
      }
      case 'box': case 'ground': case 'wall': case 'ramp': {
        if (o.type === 'ramp' && o.vertices?.length) {
          out.push({ kind: 'polygon', points: o.vertices.map((v) => ({ x: r1(x + v.x), y: r1(y + v.y) })) });
          break;
        }
        const w = o.width ?? 40, h = o.height ?? 40;
        out.push({ kind: 'rect', x: r1(x - w / 2), y: r1(y - h / 2), w, h, angle: o.angle });
        if (o.type === 'box' && !o.isStatic) label(x, y - h / 2 - 14, objectLabel(o));
        else if (o.label && o.type !== 'ground') label(x, y - h / 2 - 14, o.label);
        break;
      }
      case 'polygon': {
        if (o.vertices?.length) out.push({ kind: 'polygon', points: o.vertices.map((v) => ({ x: r1(x + v.x), y: r1(y + v.y) })) });
        if (o.label && !o.isStatic) label(x, y, objectLabel(o));
        else if (o.label) label(x - 30, y + 10, o.label);
        break;
      }
      case 'anchor': {
        out.push({ kind: 'rect', x: x - 60, y: y - 12, w: 120, h: 12 });
        label(x + 95, y - 8, objectLabel(o));
        break;
      }
      case 'battery': case 'bulb': case 'resistor': case 'switch': {
        const a = terminal(o, 'a'), b = terminal(o, 'b');
        const ang = ((o.angle ?? 0) * Math.PI) / 180;
        const vertical = Math.abs(Math.sin(ang)) > 0.7;
        if (o.type === 'bulb') out.push({ kind: 'circle', cx: x, cy: y, r: 16 });
        else if (o.type === 'resistor') out.push({ kind: 'path', points: zigzag(a, b, 4, 8) });
        else if (o.type === 'battery') {
          out.push({ kind: 'rect', x: x - (vertical ? 16 : 30), y: y - (vertical ? 30 : 16), w: vertical ? 32 : 60, h: vertical ? 60 : 32 });
        } else {
          const tip = o.closed === false ? { x: b.x - 8 * Math.cos(ang) + 14 * Math.sin(ang), y: b.y - 8 * Math.sin(ang) - 14 * Math.cos(ang) } : b;
          out.push({ kind: 'line', points: [a, { x: r1(tip.x), y: r1(tip.y) }] });
        }
        if (o.type === 'bulb' || o.type === 'battery') {
          out.push({ kind: 'line', points: [a, edge({ ...o, radius: o.type === 'bulb' ? 16 : vertical ? 30 : 30 }, a)] });
          out.push({ kind: 'line', points: [edge({ ...o, radius: o.type === 'bulb' ? 16 : 30 }, b), b] });
        }
        label(x + (vertical ? 64 : 0), y + (vertical ? 0 : -30), objectLabel(o));
        break;
      }
      case 'species': {
        label(x, y, objectLabel(o));
        break;
      }
    }
  }
  return out.slice(0, 400);
}

/** Custom models: draw every shape at its starting state. */
function customToSketch(cfg: SimulationConfig): Primitive[] {
  if (!cfg.model) return [];
  let shapes: ReturnType<CustomEngine['snapshot']>;
  try {
    shapes = new CustomEngine(cfg).snapshot();
  } catch {
    return [];
  }
  const out: Primitive[] = [];
  for (const s of shapes) {
    if (s.kind === 'circle') out.push({ kind: 'circle', cx: r1(s.x), cy: r1(s.y), r: r1(Math.max(2, s.r ?? 10)) });
    else if (s.kind === 'rect') {
      const w = Math.max(2, s.w ?? 20), h = Math.max(2, s.h ?? 20);
      if (w > 700 && h > 400) continue; // full-screen backgrounds add nothing to a sketch
      out.push({ kind: 'rect', x: r1(s.x - w / 2), y: r1(s.y - h / 2), w: r1(w), h: r1(h), angle: s.angle });
    } else if (s.kind === 'line' || s.kind === 'arrow') {
      const a = { x: r1(s.x), y: r1(s.y) }, b = { x: r1(s.x2 ?? s.x), y: r1(s.y2 ?? s.y) };
      if (Math.hypot(a.x - b.x, a.y - b.y) > 2) out.push({ kind: s.kind, points: [a, b] });
    } else if (s.kind === 'text' && s.text) out.push({ kind: 'text', x: r1(s.x), y: r1(s.y), text: s.text.slice(0, 40) });
  }
  return out.slice(0, 400);
}
