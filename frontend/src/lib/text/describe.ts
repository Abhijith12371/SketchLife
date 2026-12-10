// Offline text → simulation: understands plain-language descriptions such as
// "a 2 kg pendulum 3 m long on the Moon" or "three bulbs in parallel with a
// 9 V battery" and builds a configuration from the numbers it finds.
// Used in demo mode and as the fallback when Gemini is unavailable.

import { educate } from '../knowledge';
import { validateConfig, type Connection, type SimObject, type SimType, type SimulationConfig, type SketchAnalysis } from '../schema';
import { CARNIVORES, gravityFromText, HERBIVORES, KEYWORDS, PRODUCERS, UNSUPPORTED } from '../sketch/analyzer';
import { G_BASE } from '../sim/orbital';

export interface TextResult {
  config: SimulationConfig | null;
  analysis: SketchAnalysis;
  errors: string[];
}

type Draft = Pick<SimulationConfig, 'title' | 'simulationType' | 'objects' | 'connections' | 'parameters'> & { description: string };

const W = 800, H = 600;
const FLOOR = 540; // top surface of the floor

/* ------------------------------------------------------------ number reading */

const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, single: 1, two: 2, pair: 2, couple: 2, double: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
const NUM = String.raw`(\d+(?:\.\d+)?)`;

class Reader {
  readonly t: string;
  /** What was read from the text (shown as annotations). */
  read: string[] = [];
  /** Defaults that had to be assumed. */
  assumed: string[] = [];
  constructor(text: string) {
    this.t = ` ${text.toLowerCase().replace(/[“”]/g, '"').replace(/\s+/g, ' ')} `;
  }
  all(re: RegExp): number[] {
    return [...this.t.matchAll(new RegExp(re.source, 'g'))].map((m) => parseFloat(m[1])).filter(Number.isFinite);
  }
  one(re: RegExp): number | undefined {
    return this.all(re)[0];
  }
  has(re: RegExp) {
    return re.test(this.t);
  }
  /** "three planets", "2 light bulbs", "a pair of gears" */
  count(noun: string, max = 8): number | undefined {
    const unit = String.raw`(?:kg|kilograms?|g|m|meters?|metres?|cm|s|seconds?|v|volts?|ohms?|rpm|teeth|degrees?|n\/m|m\/s)\b`;
    const m = this.t.match(new RegExp(String.raw`\b(\d+|${Object.keys(WORDS).join('|')})\s+(?!${unit})(?:of\s+)?(?:(?!${unit})[a-z-]+\s+){0,2}?${noun}`));
    if (!m) return undefined;
    const n = /\d/.test(m[1]) ? parseInt(m[1], 10) : WORDS[m[1]];
    return Math.max(1, Math.min(max, n));
  }
  /** Value with a default, recording which one was used. */
  value(found: number | undefined, fallback: number, what: string, unit = ''): number {
    if (found !== undefined) {
      this.read.push(`${what}: ${found}${unit ? ' ' + unit : ''}`);
      return found;
    }
    this.assumed.push(`No ${what} given — assumed ${fallback}${unit ? ' ' + unit : ''}.`);
    return fallback;
  }
}

const KG = new RegExp(String.raw`${NUM}\s*(?:kg|kilograms?|kilos?)\b`);
const SPEED = new RegExp(String.raw`${NUM}\s*(?:m\/s|meters? per second|metres? per second|mps)`);
const ANGLE = new RegExp(String.raw`${NUM}\s*(?:°|degrees?\b|deg\b)`);
const METERS = new RegExp(String.raw`${NUM}\s*(?:m|meters?|metres?)(?![\w/])`);
const STIFF = new RegExp(String.raw`(?:k\s*=\s*${NUM}|${NUM}\s*n\/m)`);
const VOLTS = new RegExp(String.raw`${NUM}\s*(?:v|volts?)(?![\w/])`);
const OHMS = new RegExp(String.raw`${NUM}\s*(?:Ω|ohms?)`);
const RPM = new RegExp(String.raw`${NUM}\s*rpm`);
const TEETH = new RegExp(String.raw`${NUM}\s*teeth`);
const FRICTION = new RegExp(String.raw`(?:friction|μ|\bmu\b)\s*(?:coefficient\s*)?(?:of|=|:|is)?\s*(\d*\.?\d+)(?!\s*(?:m\b|kg|°|deg|v\b))`);
const BOUNCE = new RegExp(String.raw`(?:restitution|bounciness|elasticity)\s*(?:of|=|:|is)?\s*(\d*\.?\d+)(?!\s*(?:m\b|kg|°|deg))`);

const stiffness = (r: Reader) => {
  const m = r.t.match(new RegExp(STIFF.source));
  return m ? parseFloat(m[1] ?? m[2]) : undefined;
};

/* ------------------------------------------------------------ classification */

const SCENES: { kind: string; type: SimType; re: RegExp }[] = [
  { kind: 'pendulum', type: 'physics', re: /\bpendul|\bswing(?:s|ing)?\b|\bbob\b/ },
  { kind: 'spring', type: 'physics', re: /\bspring|oscillat|hooke/ },
  { kind: 'incline', type: 'physics', re: /\b(ramp|incline|inclined|slope|hill)\b/ },
  { kind: 'projectile', type: 'physics', re: /\b(throw|thrown|throws|launch\w*|kick\w*|shoot|shot|fire[sd]?|cannon\w*|projectile|toss\w*|catapult)\b/ },
  { kind: 'collision', type: 'physics', re: /\b(collid\w*|collision|crash\w*|head-on|toward each other|towards each other|momentum)\b/ },
  { kind: 'falling', type: 'physics', re: /\b(drop\w*|fall\w*|bounc\w*|ball|balls|box|boxes|block)\b/ },
];

