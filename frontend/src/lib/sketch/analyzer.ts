// Offline (non-AI) sketch analyzer.
//
// Turns the vector primitives of a drawing into a SketchAnalysis and a
// SimulationConfig using geometry + handwritten-label keywords. It is used in
// demo mode (no API key) and as a fallback when the AI is unreachable. It is
// deliberately conservative: anything it can't interpret is reported as an
// ambiguity instead of being guessed silently.

import type { Connection, SimObject, SimType, SimulationConfig, SketchAnalysis } from '../schema';
import { validateConfig } from '../schema';
import { educate } from '../knowledge';
import { clamp, dist, distToPolyline, rdp, round, type P } from './geometry';
import {
  center, describe, distToShape, isClosed, isOpen, shapeArea, shapeSize, zigzagCount,
  type Closed, type Open, type Primitive,
} from './primitives';

export interface OfflineResult {
  analysis: SketchAnalysis;
  config: SimulationConfig | null;
  errors: string[];
}

type Text = Extract<Primitive, { kind: 'text' }>;

interface Item {
  prim: Closed | Open;
  index: number;
  labels: string[];
}

export const KEYWORDS: Record<Exclude<SimType, 'unsupported' | 'custom'>, RegExp> = {
  orbital: /\b(sun|star|earth|planet|moon|mars|venus|mercury|jupiter|saturn|uranus|neptune|orbit|solar|comet|asteroid|satellite)\b/g,
  circuit: /\b(battery|batteries|cell|bulb|lamp|light|resistor|switch|circuit|wire|current|volt|volts|ohm|ohms|led)\b|\d+\s*(v|Ω|ohm)\b/g,
  mechanical: /\b(gear|gears|cog|cogs|pulley|belt|motor|crank|sprocket|rpm)\b/g,
  ecosystem: /\b(grass|plant|plants|rabbit|rabbits|fox|foxes|wolf|wolves|deer|sheep|lion|lions|zebra|hawk|owl|mouse|mice|insect|insects|frog|frogs|snake|snakes|prey|predator|predators|algae|fish|shark|eats|food chain|bird|birds|cow|tiger)\b/g,
  physics: /\b(ball|box|block|pendulum|bob|spring|ramp|incline|slope|ground|floor|ceiling|pivot|anchor|kg|mass|weight|throw|launch|projectile|bounce|bouncy|friction|rope|string|lever|seesaw|m\/s)\b/g,
};

export const UNSUPPORTED: { name: string; re: RegExp }[] = [
  { name: 'water cycle', re: /\b(cloud|clouds|rain|evaporat\w*|condens\w*|precipitat\w*|water cycle|ocean|vapou?r)\b/g },
  { name: 'plant growth', re: /\b(seed|seeds|sprout\w*|photosynth\w*|roots?|germinat\w*|soil|sunlight)\b/g },
];

export const PRODUCERS = /\b(grass|plant|plants|algae|tree|trees|leaves|flower|flowers|berries|phytoplankton|seaweed|crops)\b/;
export const HERBIVORES = /\b(rabbit|rabbits|deer|sheep|mouse|mice|insect|insects|grasshopper|caterpillar|cow|zebra|squirrel|zooplankton|snail|goat|herbivore)\b/;
export const CARNIVORES = /\b(fox|foxes|wolf|wolves|lion|lions|hawk|owl|snake|snakes|frog|frogs|shark|eagle|tiger|bear|cat|carnivore|predator)\b/;

const numberIn = (s: string, re: RegExp) => {
  const m = s.match(re);
  return m ? parseFloat(m[1]) : undefined;
};

function slug(s: string, fallback: string) {
  const v = s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24);
  return v || fallback;
}

class Ids {
  used = new Set<string>();
  make(base: string) {
    let id = base, n = 2;
    while (this.used.has(id)) id = `${base}${n++}`;
    this.used.add(id);
    return id;
  }
}

