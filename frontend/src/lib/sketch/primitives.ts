// A drawing reduced to geometric primitives in the 800 × 600 sketch space.
// Fabric objects, freehand strokes and example sketches all become these,
// and they are what the offline analyzer and the AI "vector hints" use.

import {
  bbox, centroid, convexHull, dedupe, dist, mean, pathLength, pointSegDist, rdp, rdpClosed, resample,
  selfIntersects, signedArea, type P,
} from './geometry';

export type Primitive =
  | { kind: 'circle'; cx: number; cy: number; r: number; color?: string }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; angle?: number; color?: string }
  | { kind: 'polygon'; points: P[]; color?: string }
  | { kind: 'line'; points: [P, P]; color?: string }
  | { kind: 'arrow'; points: [P, P]; color?: string }
  | { kind: 'path'; points: P[]; color?: string }
  | { kind: 'text'; x: number; y: number; text: string; color?: string }
  | { kind: 'image'; x: number; y: number; w: number; h: number };

export const SKETCH_WIDTH = 800;
export const SKETCH_HEIGHT = 600;

/**
 * Classify a freehand stroke. Closed round loops become circles, other closed
 * loops polygons/rects, straight open strokes lines, everything else a path.
 */
export function recognizeStroke(raw: P[]): Primitive | null {
  const pts = trimOvershoot(dedupe(raw, 1));
  if (pts.length < 2 || pathLength(pts) < 8) return null;

  const box = bbox(pts);
  const diag = Math.hypot(box.w, box.h);
  const gap = dist(pts[0], pts[pts.length - 1]);
  const loop = resample(pts, 64);
  const perimeter = pathLength(loop, true);
  const area = Math.abs(signedArea(loop));
  const compactness = (4 * Math.PI * area) / (perimeter * perimeter);
  const closed = pts.length >= 6 && gap < Math.max(22, 0.28 * diag) && compactness > 0.12 && diag > 14;

  if (!closed) {
    const length = pathLength(pts);
    const chord = dist(pts[0], pts[pts.length - 1]);
    let maxDev = 0;
    for (const p of pts) maxDev = Math.max(maxDev, pointSegDist(p, pts[0], pts[pts.length - 1]));
    if (chord > 0.92 * length || maxDev < Math.max(4, 0.04 * length)) {
      return { kind: 'line', points: [pts[0], pts[pts.length - 1]] };
    }
    return { kind: 'path', points: rdp(pts, Math.max(1.5, diag * 0.01)) };
  }

  const c = mean(loop);
  const radii = loop.map((p) => dist(p, c));
  const r = radii.reduce((s, v) => s + v, 0) / radii.length;
  const sd = Math.sqrt(radii.reduce((s, v) => s + (v - r) ** 2, 0) / radii.length);
  let vertices = rdpClosed(pts, Math.max(3, diag * 0.035));
  if (sd / r < 0.17 && compactness > 0.72 && vertices.length >= 7) {
    return { kind: 'circle', cx: c.x, cy: c.y, r };
  }
  if (vertices.length < 3 || selfIntersects(vertices) || Math.abs(signedArea(vertices)) < 40) {
    vertices = convexHull(pts);
  }
  if (vertices.length === 4 && isRectangular(vertices)) {
    // oriented rectangle from its longest edge
    const edges = [0, 1, 2, 3].map((i) => [vertices[i], vertices[(i + 1) % 4]] as const);
    const e = edges.reduce((best, cur) => (dist(cur[0], cur[1]) > dist(best[0], best[1]) ? cur : best));
    let angle = (Math.atan2(e[1].y - e[0].y, e[1].x - e[0].x) * 180) / Math.PI;
    angle = ((angle % 180) + 180) % 180;
    if (angle > 90) angle -= 180;
    const ctr = centroid(vertices);
    const w = dist(e[0], e[1]);
    const h = Math.abs(signedArea(vertices)) / w;
    if (Math.abs(angle) < 6) angle = 0;
    return { kind: 'rect', x: ctr.x - w / 2, y: ctr.y - h / 2, w, h, angle: angle || undefined };
  }
  return { kind: 'polygon', points: vertices };
}

function isRectangular(v: P[]) {
  let right = 0;
  for (let i = 0; i < 4; i++) {
    const a = v[(i + 3) % 4], b = v[i], c = v[(i + 1) % 4];
    const v1 = { x: a.x - b.x, y: a.y - b.y };
    const v2 = { x: c.x - b.x, y: c.y - b.y };
    const cos = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
    if (Math.abs(cos) < 0.3) right++;
  }
  return right >= 3;
}