function classify(r: Reader): { type: SimType | null; scores: Record<string, number> } {
  const scores: Record<string, number> = {};
  for (const [type, re] of Object.entries(KEYWORDS)) scores[type] = (r.t.match(new RegExp(re.source, 'g')) ?? []).length;
  // "moon" alone (e.g. "on the moon") is a gravity setting, not astronomy
  if (scores.orbital && !/\b(orbit\w*|planet\w*|solar|sun|star|comet)\b/.test(r.t) && (scores.physics || SCENES.some((x) => x.re.test(r.t)))) {
    scores.orbital = 0;
    scores.physics = Math.max(1, scores.physics ?? 0);
  }
  // "light" in "light ball" etc. is not a circuit
  if (scores.circuit && !/\b(battery|bulb|lamp|resistor|circuit|switch|volt\w*|ohm\w*|current)\b|\d\s*v\b/.test(r.t)) scores.circuit = 0;
  const best = Object.entries(scores).sort((a, b) => b[1] - a[1])[0];
  if (best && best[1] > 0) return { type: best[0] as SimType, scores };
  if (SCENES.some((s) => s.re.test(r.t))) return { type: 'physics', scores: { ...scores, physics: 1 } };
  return { type: null, scores };
}

/* ------------------------------------------------------------ physics builders */

function gravity(r: Reader): number {
  const g = gravityFromText(r.t);
  if (g !== undefined) r.read.push(`gravity: ${g} m/s²`);
  return g ?? 9.81;
}

function pendulum(r: Reader): Draft {
  const g = gravity(r);
  const double = r.has(/\bdouble pendulum|chaotic/);
  const lengths = r.all(METERS);
  const masses = r.all(KG);
  const n = double ? 1 : Math.max(lengths.length, masses.length, r.count('pendul', 4) ?? 1);
  const angle = r.value(r.one(ANGLE), 30, 'release angle', '°');
  if (double) r.read.push('double pendulum');
  const L0 = lengths.length ? lengths : [r.value(undefined, 2, 'length', 'm')];
  if (lengths.length) r.read.push(`length${lengths.length > 1 ? 's' : ''}: ${lengths.join(', ')} m`);
  const m0 = masses.length ? masses : [r.value(undefined, 1, 'mass', 'kg')];
  if (masses.length) r.read.push(`mass${masses.length > 1 ? 'es' : ''}: ${masses.join(', ')} kg`);
  const longest = Math.max(...L0) * (double ? 2 : 1);
  const ppm = Math.min(100, 430 / longest);
  const objects: SimObject[] = [];
  const connections: Connection[] = [];
  const th = (angle * Math.PI) / 180;
  for (let i = 0; i < n; i++) {
    const x = n === 1 ? 400 : 160 + (i * 480) / (n - 1);
    const L = (L0[i] ?? L0[L0.length - 1]) * ppm;
    const m = m0[i] ?? m0[m0.length - 1];
    const pivot = `pivot${n > 1 ? i + 1 : ''}`, bob = `bob${n > 1 ? i + 1 : ''}`;
    objects.push({ id: pivot, type: 'anchor', label: 'pivot', position: { x, y: 60 } });
    objects.push({ id: bob, type: 'circle', label: `${m} kg bob`, position: { x: x + L * Math.sin(th), y: 60 + L * Math.cos(th) }, radius: Math.max(10, Math.min(30, 12 + m * 3)), mass: m });
    connections.push({ type: 'rod', from: pivot, to: bob, length: Math.round(L) });
    if (double) {
      const b2 = objects[objects.length - 1].position;
      objects.push({ id: 'bob2', type: 'circle', label: `${m} kg bob`, position: { x: b2.x + L * Math.sin(th * 2), y: b2.y + L * Math.cos(th * 2) }, radius: 16, mass: m });
      connections.push({ type: 'rod', from: bob, to: 'bob2', length: Math.round(L) });
    }
  }
  return {
    title: double ? 'Double pendulum' : n > 1 ? `${n} pendulums` : 'Pendulum',
    simulationType: 'physics',
    description: double ? 'Two rods linked end to end: a chaotic pendulum.' : 'A mass on a rigid rod swinging under gravity.',
    objects, connections,
    parameters: { gravity: g, pixelsPerMeter: round(ppm), damping: 0, showTrails: true },
  };
}

function spring(r: Reader): Draft {
  const g = gravity(r);
  const k = r.value(stiffness(r), 20, 'spring constant k', 'N/m');
  const m = r.value(r.one(KG), 1, 'mass', 'kg');
  const damping = r.has(/\b(damped|damping|friction|air resistance)\b/) ? 0.4 : 0.05;
  const ppm = 100;
  const rest = 150;
  const sag = Math.min(250, ((m * g) / k) * ppm);
  const y = 70 + rest + sag + 60; // pulled 0.6 m below equilibrium
  return {
    title: 'Mass on a spring',
    simulationType: 'physics',
    description: 'A block hanging from a spring, released below its equilibrium point.',
    objects: [
      { id: 'hook', type: 'anchor', label: 'hook', position: { x: 400, y: 70 } },
      { id: 'block', type: 'box', label: `${m} kg block`, position: { x: 400, y: Math.min(520, y) }, width: 60, height: 60, mass: m },
    ],
    connections: [{ type: 'spring', from: 'hook', to: 'block', length: rest, stiffness: k, damping }],
    parameters: { gravity: g, pixelsPerMeter: ppm, showTrails: false },
  };
}