export function analyzeOffline(prims: Primitive[], prompt = ''): OfflineResult {
  const texts = prims.filter((p): p is Text => p.kind === 'text' && p.text.trim().length > 0);
  const images = prims.filter((p) => p.kind === 'image');
  const items: Item[] = prims
    .map((p, index) => ({ p, index }))
    .filter((x): x is { p: Closed | Open; index: number } => isClosed(x.p) || isOpen(x.p))
    .map(({ p, index }) => ({ prim: p, index, labels: [] }));

  const empty = (summary: string, reason: string, question?: string): OfflineResult => ({
    analysis: {
      summary,
      intendedSimulation: 'unsupported',
      confidence: 0,
      supported: false,
      unsupportedReason: reason,
      objects: [],
      relationships: [],
      annotations: texts.map((t) => t.text),
      ambiguities: [],
      clarificationQuestion: question,
    },
    config: null,
    errors: [reason],
  });

  if (!items.length && !texts.length) {
    if (images.length) {
      return empty(
        'An uploaded photo with no drawn shapes.',
        'Reading photos requires the Gemini AI analyzer. In demo mode, trace the main objects over the photo with the drawing tools (or add an API key on the server).',
      );
    }
    return empty('The canvas is empty.', 'Draw something first — for example a circle hanging from a line, or a battery wired to a bulb.');
  }

  // ---- attach handwritten labels to the nearest shape ----------------------
  const looseTexts: Text[] = [];
  for (const t of texts) {
    const pt = { x: t.x, y: t.y };
    let best: Item | null = null;
    let bestScore = Infinity;
    for (const it of items) {
      const d = isClosed(it.prim) ? distToShape(pt, it.prim) : distToPolyline(pt, it.prim.points);
      const limit = isClosed(it.prim) ? Math.max(70, shapeSize(it.prim) * 0.6) : 50;
      const score = isClosed(it.prim) ? d : d + 15; // prefer shapes over lines
      if (d <= limit && score < bestScore) {
        bestScore = score;
        best = it;
      }
    }
    if (best) best.labels.push(t.text.trim());
    else looseTexts.push(t);
  }

  const allText = [...texts.map((t) => t.text), prompt].join(' ').toLowerCase();

  // ---- decide what kind of simulation this is ------------------------------
  const scores: Record<string, number> = {};
  for (const [k, re] of Object.entries(KEYWORDS)) scores[k] = (allText.match(re) || []).length;

  const circles = items.filter((i) => i.prim.kind === 'circle') as (Item & { prim: Extract<Closed, { kind: 'circle' }> })[];
  const concentric = circles.some((a) => circles.some((b) => a !== b && dist({ x: a.prim.cx, y: a.prim.cy }, { x: b.prim.cx, y: b.prim.cy }) < Math.max(10, 0.12 * Math.min(a.prim.r, b.prim.r)) && b.prim.r > a.prim.r * 1.6));
  if (concentric) scores.orbital += 2;
  const tangentPairs = circles.filter((a) => circles.some((b) => a !== b && Math.abs(dist({ x: a.prim.cx, y: a.prim.cy }, { x: b.prim.cx, y: b.prim.cy }) - (a.prim.r + b.prim.r)) < 0.15 * (a.prim.r + b.prim.r))).length;
  if (tangentPairs >= 2 && !scores.physics) scores.mechanical += 1;
  const arrows = items.filter((i) => i.prim.kind === 'arrow').length;
  if (looseTexts.length >= 2 && arrows >= 1 && scores.ecosystem > 0) scores.ecosystem += 1;

  for (const u of UNSUPPORTED) {
    const n = (allText.match(u.re) || []).length;
    const supportedMax = Math.max(...Object.values(scores));
    if (n >= 2 && n > supportedMax) {
      return empty(
        `This looks like a ${u.name} diagram.`,
        `${u.name[0].toUpperCase()}${u.name.slice(1)} simulations aren't supported yet. Sketch2Life can currently simulate mechanics (pendulums, springs, projectiles, collisions, ramps), orbits, simple circuits, gear trains and predator–prey food chains.`,
        'Would you like to draw one of the supported systems instead?',
      );
    }
  }

  const ranked = (Object.entries(scores) as [Exclude<SimType, 'unsupported' | 'custom'>, number][]).sort((a, b) => b[1] - a[1]);
  let type: Exclude<SimType, 'unsupported' | 'custom'> = ranked[0][1] > 0 ? ranked[0][0] : 'physics';
  if (ranked[0][1] > 0 && ranked[1][1] === ranked[0][1] && ranked.find(([k]) => k === 'physics')?.[1] === ranked[0][1]) type = 'physics';

  const ctx: BuildCtx = { items, looseTexts, ids: new Ids(), objects: [], connections: [], ambiguities: [], assumptions: [], recognized: [], prompt: prompt.toLowerCase(), allText };
  if (images.length) ctx.ambiguities.push('The uploaded photo itself was not interpreted offline — only shapes drawn on the canvas were used.');

  let built: Partial<SimulationConfig> | string;
  switch (type) {
    case 'orbital': built = buildOrbital(ctx); break;
    case 'circuit': built = buildCircuit(ctx); break;
    case 'mechanical': built = buildMechanical(ctx); break;
    case 'ecosystem': built = buildEcosystem(ctx); break;
    default: built = buildPhysics(ctx);
  }

  if (typeof built === 'string') {
    const res = empty(`Recognized ${items.length} shape(s) and ${texts.length} label(s), but could not build a ${type} simulation.`, built, 'Can you add labels (for example "ball", "battery", "Sun") or describe what should happen?');
    res.analysis.objects = ctx.recognized.map((r, i) => ({ id: r.objectId || `item${i + 1}`, label: r.label, kind: r.kind, position: r.position, confidence: r.confidence }));
    res.analysis.ambiguities = ctx.ambiguities;
    return res;
  }

  const confidence = round(clamp(0.78 - ctx.ambiguities.length * 0.08 - (ranked[0][1] === 0 ? 0.12 : 0), 0.2, 0.85), 2);
  const draft = {
    version: 1,
    simulationType: type,
    world: { width: 800, height: 600 },
    objects: ctx.objects,
    connections: ctx.connections,
    assumptions: [...ctx.assumptions, 'Interpreted by the offline geometric analyzer (no AI): shapes and handwritten labels were matched with simple rules.'],
    ambiguities: ctx.ambiguities,
    recognized: ctx.recognized.map(({ position: _p, ...r }) => r),
    confidence,
    fidelity: 'educational',
    source: 'offline',
    ...built,
  };
  const enriched = { ...draft, ...educate(draft as SimulationConfig) };
  const { config, errors, fixes } = validateConfig(enriched);
  if (config) config.ambiguities.push(...fixes);

  const analysis: SketchAnalysis = {
    summary: `Offline analysis found ${ctx.objects.length} object(s) and ${ctx.connections.length} connection(s); this looks like a ${type} system.`,
    intendedSimulation: type,
    confidence,
    supported: !!config,
    unsupportedReason: config ? undefined : errors.join('; '),
    objects: ctx.recognized.map((r, i) => ({ id: r.objectId || `item${i + 1}`, label: r.label, kind: r.kind, position: r.position, confidence: r.confidence })),
    relationships: ctx.connections.map((c) => ({ from: c.from, to: c.to, kind: c.type })),
    annotations: texts.map((t) => t.text),
    ambiguities: ctx.ambiguities,
    clarificationQuestion: confidence < 0.45 ? 'I am not confident about this drawing. Could you label the main objects or describe what should happen?' : undefined,
  };
  return { analysis, config, errors };
}