function trimOvershoot(pts: P[]) {
  if (pts.length < 12) return pts;
  const total = pathLength(pts);
  let travelled = 0, best = -1;
  let bestD = dist(pts[0], pts[pts.length - 1]);
  for (let i = 1; i < pts.length; i++) {
    travelled += dist(pts[i - 1], pts[i]);
    if (travelled < total * 0.6) continue;
    const d = dist(pts[0], pts[i]);
    if (d < bestD) { bestD = d; best = i; }
  }
  return best > 0 && bestD < total * 0.05 ? pts.slice(0, best + 1) : pts;
}

/** Zig-zag detector used for springs: counts sign changes across the chord. */
export function zigzagCount(points: P[]) {
  if (points.length < 4) return 0;
  const a = points[0], b = points[points.length - 1];
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  let last = 0, flips = 0;
  for (const p of points) {
    const side = ((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
    if (Math.abs(side) < 3) continue;
    const s = Math.sign(side);
    if (last && s !== last) flips++;
    last = s;
  }
  return flips;
}

/* ---------------------------------------------------------- shape helpers */

export type Closed = Extract<Primitive, { kind: 'circle' | 'rect' | 'polygon' }>;
export type Open = Extract<Primitive, { kind: 'line' | 'arrow' | 'path' }>;

export const isClosed = (p: Primitive): p is Closed => p.kind === 'circle' || p.kind === 'rect' || p.kind === 'polygon';
export const isOpen = (p: Primitive): p is Open => p.kind === 'line' || p.kind === 'arrow' || p.kind === 'path';

export function center(p: Primitive): P {
  switch (p.kind) {
    case 'circle': return { x: p.cx, y: p.cy };
    case 'rect': return { x: p.x + p.w / 2, y: p.y + p.h / 2 };
    case 'polygon': return centroid(p.points);
    case 'text': return { x: p.x, y: p.y };
    case 'image': return { x: p.x + p.w / 2, y: p.y + p.h / 2 };
    default: return mean(p.points);
  }
}

export function rectCorners(r: Extract<Primitive, { kind: 'rect' }>): P[] {
  const c = { x: r.x + r.w / 2, y: r.y + r.h / 2 };
  const a = ((r.angle || 0) * Math.PI) / 180;
  const cos = Math.cos(a), sin = Math.sin(a);
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    const x = (sx * r.w) / 2, y = (sy * r.h) / 2;
    return { x: c.x + x * cos - y * sin, y: c.y + x * sin + y * cos };
  });
}

export function outline(p: Closed): P[] {
  if (p.kind === 'circle') {
    return Array.from({ length: 32 }, (_, i) => {
      const t = (i / 32) * Math.PI * 2;
      return { x: p.cx + Math.cos(t) * p.r, y: p.cy + Math.sin(t) * p.r };
    });
  }
  if (p.kind === 'rect') return rectCorners(p);
  return p.points;
}

/** Distance from a point to a closed shape (0 when inside). */
export function distToShape(pt: P, s: Closed): number {
  if (s.kind === 'circle') return Math.max(0, dist(pt, { x: s.cx, y: s.cy }) - s.r);
  const poly = outline(s);
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if (a.y > pt.y !== b.y > pt.y && pt.x < ((b.x - a.x) * (pt.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  if (inside) return 0;
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) best = Math.min(best, pointSegDist(pt, poly[i], poly[(i + 1) % poly.length]));
  return best;
}

export function shapeSize(s: Closed): number {
  if (s.kind === 'circle') return s.r * 2;
  if (s.kind === 'rect') return Math.max(s.w, s.h);
  const b = bbox(s.points);
  return Math.max(b.w, b.h);
}

export function shapeArea(s: Closed): number {
  if (s.kind === 'circle') return Math.PI * s.r * s.r;
  if (s.kind === 'rect') return s.w * s.h;
  return Math.abs(signedArea(s.points));
}

export function describe(p: Primitive): string {
  switch (p.kind) {
    case 'circle': return 'circle';
    case 'rect': return 'rectangle';
    case 'polygon': return p.points.length === 3 ? 'triangle' : `${p.points.length}-sided shape`;
    case 'line': return 'line';
    case 'arrow': return 'arrow';
    case 'path': return zigzagCount(p.points) >= 4 ? 'zigzag' : 'curve';
    case 'text': return 'text';
    case 'image': return 'photo';
  }
}