function incline(r: Reader): Draft {
  const g = gravity(r);
  const deg = Math.min(70, Math.max(5, r.value(r.one(ANGLE), 30, 'slope angle', '°')));
  const mu = Math.min(1, r.value(r.one(FRICTION) ?? (r.has(/\b(frictionless|no friction|smooth|ice|icy)\b/) ? 0 : undefined), 0.2, 'friction coefficient μ'));
  const m = r.value(r.one(KG), 2, 'mass', 'kg');
  const th = (deg * Math.PI) / 180;
  const x0 = 80, yb = FLOOR - 10;
  const run = Math.min(560, 380 / Math.tan(th));
  const rise = run * Math.tan(th);
  const pts = [{ x: x0, y: yb }, { x: x0 + run, y: yb }, { x: x0, y: yb - rise }];
  const c = { x: (pts[0].x + pts[1].x + pts[2].x) / 3, y: (pts[0].y + pts[1].y + pts[2].y) / 3 };
  const s = 0.18;
  const top = { x: pts[2].x + (pts[1].x - pts[2].x) * s, y: pts[2].y + (pts[1].y - pts[2].y) * s };
  const off = 16;
  return {
    title: `Block on a ${deg}° ramp`,
    simulationType: 'physics',
    description: 'A block released on an inclined plane with friction.',
    objects: [
      { id: 'floor', type: 'ground', label: 'floor', position: { x: 400, y: FLOOR }, width: 780, height: 20, isStatic: true, friction: mu },
      { id: 'ramp', type: 'polygon', label: 'ramp', position: { x: round(c.x), y: round(c.y) }, vertices: pts.map((p) => ({ x: round(p.x - c.x), y: round(p.y - c.y) })), isStatic: true, friction: mu },
      { id: 'block', type: 'box', label: `${m} kg block`, position: { x: round(top.x + Math.sin(th) * off), y: round(top.y - Math.cos(th) * off) }, width: 50, height: 30, angle: round(deg), mass: m, friction: mu },
    ],
    connections: [],
    parameters: { gravity: g, friction: mu, pixelsPerMeter: 100, showTrails: true },
  };
}

function projectile(r: Reader): Draft {
  const g = gravity(r);
  const v = r.value(r.one(SPEED), 15, 'launch speed', 'm/s');
  const deg = r.value(r.one(ANGLE) ?? (r.has(/\bhorizontal(ly)?\b/) ? 0 : undefined), 45, 'launch angle', '°');
  const fromHeight = r.has(/\b(cliff|tower|building|roof|table|height|high|tall|ledge)\b/) ? r.one(METERS) : undefined;
  const h = fromHeight ?? 0;
  if (fromHeight !== undefined) r.read.push(`launch height: ${h} m`);
  const th = (deg * Math.PI) / 180;
  const vx = v * Math.cos(th), vy = v * Math.sin(th);
  const gg = Math.max(0.5, g);
  const tFlight = (vy + Math.sqrt(vy * vy + 2 * gg * h)) / gg;
  const range = Math.max(1, vx * tFlight);
  const apex = h + (vy > 0 ? (vy * vy) / (2 * gg) : 0);
  const ppm = Math.max(5, Math.min(100, 640 / (range * 1.1 + 2), 440 / (apex * 1.1 + 0.5)));
  const r0 = 12;
  const objects: SimObject[] = [
    { id: 'ground', type: 'ground', label: 'ground', position: { x: 400, y: FLOOR + 10 }, width: 790, height: 20, isStatic: true },
  ];
  const launchY = FLOOR - h * ppm - r0;
  if (h > 0) objects.push({ id: 'cliff', type: 'box', label: `${h} m cliff`, position: { x: 50, y: round(FLOOR - (h * ppm) / 2) }, width: 80, height: round(h * ppm), isStatic: true });
  objects.push({ id: 'ball', type: 'circle', label: 'ball', position: { x: h > 0 ? 70 : 60, y: round(launchY) }, radius: r0, mass: r.value(r.one(KG), 1, 'mass', 'kg'), restitution: 0.3, velocity: { x: round(vx), y: round(-vy) } });
  return {
    title: 'Projectile motion',
    simulationType: 'physics',
    description: `A ball launched at ${v} m/s and ${deg}°${h ? ` from ${h} m up` : ''}.`,
    objects, connections: [],
    parameters: { gravity: g, pixelsPerMeter: round(ppm), showTrails: true },
  };
}