/* =========================================================================
   builders
   ========================================================================= */

interface BuildCtx {
  items: Item[];
  looseTexts: Text[];
  ids: Ids;
  objects: SimObject[];
  connections: Connection[];
  ambiguities: string[];
  assumptions: string[];
  recognized: { label: string; kind: string; confidence: number; objectId?: string; position: P }[];
  prompt: string;
  allText: string;
}

const label = (it: Item) => it.labels.join(' ');
const lower = (it: Item) => label(it).toLowerCase();

function recognize(ctx: BuildCtx, it: Item, what: string, objectId?: string, confidence = 0.7) {
  ctx.recognized.push({ label: (label(it) || what).slice(0, 80), kind: describe(it.prim), confidence, objectId, position: center(it.prim) });
}

/* ---------------------------------------------------------------- physics */

const STATIC_WORDS = /\b(ceiling|ground|floor|wall|ramp|incline|slope|table|fixed|static|shelf|support|stand|roof|hill)\b/;
const ANCHOR_WORDS = /\b(pivot|anchor|hook|nail|pin|hinge|axle)\b/;
const DYNAMIC_PLANK = /\b(plank|lever|seesaw|beam|board|stick|bar)\b/;

export function gravityFromText(t: string): number | undefined {
  if (/\b(zero|no) gravity\b|\bweightless|\bspace\b/.test(t)) return 0;
  const g = numberIn(t, /gravity\s*(?:=|of|to|is)?\s*(-?\d+(?:\.\d+)?)/);
  if (g !== undefined) return g;
  if (/\bmoon\b/.test(t)) return 1.62;
  if (/\bmars\b/.test(t)) return 3.71;
  if (/\bjupiter\b/.test(t)) return 24.79;
  return undefined;
}

function buildPhysics(ctx: BuildCtx): Partial<SimulationConfig> | string {
  const byIndex = new Map<number, SimObject>();
  const closed = ctx.items.filter((i) => isClosed(i.prim));
  const open = ctx.items.filter((i) => isOpen(i.prim));

  for (const it of closed) {
    const p = it.prim as Closed;
    const l = lower(it);
    const c = center(p);
    const mass = numberIn(l, /(\d+(?:\.\d+)?)\s*kg/) ?? round(clamp(shapeArea(p) / 2500, 0.2, 20), 2);
    const mu = numberIn(l, /(?:μ|mu|friction)\s*=?\s*(\d*\.?\d+)/);
    const restitution = /\b(bouncy|rubber|super)\b/.test(l) ? 0.9 : /\b(clay|putty|dough)\b/.test(l) ? 0.1 : /\btennis\b/.test(l) ? 0.7 : undefined;
    const name = label(it).slice(0, 60) || undefined;
    let obj: SimObject;

    if (p.kind === 'circle') {
      if (p.r <= 9 || ANCHOR_WORDS.test(l)) {
        obj = { id: ctx.ids.make(slug(l, 'pivot')), type: 'anchor', label: name || 'pivot', position: c };
      } else if (STATIC_WORDS.test(l)) {
        obj = { id: ctx.ids.make(slug(l, 'post')), type: 'circle', label: name, position: c, radius: round(p.r), isStatic: true };
      } else {
        obj = { id: ctx.ids.make(slug(l, 'ball')), type: 'circle', label: name || 'ball', position: c, radius: round(p.r), mass, restitution: restitution ?? 0.4, friction: mu };
      }
    } else if (p.kind === 'rect') {
      const thin = Math.min(p.w, p.h) <= 24 && Math.max(p.w, p.h) >= 4 * Math.min(p.w, p.h);
      const isStatic = (STATIC_WORDS.test(l) || thin) && !DYNAMIC_PLANK.test(l);
      obj = {
        id: ctx.ids.make(slug(l, isStatic ? (c.y > 400 ? 'ground' : 'wall') : 'box')),
        type: isStatic ? (c.y > 400 && Math.abs(p.angle || 0) < 5 ? 'ground' : 'wall') : 'box',
        label: name || (isStatic ? 'support' : 'box'),
        position: c,
        width: round(p.w),
        height: round(p.h),
        angle: p.angle ? round(p.angle, 2) : undefined,
        mass: isStatic ? undefined : mass,
        isStatic: isStatic || undefined,
        friction: mu,
        restitution,
      };
    } else {
      const triangle = p.points.length === 3;
      const isStatic = (triangle || STATIC_WORDS.test(l)) && !/\b(wedge|block|object)\b/.test(l);
      obj = {
        id: ctx.ids.make(slug(l, triangle ? 'ramp' : 'shape')),
        type: 'polygon',
        label: name || (triangle ? 'ramp' : 'shape'),
        position: c,
        vertices: p.points.map((q) => ({ x: round(q.x - c.x, 2), y: round(q.y - c.y, 2) })),
        isStatic: isStatic || undefined,
        mass: isStatic ? undefined : mass,
        friction: mu,
      };
    }
    ctx.objects.push(obj);
    byIndex.set(it.index, obj);
    recognize(ctx, it, obj.label || obj.type, obj.id, it.labels.length ? 0.8 : 0.65);
  }

  const isDynamic = (o?: SimObject) => !!o && o.type !== 'anchor' && !o.isStatic;
  const hit = (pt: P): SimObject | undefined => {
    let best: SimObject | undefined;
    let bestArea = Infinity;
    for (const it of closed) {
      const o = byIndex.get(it.index)!;
      const p = it.prim as Closed;
      if (distToShape(pt, p) <= 14) {
        const a = o.type === 'anchor' ? 0 : shapeArea(p);
        if (a < bestArea) { bestArea = a; best = o; }
      }
    }
    return best;
  };
  const anchorAt = (pt: P, onto?: SimObject) => {
    const a: SimObject = { id: ctx.ids.make('anchor'), type: 'anchor', label: onto ? `attachment on ${onto.label || onto.id}` : 'fixed point', position: { x: round(pt.x), y: round(pt.y) } };
    ctx.objects.push(a);
    return a;
  };

  // arrows → initial velocities
  let maxSpeed = 0;
  for (const it of open.filter((i) => i.prim.kind === 'arrow')) {
    const [a, b] = (it.prim as Extract<Open, { kind: 'arrow' }>).points;
    const target = hit(a);
    if (!isDynamic(target)) {
      ctx.ambiguities.push('An arrow does not start on a movable object, so it was ignored.');
      recognize(ctx, it, 'arrow (unused)', undefined, 0.4);
      continue;
    }
    const len = dist(a, b) || 1;
    const speed = numberIn(lower(it), /(\d+(?:\.\d+)?)\s*m\/s/) ?? round(clamp(len / 8, 1, 40), 1);
    target!.velocity = { x: round((speed * (b.x - a.x)) / len, 2), y: round((speed * (b.y - a.y)) / len, 2) };
    maxSpeed = Math.max(maxSpeed, speed);
    recognize(ctx, it, `launch velocity ${speed} m/s`, target!.id, 0.75);
  }

  // lines / paths → connectors or terrain
  for (const it of open.filter((i) => i.prim.kind !== 'arrow')) {
    const pts = (it.prim as Open).points;
    const a = pts[0], b = pts[pts.length - 1];
    const l = lower(it);
    const A = hit(a), B = hit(b);
    const spring = zigzagCount(pts) >= 4 || /\bspring\b|k\s*=/.test(l);
    if (A && B && A === B) {
      ctx.ambiguities.push(`A line starts and ends on the same object (${A.label || A.id}); it was ignored.`);
      continue;
    }
    if (isDynamic(A) || isDynamic(B)) {
      let from = A ?? anchorAt(a);
      let to = B ?? anchorAt(b);
      if (from.isStatic && from.type !== 'anchor') from = anchorAt(a, from);
      if (to.isStatic && to.type !== 'anchor') to = anchorAt(b, to);
      const fp = from.type === 'anchor' ? from.position : isDynamic(from) ? from.position : a;
      const tp = to.type === 'anchor' ? to.position : isDynamic(to) ? to.position : b;
      const length = round(dist(fp, tp));
      if (spring) {
        const m = (isDynamic(to) ? to.mass : from.mass) ?? 1;
        const k = numberIn(l, /k\s*=\s*(\d+(?:\.\d+)?)/) ?? round(20 * m, 1);
        ctx.connections.push({ type: 'spring', from: from.id, to: to.id, length, stiffness: k, damping: 0.1 });
        recognize(ctx, it, `spring (k = ${k} N/m)`, undefined, 0.75);
      } else {
        const type = /\b(rope|string|cord|thread)\b/.test(l) ? 'rope' : 'rod';
        ctx.connections.push({ type, from: from.id, to: to.id, length });
        recognize(ctx, it, type === 'rope' ? 'rope' : 'rod / string', undefined, 0.75);
      }
      continue;
    }
    // terrain: nothing movable at either end
    const simplified = it.prim.kind === 'line' ? pts : rdp(pts, 6).slice(0, 12);
    for (let i = 1; i < simplified.length; i++) {
      const p0 = simplified[i - 1], p1 = simplified[i];
      const len = dist(p0, p1);
      if (len < 8) continue;
      const ang = (Math.atan2(p1.y - p0.y, p1.x - p0.x) * 180) / Math.PI;
      const flat = Math.abs(ang) < 6 || Math.abs(Math.abs(ang) - 180) < 6;
      const mid = { x: round((p0.x + p1.x) / 2), y: round((p0.y + p1.y) / 2) };
      const id = ctx.ids.make(flat ? 'ground' : 'ramp');
      ctx.objects.push({ id, type: flat ? 'ground' : 'ramp', label: label(it) || (flat ? 'ground' : 'ramp'), position: mid, width: round(len + 6), height: 10, angle: flat ? undefined : round(ang, 2), isStatic: true });
      if (i === 1) recognize(ctx, it, flat ? 'ground' : 'ramp / slope', id, 0.7);
    }
  }

  // small anchors drawn inside a movable body become pivots (levers, see-saws)
  for (const anchor of ctx.objects.filter((o) => o.type === 'anchor')) {
    if (ctx.connections.some((c) => c.from === anchor.id || c.to === anchor.id)) continue;
    const host = closed.map((it) => ({ it, o: byIndex.get(it.index)! })).find(({ it, o }) => isDynamic(o) && distToShape(anchor.position, it.prim as Closed) === 0);
    if (host) ctx.connections.push({ type: 'pivot', from: host.o.id, to: anchor.id });
  }

  if (!ctx.objects.some(isDynamic)) {
    return 'Nothing in the drawing can move — every shape looks fixed (ground, walls or supports). Draw a ball or a block, or label a shape.';
  }
  for (const t of ctx.looseTexts) ctx.ambiguities.push(`The label "${t.text}" is not near any shape and was not used.`);

  const g = gravityFromText(ctx.allText) ?? 9.81;
  let ppm = 100;
  if (maxSpeed > 0 && g > 0) {
    const range = (maxSpeed * maxSpeed) / g; // metres
    ppm = clamp(Math.floor(560 / range / 5) * 5, 5, 100);
  }
  const hasPendulum = ctx.connections.some((c) => c.type === 'rod' || c.type === 'rope');
  const hasSpring = ctx.connections.some((c) => c.type === 'spring');
  const hasRamp = ctx.objects.some((o) => o.type === 'ramp' || (o.type === 'polygon' && o.isStatic));
  const title = hasSpring ? 'Spring oscillator' : hasPendulum ? 'Pendulum' : maxSpeed ? 'Projectile motion' : hasRamp ? 'Inclined plane' : 'Falling objects';
  if (ppm !== 100) ctx.assumptions.push(`Scale chosen so the motion fits on screen: ${ppm} px = 1 m.`);
  ctx.assumptions.push('Shapes without a mass label get a mass proportional to their area.');
  return {
    title,
    description: `${title} built from your drawing.`,
    parameters: { gravity: g, damping: 0.001, pixelsPerMeter: ppm, showTrails: maxSpeed > 0 || hasPendulum },
  };
}