function collision(r: Reader): Draft {
  const g = gravity(r);
  const masses = r.all(KG);
  const speeds = r.all(SPEED);
  const m1 = r.value(masses[0], 1, 'mass of the first ball', 'kg');
  const m2 = r.value(masses[1], masses[0] !== undefined ? masses[0] : 2, 'mass of the second ball', 'kg');
  const v1 = r.value(speeds[0], 3, 'speed of the first ball', 'm/s');
  const v2 = speeds[1] ?? 0;
  if (speeds[1] === undefined) r.assumed.push('Second ball starts at rest.');
  const e = r.has(/\b(inelastic|sticky|stick together|clay)\b/) ? 0.05 : r.has(/\belastic\b/) ? 1 : 0.8;
  const rad = (m: number) => Math.max(14, Math.min(40, 14 + Math.cbrt(m) * 10));
  return {
    title: 'Collision',
    simulationType: 'physics',
    description: 'Two balls rolling into each other on a smooth floor; momentum is shared in the collision.',
    objects: [
      { id: 'floor', type: 'ground', label: 'floor', position: { x: 400, y: FLOOR + 10 }, width: 790, height: 20, isStatic: true, friction: 0 },
      { id: 'ball1', type: 'circle', label: `${m1} kg`, position: { x: 180, y: round(FLOOR - rad(m1)) }, radius: round(rad(m1)), mass: m1, velocity: { x: v1, y: 0 }, restitution: e, friction: 0 },
      { id: 'ball2', type: 'circle', label: `${m2} kg`, position: { x: 560, y: round(FLOOR - rad(m2)) }, radius: round(rad(m2)), mass: m2, velocity: { x: -v2, y: 0 }, restitution: e, friction: 0 },
    ],
    connections: [],
    parameters: { gravity: g, friction: 0, damping: 0, pixelsPerMeter: 100, showTrails: true },
  };
}

function falling(r: Reader): Draft {
  const g = gravity(r);
  const boxes = r.has(/\b(box|boxes|block|blocks|crate|crates)\b/) && !r.has(/\bballs?\b/);
  const n = r.count(boxes ? '(?:box|boxes|blocks?|crates?)' : 'balls?', 6) ?? (r.has(/\bballs\b/) ? 3 : 1);
  const h = r.has(/\b(drop\w*|from|height|high|tall)\b/) ? r.one(METERS) : undefined;
  const height = r.value(h, 3, 'drop height', 'm');
  const ppm = Math.max(5, Math.min(100, 440 / height));
  const g0 = r.one(BOUNCE);
  const given = g0 !== undefined && g0 <= 1 ? g0 : undefined;
  const bouncy = r.has(/\bbounc\w*/);
  const different = n > 1 && r.has(/\bdifferent\b/);
  const masses = r.all(KG);
  const objects: SimObject[] = [{ id: 'floor', type: 'ground', label: 'floor', position: { x: 400, y: FLOOR + 10 }, width: 790, height: 20, isStatic: true }];
  for (let i = 0; i < n; i++) {
    const e = given ?? (different ? [0.9, 0.6, 0.3, 0.1, 0.75, 0.45][i] : bouncy ? 0.8 : 0.5);
    const x = n === 1 ? 400 : 120 + (i * 560) / (n - 1);
    const m = masses[i] ?? masses[0] ?? 1;
    const size = 22;
    objects.push(boxes
      ? { id: `box${i + 1}`, type: 'box', label: `box ${i + 1}`, position: { x, y: round(FLOOR - height * ppm - size) }, width: 44, height: 44, mass: m, restitution: e }
      : { id: `ball${i + 1}`, type: 'circle', label: different ? `e = ${e}` : `ball ${i + 1}`, position: { x, y: round(FLOOR - height * ppm - size) }, radius: size, mass: m, restitution: e });
  }
  if (given === undefined) r.assumed.push(different ? 'Different bounciness values were chosen for comparison.' : `Bounciness (restitution) assumed ${bouncy ? 0.8 : 0.5}.`);
  if (!masses.length) r.assumed.push('Masses assumed 1 kg (they do not change the fall).');
  return {
    title: boxes ? 'Falling boxes' : n > 1 ? 'Bouncing balls' : 'Falling ball',
    simulationType: 'physics',
    description: `Dropped from ${height} m.`,
    objects, connections: [],
    parameters: { gravity: g, pixelsPerMeter: round(ppm), showTrails: true },
  };
}

/* ------------------------------------------------------------ orbital */

const PLANETS: { name: string; color: string; r: number; m: number }[] = [
  { name: 'mercury', color: '#a8a29e', r: 5, m: 2 },
  { name: 'venus', color: '#fcd34d', r: 8, m: 8 },
  { name: 'earth', color: '#60a5fa', r: 9, m: 10 },
  { name: 'mars', color: '#f87171', r: 7, m: 4 },
  { name: 'jupiter', color: '#d6a76c', r: 17, m: 40 },
  { name: 'saturn', color: '#e9d8a6', r: 14, m: 30 },
  { name: 'uranus', color: '#67e8f9', r: 11, m: 14 },
  { name: 'neptune', color: '#818cf8', r: 11, m: 15 },
];