/* ---------------------------------------------------------------- orbital */

function buildOrbital(ctx: BuildCtx): Partial<SimulationConfig> | string {
  const circles = ctx.items.filter((i) => i.prim.kind === 'circle');
  if (!circles.length) return 'An orbital system needs at least one circle for the star or planet.';
  const circ = (i: Item) => i.prim as Extract<Closed, { kind: 'circle' }>;
  const star = circles.find((i) => /\b(sun|star)\b/.test(lower(i))) ?? circles.reduce((a, b) => (circ(b).r > circ(a).r ? b : a));
  const sc = { x: circ(star).cx, y: circ(star).cy };
  const sr = circ(star).r;
  const starObj: SimObject = { id: ctx.ids.make(slug(lower(star), 'sun')), type: 'star', label: label(star) || 'Sun', position: { x: round(sc.x), y: round(sc.y) }, radius: round(clamp(sr, 8, 80)), mass: 1000, color: '#fbbf24' };
  ctx.objects.push(starObj);
  recognize(ctx, star, starObj.label!, starObj.id, star.labels.length ? 0.85 : 0.65);

  const bodies: { it: Item; obj: SimObject }[] = [];
  for (const it of circles) {
    if (it === star) continue;
    const c = circ(it);
    const concentric = dist({ x: c.cx, y: c.cy }, sc) < Math.max(10, 0.12 * c.r) && c.r > sr * 1.6;
    if (concentric && !it.labels.length) {
      ctx.recognized.push({ label: 'orbit path', kind: 'circle', confidence: 0.7, position: { x: c.cx, y: c.cy } });
      continue;
    }
    const l = lower(it);
    const isMoon = /\bmoon\b/.test(l);
    const obj: SimObject = {
      id: ctx.ids.make(slug(l, isMoon ? 'moon' : 'planet')),
      type: isMoon ? 'moon' : 'planet',
      label: label(it) || (isMoon ? 'moon' : `planet ${bodies.length + 1}`),
      position: { x: round(c.cx), y: round(c.cy) },
      radius: round(clamp(c.r, 2, 40)),
      mass: isMoon ? 0.5 : round(clamp(c.r * c.r * 0.6, 1, 80), 1),
      color: PLANET_COLORS[bodies.length % PLANET_COLORS.length],
    };
    bodies.push({ it, obj });
  }
  if (!bodies.length) return 'Only one body was found. Draw at least one planet near the star.';

  // small unlabeled bodies right next to a planet are treated as its moons
  for (const b of bodies) {
    if (b.obj.type === 'moon') continue;
    const host = bodies.find((h) => h !== b && h.obj.type === 'planet' && (h.obj.radius ?? 0) > (b.obj.radius ?? 0) * 1.6 && dist(h.obj.position, b.obj.position) < (h.obj.radius ?? 0) * 4 + 30);
    if (host && !b.it.labels.length) { b.obj.type = 'moon'; b.obj.mass = 0.5; b.obj.label = 'moon'; }
  }
  for (const b of bodies) {
    ctx.objects.push(b.obj);
    recognize(ctx, b.it, b.obj.label!, b.obj.id, b.it.labels.length ? 0.85 : 0.6);
    let parent: SimObject = starObj;
    if (b.obj.type === 'moon') {
      const planets = bodies.filter((x) => x.obj.type === 'planet');
      if (planets.length) parent = planets.reduce((p, q) => (dist(q.obj.position, b.obj.position) < dist(p.obj.position, b.obj.position) ? q : p)).obj;
      // keep moons inside their planet's sphere of influence
      const d = dist(parent.position, b.obj.position);
      const hill = dist(parent.position, starObj.position) * Math.cbrt((parent.mass ?? 1) / 3000);
      if (parent !== starObj && d > hill * 0.5) {
        parent.mass = round(Math.min(200, 3000 * (2 * d / dist(parent.position, starObj.position)) ** 3), 1);
        ctx.assumptions.push(`${parent.label}'s mass was raised so it can hold on to ${b.obj.label} at the drawn distance.`);
      }
    }
    ctx.connections.push({ type: 'orbit', from: b.obj.id, to: parent.id });
  }
  for (const it of ctx.items.filter((i) => i.prim.kind === 'arrow')) {
    const [a, b] = (it.prim as Extract<Open, { kind: 'arrow' }>).points;
    const owner = bodies.find((x) => dist(x.obj.position, a) <= (x.obj.radius ?? 5) + 14);
    if (owner) {
      owner.obj.velocity = { x: round((b.x - a.x) * 1.2), y: round((b.y - a.y) * 1.2) };
      recognize(ctx, it, `initial velocity of ${owner.obj.label}`, owner.obj.id, 0.6);
    }
  }
  ctx.assumptions.push('Masses and distances are scaled for visibility, not to real proportions.', 'Bodies without a drawn velocity arrow start on circular orbits.');
  return {
    title: bodies.length > 1 ? 'Planetary system' : 'Orbit',
    description: `${bodies.length} bod${bodies.length > 1 ? 'ies' : 'y'} orbiting ${starObj.label}.`,
    parameters: { gravityStrength: 1, timeScale: 1, showTrails: true },
  };
}

const PLANET_COLORS = ['#38bdf8', '#f97316', '#a78bfa', '#34d399', '#f472b6', '#facc15'];

/* ---------------------------------------------------------------- circuit */

type CompType = 'battery' | 'bulb' | 'resistor' | 'switch';

function buildCircuit(ctx: BuildCtx): Partial<SimulationConfig> | string {
  const closed = ctx.items.filter((i) => isClosed(i.prim));
  const wires = ctx.items.filter((i) => isOpen(i.prim));
  if (!closed.length) return 'No components found. Draw boxes or circles for the battery, bulbs and resistors, and label them.';

  interface Comp { it: Item; obj: SimObject; a: P; b: P }
  const comps: Comp[] = [];
  let haveBattery = false;
  // first pass: labelled components
  const kindOf = (it: Item): CompType | undefined => {
    const l = lower(it);
    if (/\b(battery|cell|power|supply)\b|\d+(\.\d+)?\s*v\b/.test(l)) return 'battery';
    if (/\b(bulb|lamp|light|led)\b/.test(l)) return 'bulb';
    if (/\bswitch\b/.test(l)) return 'switch';
    if (/\b(resistor|resistance)\b|\d+\s*(Ω|ohm)|^r\d*$/.test(l)) return 'resistor';
    return undefined;
  };
  const sorted = [...closed].sort((x, y) => shapeArea(y.prim as Closed) - shapeArea(x.prim as Closed));
  const kinds = new Map<Item, CompType>();
  for (const it of sorted) { const k = kindOf(it); if (k) kinds.set(it, k); if (k === 'battery') haveBattery = true; }
  for (const it of sorted) {
    if (kinds.has(it)) continue;
    const p = it.prim as Closed;
    let k: CompType;
    if (p.kind === 'circle') k = 'bulb';
    else if (!haveBattery) { k = 'battery'; haveBattery = true; }
    else k = p.kind === 'rect' && Math.min(p.w, p.h) < 22 ? 'switch' : 'resistor';
    kinds.set(it, k);
    ctx.assumptions.push(`An unlabeled ${describe(p)} was interpreted as a ${k}.`);
  }

  const endpoints = wires.flatMap((w) => { const pts = (w.prim as Open).points; return [pts[0], pts[pts.length - 1]]; });
  for (const it of closed) {
    const p = it.prim as Closed;
    const k = kinds.get(it)!;
    const l = lower(it);
    const c = center(p);
    let vertical: boolean;
    let half: number;
    if (p.kind === 'rect') {
      vertical = p.h > p.w;
      half = Math.max(p.w, p.h) / 2;
    } else {
      half = p.kind === 'circle' ? p.r : shapeSize(p) / 2;
      const near = endpoints.filter((e) => dist(e, c) < half + 40);
      const dy = near.reduce((s, e) => s + Math.abs(e.y - c.y), 0);
      const dx = near.reduce((s, e) => s + Math.abs(e.x - c.x), 0);
      vertical = dy > dx;
    }
    const a = vertical ? { x: c.x, y: c.y - half } : { x: c.x - half, y: c.y };
    const b = vertical ? { x: c.x, y: c.y + half } : { x: c.x + half, y: c.y };
    const obj: SimObject = {
      id: ctx.ids.make(slug(k, k)),
      type: k,
      label: label(it) || k,
      position: { x: round(c.x), y: round(c.y) },
      angle: vertical ? 90 : undefined,
    };
    if (k === 'battery') { obj.voltage = numberIn(l, /(\d+(?:\.\d+)?)\s*v\b/) ?? 6; obj.resistance = 0.1; }
    if (k === 'bulb') obj.resistance = numberIn(l, /(\d+(?:\.\d+)?)\s*(?:Ω|ohm)/) ?? 12;
    if (k === 'resistor') obj.resistance = numberIn(l, /(\d+(?:\.\d+)?)\s*(?:Ω|ohm)/) ?? 10;
    if (k === 'switch') obj.closed = !/\bopen\b/.test(l);
    ctx.objects.push(obj);
    comps.push({ it, obj, a, b });
    recognize(ctx, it, obj.label!, obj.id, it.labels.length ? 0.85 : 0.6);
  }

  // --- nets: union-find over component terminals and wires -----------------
  const parent = new Map<string, string>();
  const find = (k: string): string => { const p = parent.get(k) ?? k; if (p === k) return k; const r = find(p); parent.set(k, r); return r; };
  const union = (x: string, y: string) => { const a = find(x), b = find(y); if (a !== b) parent.set(a, b); };
  const term = (c: Comp, t: 'a' | 'b') => `${c.obj.id}.${t}`;

  const nearestTerminal = (pt: P): string | undefined => {
    let best: string | undefined, bestD = Infinity;
    for (const c of comps) {
      const onShape = distToShape(pt, c.it.prim as Closed) <= 16;
      for (const t of ['a', 'b'] as const) {
        const d = dist(pt, c[t]);
        if ((onShape || d < 36) && d < bestD) { bestD = d; best = term(c, t); }
      }
    }
    return best;
  };
  wires.forEach((w, i) => {
    const pts = (w.prim as Open).points;
    const key = `wire${i}`;
    for (const end of [pts[0], pts[pts.length - 1]]) {
      const t = nearestTerminal(end);
      if (t) { union(key, t); continue; }
      const other = wires.findIndex((o, j) => j !== i && distToPolyline(end, (o.prim as Open).points) < 14);
      if (other >= 0) union(key, `wire${other}`);
      else ctx.ambiguities.push('A wire end is not touching any component or other wire.');
    }
    recognize(ctx, w, 'wire', undefined, 0.7);
  });

  const nets = new Map<string, string[]>();
  for (const c of comps) for (const t of ['a', 'b'] as const) {
    const root = find(term(c, t));
    nets.set(root, [...(nets.get(root) || []), term(c, t)]);
  }
  for (const members of nets.values()) {
    for (let i = 1; i < members.length; i++) {
      const [f, ft] = members[i - 1].split('.') as [string, 'a' | 'b'];
      const [tt0, tt] = members[i].split('.') as [string, 'a' | 'b'];
      ctx.connections.push({ type: 'wire', from: f, fromTerminal: ft, to: tt0, toTerminal: tt });
    }
  }
  for (const c of comps) {
    const wired = ctx.connections.some((x) => x.from === c.obj.id || x.to === c.obj.id);
    if (!wired) ctx.ambiguities.push(`${c.obj.label} is not connected to anything.`);
  }
  if (!haveBattery) ctx.ambiguities.push('No battery was found, so no current can flow.');
  ctx.assumptions.push('Wires have zero resistance.', 'Bulbs are modelled as fixed resistors (12 Ω unless labelled).');
  const bulbs = comps.filter((c) => c.obj.type === 'bulb').length;
  return {
    title: bulbs > 1 ? 'Bulb circuit' : 'Light bulb circuit',
    description: `A circuit with ${comps.length} component(s) built from your drawing.`,
    parameters: { timeScale: 1 },
  };
}