function orbital(r: Reader): Draft {
  let named = PLANETS.filter((p) => r.has(new RegExp(`\\b${p.name}\\b`)));
  const all = r.has(/\b(solar system|all (?:the )?planets|eight planets|8 planets)\b/) && named.length < 3;
  const n = r.count('planets?', 8);
  if (all) named = PLANETS;
  else if (!named.length) named = PLANETS.slice(1, 1 + (n ?? 3)).map((p, i) => ({ ...p, name: `planet ${i + 1}` }));
  else if (n && n > named.length) named = [...named, ...PLANETS.filter((p) => !named.includes(p)).slice(0, n - named.length)];
  if (!all && !r.t.match(/\b(mercury|venus|earth|mars|jupiter|saturn|uranus|neptune)\b/) && n === undefined) r.assumed.push('Number of planets not given — assumed 3.');
  const crowded = named.length > 4;
  const wantsMoon = r.has(/\bmoons?\b/);
  const moonHost = wantsMoon ? (named.find((p) => p.name === 'earth') ?? named[0]) : undefined;
  const comet = r.has(/\bcomet\b/);
  const star = { id: 'sun', type: 'star' as const, label: r.has(/\bstar\b/) && !r.has(/\bsun\b/) ? 'star' : 'Sun', position: { x: 400, y: 300 }, radius: 34, mass: 1000, color: '#fbbf24' };
  const objects: SimObject[] = [star];
  const connections: Connection[] = [];
  const minR = 75, maxR = 270;
  named.forEach((p, i) => {
    const a = named.length === 1 ? 150 : minR + (i * (maxR - minR)) / (named.length - 1);
    const ang = (i * 137.5 * Math.PI) / 180;
    const id = p.name.replace(/\s+/g, '_');
    const isHost = p === moonHost;
    objects.push({
      id, type: 'planet', label: cap(p.name), color: p.color,
      position: { x: round(400 + a * Math.cos(ang)), y: round(300 + a * Math.sin(ang)) },
      radius: crowded ? Math.max(4, Math.round(p.r * 0.7)) : p.r,
      mass: isHost ? 100 : crowded ? round(p.m * 0.3) : p.m,
    });
    connections.push({ type: 'orbit', from: id, to: 'sun' });
    if (isHost) {
      const d = (crowded ? p.r * 0.7 : p.r) + 8;
      objects.push({ id: 'moon', type: 'moon', label: 'Moon', color: '#cbd5e1', position: { x: round(400 + (a + d) * Math.cos(ang)), y: round(300 + (a + d) * Math.sin(ang)) }, radius: 3, mass: 0.3 });
      connections.push({ type: 'orbit', from: 'moon', to: id });
    }
  });
  r.read.push(`bodies: ${named.map((p) => cap(p.name)).join(', ')}${moonHost ? ' + Moon' : ''}`);
  if (moonHost) r.assumed.push(`${cap(moonHost.name)}'s mass is raised so it can hold its moon.`);
  if (comet) {
    const a = 250;
    const vCirc = Math.sqrt((G_BASE * 1000) / a);
    objects.push({ id: 'comet', type: 'planet', label: 'Comet', color: '#e2e8f0', position: { x: 400 - a, y: 300 }, radius: 4, mass: 0.1, velocity: { x: 0, y: round(vCirc * 0.45) } });
    r.read.push('comet on an eccentric orbit');
  }
  r.assumed.push('Distances and masses are scaled to fit the screen, not real proportions.');
  return {
    title: all ? 'The Solar System (scaled)' : 'Planetary system',
    simulationType: 'orbital',
    description: 'Planets orbiting a star under Newtonian gravity.',
    objects, connections,
    parameters: { gravityStrength: 1, timeScale: 1, showTrails: true },
  };
}

/* ------------------------------------------------------------ circuit */