/* ------------------------------------------------------------- mechanical */

function buildMechanical(ctx: BuildCtx): Partial<SimulationConfig> | string {
  const circles = ctx.items.filter((i) => i.prim.kind === 'circle');
  if (!circles.length) return 'Draw gears or pulleys as circles.';
  const circ = (i: Item) => i.prim as Extract<Closed, { kind: 'circle' }>;
  const gears: { it: Item; obj: SimObject }[] = [];
  for (const it of circles) {
    const c = circ(it);
    const l = lower(it);
    const pulley = /\b(pulley|wheel)\b/.test(l);
    const obj: SimObject = {
      id: ctx.ids.make(slug(l, pulley ? 'pulley' : 'gear')),
      type: pulley ? 'pulley' : 'gear',
      label: label(it) || (pulley ? 'pulley' : `gear ${gears.length + 1}`),
      position: { x: round(c.cx), y: round(c.cy) },
      radius: round(c.r),
      teeth: pulley ? undefined : Math.round(clamp(c.r / 3.3, 6, 120)),
      color: PLANET_COLORS[gears.length % PLANET_COLORS.length],
    };
    gears.push({ it, obj });
  }
  const driver = gears.find((g) => /\b(motor|drive|driver|crank|handle)\b|rpm/.test(lower(g.it))) ?? gears.reduce((a, b) => ((b.obj.radius ?? 0) > (a.obj.radius ?? 0) ? b : a));
  driver.obj.rpm = numberIn(lower(driver.it), /(-?\d+(?:\.\d+)?)\s*rpm/) ?? 30;
  for (const g of gears) { ctx.objects.push(g.obj); recognize(ctx, g.it, g.obj.label!, g.obj.id, g.it.labels.length ? 0.85 : 0.65); }

  const key = (a: string, b: string) => [a, b].sort().join('|');
  const linked = new Set<string>();
  for (let i = 0; i < gears.length; i++) for (let j = i + 1; j < gears.length; j++) {
    const A = gears[i].obj, B = gears[j].obj;
    const d = dist(A.position, B.position);
    const rs = (A.radius ?? 0) + (B.radius ?? 0);
    if (d < 8) { ctx.connections.push({ type: 'axle', from: A.id, to: B.id }); linked.add(key(A.id, B.id)); }
    else if (Math.abs(d - rs) < 0.15 * rs) { ctx.connections.push({ type: 'mesh', from: A.id, to: B.id }); linked.add(key(A.id, B.id)); }
  }
  for (const it of ctx.items.filter((i) => isOpen(i.prim))) {
    const pts = (it.prim as Open).points;
    const near = (pt: P) => gears.find((g) => Math.abs(dist(pt, g.obj.position) - (g.obj.radius ?? 0)) < 16 || dist(pt, g.obj.position) < (g.obj.radius ?? 0));
    const A = near(pts[0]), B = near(pts[pts.length - 1]);
    if (A && B && A !== B && !linked.has(key(A.obj.id, B.obj.id))) {
      ctx.connections.push({ type: 'belt', from: A.obj.id, to: B.obj.id });
      linked.add(key(A.obj.id, B.obj.id));
      recognize(ctx, it, 'belt', undefined, 0.7);
    }
  }
  for (const g of gears) if (!ctx.connections.some((c) => c.from === g.obj.id || c.to === g.obj.id) && g !== driver) ctx.ambiguities.push(`${g.obj.label} doesn't touch any other gear, so it will not turn.`);
  ctx.assumptions.push('Gears that touch are assumed to mesh; lines between two wheels are treated as belts.', 'Gears and belts never slip.');
  return { title: 'Gear train', description: `${gears.length} gears/pulleys driven by ${driver.obj.label}.`, parameters: { motorRpm: driver.obj.rpm, timeScale: 1 } };
}

/* -------------------------------------------------------------- ecosystem */

function buildEcosystem(ctx: BuildCtx): Partial<SimulationConfig> | string {
  interface Node { name: string; pos: P; it?: Item; obj?: SimObject }
  const nodes: Node[] = [];
  for (const it of ctx.items.filter((i) => isClosed(i.prim) && i.labels.length)) nodes.push({ name: label(it), pos: center(it.prim), it });
  for (const t of ctx.looseTexts) nodes.push({ name: t.text.trim(), pos: { x: t.x, y: t.y } });
  ctx.looseTexts = [];
  if (nodes.length < 2) return 'A food chain needs at least two labelled organisms (for example "grass → rabbit").';

  const nearest = (pt: P) => nodes.reduce((a, b) => (dist(b.pos, pt) < dist(a.pos, pt) ? b : a));
  const eats: [Node, Node][] = []; // [eater, eaten]
  for (const it of ctx.items.filter((i) => isOpen(i.prim))) {
    const pts = (it.prim as Open).points;
    const A = nearest(pts[0]), B = nearest(pts[pts.length - 1]);
    if (A === B) continue;
    eats.push([B, A]); // energy flows A → B, so B eats A
    recognize(ctx, it, `${A.name} → ${B.name}`, undefined, 0.7);
  }
  if (!eats.length) return 'Draw arrows between organisms to show who eats whom (arrows point from food to eater).';

  const roleOf = (n: Node): 'producer' | 'herbivore' | 'carnivore' => {
    const l = n.name.toLowerCase();
    if (PRODUCERS.test(l)) return 'producer';
    if (CARNIVORES.test(l)) return 'carnivore';
    if (HERBIVORES.test(l)) return 'herbivore';
    const eatsSomething = eats.some(([e]) => e === n);
    if (!eatsSomething) return 'producer';
    return eats.some(([e, f]) => e === n && eats.some(([e2]) => e2 === f)) ? 'carnivore' : 'herbivore';
  };
  const COLORS = { producer: '#4ade80', herbivore: '#e5e7eb', carnivore: '#fb923c' };
  for (const n of nodes) {
    const role = roleOf(n);
    n.obj = {
      id: ctx.ids.make(slug(n.name, 'species')),
      type: 'species',
      label: n.name.slice(0, 60),
      position: { x: round(n.pos.x), y: round(n.pos.y) },
      role,
      population: role === 'producer' ? 600 : role === 'herbivore' ? 40 : 8,
      growthRate: role === 'producer' ? 0.8 : undefined,
      deathRate: role === 'producer' ? undefined : role === 'herbivore' ? 0.3 : 0.4,
      color: COLORS[role],
    };
    ctx.objects.push(n.obj);
    ctx.recognized.push({ label: n.name, kind: n.it ? describe(n.it.prim) : 'text', confidence: 0.75, objectId: n.obj.id, position: n.pos });
  }
  for (const [eater, eaten] of eats) {
    const rate = eaten.obj!.role === 'producer' ? 0.01 : 0.02;
    ctx.connections.push({ type: 'eats', from: eater.obj!.id, to: eaten.obj!.id, rate });
  }
  ctx.assumptions.push('Arrows are read as energy flow: they point from the food to the organism that eats it.', 'Starting populations and rates are typical textbook values, not measurements.');
  return {
    title: 'Food chain',
    description: `Population dynamics for ${nodes.map((n) => n.name).join(', ')}.`,
    parameters: { carryingCapacity: 1000, efficiency: 0.3, timeScale: 1 },
  };
}