function circuit(r: Reader): Draft {
  const V = r.value(r.one(VOLTS), 6, 'battery voltage', 'V');
  const parallel = r.has(/\bparallel\b/);
  const ohms = r.all(OHMS);
  const nb = r.count('(?:light\\s*)?(?:bulbs?|lamps?|lights?)', 4) ?? (r.has(/\b(bulbs|lamps|lights)\b/) ? 2 : r.has(/\b(bulb|lamp|light)\b/) ? 1 : 0);
  const nr = r.count('resistors?', 3) ?? (r.has(/\bresistors\b/) ? Math.max(2, Math.min(3, ohms.length)) : r.has(/\bresistor\b/) ? 1 : 0);
  const bulbs = Math.max(nb, nr ? 0 : 1);
  if (!nb && !nr) r.assumed.push('No load named — assumed one light bulb.');
  const withSwitch = r.has(/\bswitch\b/);
  const switchOpen = r.has(/\b(open switch|switch (?:is )?open|switched off|switch off)\b/);
  const resOhms = ohms.slice(0, nr);
  const bulbOhms = nr ? ohms.slice(nr) : ohms;
  const comps: SimObject[] = [];
  for (let i = 0; i < bulbs; i++) comps.push({ id: `bulb${i + 1}`, type: 'bulb', label: `bulb ${bulbs > 1 ? i + 1 : ''}`.trim(), position: { x: 0, y: 0 }, resistance: bulbOhms[i] ?? bulbOhms[0] ?? 12 });
  for (let i = 0; i < nr; i++) comps.push({ id: `r${i + 1}`, type: 'resistor', label: `${resOhms[i] ?? resOhms[0] ?? 10} Ω`, position: { x: 0, y: 0 }, resistance: resOhms[i] ?? resOhms[0] ?? 10 });
  if (ohms.length) r.read.push(`resistance${ohms.length > 1 ? 's' : ''}: ${ohms.join(', ')} Ω`);
  if (nb) r.read.push(`${nb} bulb${nb > 1 ? 's' : ''}`);
  if (nr) r.read.push(`${nr} resistor${nr > 1 ? 's' : ''}`);
  if (parallel) r.read.push('parallel wiring');
  if (withSwitch) r.read.push(`a switch${switchOpen ? ' (open)' : ''}`);
  if (!bulbOhms.length && bulbs) r.assumed.push('Bulbs assumed 12 Ω each.');
  if (nr && !resOhms.length) r.assumed.push('Resistors assumed 10 Ω each.');
  const battery: SimObject = { id: 'battery', type: 'battery', label: `${V} V battery`, position: { x: 110, y: 300 }, angle: 90, voltage: V, resistance: 0.1 };
  const objects: SimObject[] = [battery];
  const connections: Connection[] = [];
  const wire = (from: string, ft: 'a' | 'b', to: string, tt: 'a' | 'b') => connections.push({ type: 'wire', from, fromTerminal: ft, to, toTerminal: tt });
  let top: [string, 'a' | 'b'] = ['battery', 'a'];
  if (withSwitch) {
    objects.push({ id: 'switch', type: 'switch', label: 'switch', position: { x: 220, y: 130 }, angle: 0, closed: !switchOpen });
    wire('battery', 'a', 'switch', 'a');
    top = ['switch', 'b'];
  }
  if (parallel && comps.length > 1) {
    const seriesR = r.has(/resistor[^.]*\bin series\b|\bseries resistor/) ? comps.filter((c) => c.type === 'resistor').slice(0, 1) : [];
    for (const s of seriesR) {
      Object.assign(s, { position: { x: 330, y: 130 }, angle: 0 });
      objects.push(s);
      wire(top[0], top[1], s.id, 'a');
      top = [s.id, 'b'];
    }
    const branches = comps.filter((c) => !seriesR.includes(c));
    branches.forEach((c, i) => {
      Object.assign(c, { position: { x: round(300 + (i * 380) / Math.max(1, branches.length - 1)), y: 330 }, angle: 90 });
      objects.push(c);
      wire(top[0], top[1], c.id, 'a');
      wire(c.id, 'b', 'battery', 'b');
    });
  } else {
    if (parallel) r.assumed.push('Only one component, so "parallel" makes no difference.');
    const onTop = Math.min(comps.length, withSwitch ? 2 : 3);
    const onRight = comps.length - onTop;
    comps.forEach((c, i) => {
      if (i < onTop) Object.assign(c, { position: { x: round((withSwitch ? 360 : 260) + (i * (withSwitch ? 250 : 360)) / Math.max(1, onTop - 1 || 1) * (onTop > 1 ? 1 : 0)), y: 130 }, angle: 0 });
      else Object.assign(c, { position: { x: 690, y: round(230 + ((i - onTop) * 200) / Math.max(1, onRight - 1)) }, angle: 90 });
      objects.push(c);
      wire(top[0], top[1], c.id, 'a');
      top = [c.id, 'b'];
    });
    wire(top[0], top[1], 'battery', 'b');
  }
  return {
    title: `${parallel && comps.length > 1 ? 'Parallel' : 'Series'} circuit`,
    simulationType: 'circuit',
    description: `A ${V} V battery powering ${comps.length} component${comps.length > 1 ? 's' : ''}${parallel && comps.length > 1 ? ' in parallel' : ' in series'}.`,
    objects, connections,
    parameters: { bulbRatedPower: Math.max(1, round((V * V) / 12)) },
  };
}

/* ------------------------------------------------------------ mechanical */

function mechanical(r: Reader): Draft {
  const teeth = r.all(TEETH).map((t) => Math.max(6, Math.min(60, Math.round(t))));
  const n = Math.max(teeth.length, r.count('gears?', 6) ?? (teeth.length ? 0 : 3));
  if (teeth.length) r.read.push(`teeth: ${teeth.join(', ')}`);
  else if (r.count('gears?', 6) !== undefined) r.read.push(`${n} gears`);
  if (!teeth.length && r.count('gears?', 6) === undefined) r.assumed.push('Number of gears not given — assumed 3.');
  const rpm = r.value(r.one(RPM), 30, 'motor speed', 'rpm');
  const pattern = [70, 40, 55, 32, 48, 36];
  let radii = Array.from({ length: n }, (_, i) => (teeth[i] ? teeth[i] * 3.3 : pattern[i % pattern.length]));
  const total = radii.reduce((s, x) => s + 2 * x, 0);
  if (total > 720) radii = radii.map((x) => (x * 720) / total);
  const belt = r.has(/\b(belt|pulley)\b/);
  const y = belt ? 240 : 300;
  let x = 400 - radii.reduce((s, q) => s + 2 * q, 0) / 2;
  const objects: SimObject[] = [];
  const connections: Connection[] = [];
  radii.forEach((rad, i) => {
    x += rad;
    objects.push({ id: `gear${i + 1}`, type: 'gear', label: i === 0 ? 'motor gear' : `gear ${i + 1}`, position: { x: round(x), y }, radius: round(rad), teeth: Math.max(6, Math.round(rad / 3.3)), ...(i === 0 ? { rpm } : {}) });
    if (i) connections.push({ type: 'mesh', from: `gear${i}`, to: `gear${i + 1}` });
    x += rad;
  });
  if (belt) {
    const last = objects[objects.length - 1];
    objects.push({ id: 'pulley', type: 'pulley', label: 'pulley', position: { x: last.position.x, y: Math.min(540, y + (last.radius ?? 40) + 150) }, radius: 40 });
    connections.push({ type: 'belt', from: last.id, to: 'pulley' });
  }
  return {
    title: 'Gear train',
    simulationType: 'mechanical',
    description: `${n} meshed gears driven at ${rpm} rpm${belt ? ', with a belt to a pulley' : ''}.`,
    objects, connections,
    parameters: { motorRpm: rpm, timeScale: 1 },
  };
}

/* ------------------------------------------------------------ ecosystem */

const IRREGULAR: Record<string, string> = { mice: 'mouse', wolves: 'wolf', leaves: 'leaf', geese: 'goose', sheep: 'sheep', deer: 'deer', fish: 'fish', grass: 'grass', moose: 'moose' };
function singular(w: string): string {
  if (IRREGULAR[w]) return IRREGULAR[w];
  if (/ss$|us$/.test(w)) return w;
  if (/ies$/.test(w)) return w.slice(0, -3) + 'y';
  if (/(ch|sh|x)es$/.test(w)) return w.slice(0, -2);
  if (/s$/.test(w)) return w.slice(0, -1);
  return w;
}

function ecosystem(r: Reader): Draft {
  const species = new Map<string, 'producer' | 'herbivore' | 'carnivore'>();
  const order: string[] = [];
  const add = (w: string, role: 'producer' | 'herbivore' | 'carnivore') => {
    const s = singular(w);
    if (!species.has(s)) { species.set(s, role); order.push(s); }
  };
  for (const m of r.t.matchAll(/[a-z]+/g)) {
    const w = m[0];
    if (PRODUCERS.test(` ${w} `)) add(w, 'producer');
    else if (HERBIVORES.test(` ${w} `) && w !== 'herbivore') add(w, 'herbivore');
    else if (CARNIVORES.test(` ${w} `) && !['carnivore', 'predator'].includes(w)) add(w, 'carnivore');
  }
  const links: [string, string][] = [];
  for (const m of r.t.matchAll(/\b([a-z]+)\s+(?:eat|eats|hunt|hunts|prey on|preys on|feed on|feeds on|consume|consumes)\s+([a-z]+)/g)) {
    const a = singular(m[1]), b = singular(m[2]);
    if (!species.has(a)) add(a, 'herbivore');
    if (!species.has(b)) add(b, 'producer');
    links.push([a, b]);
  }
  if (![...species.values()].includes('producer')) { add('grass', 'producer'); r.assumed.push('No plants named — added grass as the producer.'); }
  if (species.size < 2) { add('rabbit', 'herbivore'); r.assumed.push('Added rabbits so something eats the plants.'); }
  // a species that eats a herbivore is a carnivore
  // anything that eats an animal is a carnivore (repeat so chains like hawk → snake → mouse settle)
  for (let pass = 0; pass < 3; pass++) for (const [a, b] of links) if (species.get(b) !== 'producer' && species.get(a) !== 'carnivore') species.set(a, 'carnivore');
  if (!links.length) {
    const by = (role: string) => order.filter((s) => species.get(s) === role);
    const P = by('producer'), Hb = by('herbivore'), C = by('carnivore');
    for (const h of Hb) for (const p of P) links.push([h, p]);
    for (const c of C) for (const h of Hb.length ? Hb : P) links.push([c, h]);
    r.assumed.push('Feeding links inferred from each species\' place in the food chain.');
  }
  const levels = { producer: 480, herbivore: 320, carnivore: 160 } as const;
  const counts = new Map<string, number>();
  for (const m of r.t.matchAll(/\b(\d+)\s+([a-z]+)/g)) counts.set(singular(m[2]), parseInt(m[1], 10));
  const objects: SimObject[] = [];
  for (const role of ['producer', 'herbivore', 'carnivore'] as const) {
    const group = order.filter((s) => species.get(s) === role);
    group.forEach((s, i) => {
      const pop = counts.get(s) ?? { producer: 600, herbivore: 40, carnivore: 8 }[role];
      objects.push({
        id: s.replace(/[^a-z0-9]/g, '_'), type: 'species', label: cap(s), role, population: Math.min(1e6, pop),
        position: { x: round(group.length === 1 ? 400 : 160 + (i * 480) / (group.length - 1)), y: levels[role] },
        ...(role === 'producer' ? { growthRate: 0.8 } : { deathRate: role === 'carnivore' ? 0.4 : 0.3 }),
      });
    });
  }
  const ids = new Set(objects.map((o) => o.id));
  const connections: Connection[] = links
    .map(([a, b]) => ({ type: 'eats' as const, from: a.replace(/[^a-z0-9]/g, '_'), to: b.replace(/[^a-z0-9]/g, '_'), rate: species.get(a) === 'carnivore' ? 0.02 : 0.01 }))
    .filter((c) => ids.has(c.from) && ids.has(c.to) && c.from !== c.to);
  r.read.push(`species: ${order.map((s) => `${s} (${species.get(s)})`).join(', ')}`);
  if (links.length) r.read.push(`feeding links: ${links.map(([a, b]) => `${a} → ${b}`).join(', ')}`);
  const drought = r.has(/\bdrought\b/);
  return {
    title: 'Food chain',
    simulationType: 'ecosystem',
    description: `${order.map(cap).join(', ')} interacting through a food web.`,
    objects, connections,
    parameters: { carryingCapacity: drought ? 300 : 1000, efficiency: 0.3, timeScale: 1 },
  };
}

/* ------------------------------------------------------------ entry point */

export const TEXT_EXAMPLES: { label: string; text: string }[] = [
  { label: 'Pendulum on the Moon', text: 'A 2 kg pendulum 1.5 m long released from 40 degrees on the Moon' },
  { label: 'Cannonball off a cliff', text: 'Fire a cannonball at 20 m/s and 30 degrees from a 15 m cliff' },
  { label: 'Spring oscillator', text: 'A 0.5 kg block hanging from a spring with k = 10 N/m' },
  { label: 'Block on a ramp', text: 'A 3 kg block sliding down a 35 degree ramp with friction 0.1' },
  { label: 'Collision', text: 'A 1 kg ball at 4 m/s collides elastically with a 3 kg ball at rest' },
  { label: 'Bouncing balls', text: 'Drop three balls with different bounciness from 4 m' },
  { label: 'Solar system', text: 'Mercury, Venus, Earth with its Moon, and Mars orbiting the Sun' },
  { label: 'Parallel bulbs', text: 'Three light bulbs in parallel with a 9 V battery and a switch' },
  { label: 'Series resistors', text: 'A 12 V battery with two resistors of 4 ohms and 8 ohms in series and a bulb' },
  { label: 'Gear train', text: 'Three gears with 24 teeth, 12 teeth and 18 teeth driven at 20 rpm' },
  { label: 'Food chain', text: 'Grass, rabbits and foxes: foxes eat rabbits and rabbits eat grass' },
  { label: 'Double pendulum', text: 'A chaotic double pendulum' },
];

export function textToSimulation(text: string): TextResult {
  const r = new Reader(text.slice(0, 600));
  const fail = (reason: string, type: SimType = 'unsupported'): TextResult => ({
    config: null,
    errors: [reason],
    analysis: { summary: text.slice(0, 200), intendedSimulation: type, confidence: 0.2, supported: false, unsupportedReason: reason, objects: [], relationships: [], annotations: [], ambiguities: [] },
  });
  if (r.t.trim().length < 3) return fail('Describe what you want to simulate, e.g. "a 2 kg pendulum on the Moon".');

  const off = UNSUPPORTED.find((u) => (r.t.match(new RegExp(u.re.source, 'g')) ?? []).length >= 1);
  const { type, scores } = classify(r);
  if (off && (!type || (scores[type] ?? 0) < 2)) {
    return fail(`Sketch2Life can't simulate the ${off.name} yet. Try physics (pendulums, projectiles, springs, ramps, collisions), planets and moons, circuits, gears, or food chains.`);
  }
  if (!type) {
    return fail('I couldn\'t tell what to simulate from that description. Mention the objects and what they do — for example "a ball thrown at 15 m/s", "Earth orbiting the Sun", "two bulbs in parallel with a 6 V battery", "three meshed gears" or "foxes eat rabbits".');
  }

  let draft: Draft;
  if (type === 'physics') {
    const scene = SCENES.find((s) => r.has(s.re))?.kind ?? 'falling';
    draft = { pendulum, spring, incline, projectile, collision, falling }[scene as 'falling'](r);
  } else if (type === 'orbital') draft = orbital(r);
  else if (type === 'circuit') draft = circuit(r);
  else if (type === 'mechanical') draft = mechanical(r);
  else draft = ecosystem(r);

  const confidence = Math.max(0.35, Math.min(0.92, 0.62 + 0.07 * r.read.length - 0.04 * r.assumed.length));
  const config0: SimulationConfig = {
    version: 1,
    ...draft,
    description: draft.description,
    world: { width: W, height: H },
    assumptions: [...r.assumed, 'Built from your text description by the offline parser (demo mode).'].slice(0, 20),
    ambiguities: [],
    explanation: '',
    principles: [],
    suggestedExperiments: [],
    whatIf: [],
    recognized: draft.objects.filter((o) => o.type !== 'anchor').map((o) => ({ label: o.label || o.id, kind: o.type, confidence: round(confidence), objectId: o.id })).slice(0, 80),
    confidence: round(confidence),
    fidelity: 'educational',
    source: 'offline',
  };
  const edu = educate(config0);
  const { config, errors } = validateConfig({ ...config0, ...edu, explanation: `${draft.description} ${edu.explanation}`.trim().slice(0, 3000) });
  const analysis: SketchAnalysis = {
    summary: `${draft.title}: ${draft.description}`.slice(0, 600),
    intendedSimulation: type,
    confidence: round(confidence),
    supported: !!config,
    unsupportedReason: config ? undefined : errors.join('; ').slice(0, 500),
    objects: draft.objects.slice(0, 80).map((o) => ({ id: o.id, label: (o.label || o.id).slice(0, 80), kind: o.type, position: o.position, confidence: round(confidence) })),
    relationships: draft.connections.slice(0, 150).map((c) => ({ from: c.from, to: c.to, kind: c.type })),
    annotations: r.read.slice(0, 40).map((s) => `Read ${s}`),
    ambiguities: [],
  };
  return { config, analysis, errors };
}

function round(v: number) {
  return Math.round(v * 100) / 100;
}

function cap(s: string) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
