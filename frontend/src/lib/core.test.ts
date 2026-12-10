import { describe, expect, it } from 'vitest';
import { EXAMPLES, exampleById } from './examples';
import { analyzeOffline } from './sketch/analyzer';
import { recognizeStroke } from './sketch/primitives';
import { applyOperations, validateConfig, type SimulationConfig } from './schema';
import { solveCircuit } from './sim/circuit';
import { solveGears } from './sim/mechanical';
import { PhysicsEngine } from './sim/physics';
import { OrbitalEngine } from './sim/orbital';
import { EcosystemEngine } from './sim/ecosystem';
import { createEngine } from './sim';
import { modifyOffline } from './modify';
import { predictions } from './knowledge';

const cfg = (id: string) => structuredClone(exampleById(id)!.config);

function run(engine: { step(dt: number): void }, seconds: number) {
  for (let t = 0; t < seconds; t += 1 / 60) engine.step(1 / 60);
}

/* ------------------------------------------------------------ examples */

describe('examples', () => {
  it('all example configs validate and build an engine', () => {
    expect(EXAMPLES.length).toBeGreaterThanOrEqual(10);
    for (const ex of EXAMPLES) {
      const engine = createEngine(ex.config);
      expect(engine, ex.id).not.toBeNull();
      run(engine!, 2);
      for (const [k, v] of Object.entries(engine!.sample())) expect(Number.isFinite(v), `${ex.id}.${k}`).toBe(true);
    }
  });

  it('the offline analyzer reads every example sketch as the right kind of simulation', () => {
    for (const ex of EXAMPLES.filter((e) => e.category !== 'custom')) { // custom models need the AI
      const res = analyzeOffline(ex.sketch, ex.prompt);
      expect(res.config, `${ex.id}: ${res.errors.join(';')}`).not.toBeNull();
      expect(res.config!.simulationType, ex.id).toBe(ex.config.simulationType);
    }
  });

  it('offline analysis of the pendulum sketch produces a pendulum with the drawn geometry', () => {
    const res = analyzeOffline(exampleById('pendulum')!.sketch);
    const c = res.config!;
    expect(c.connections.some((x) => x.type === 'rod')).toBe(true);
    const bob = c.objects.find((o) => o.type === 'circle')!;
    expect(bob.mass).toBe(2); // read from the "2 kg" label
    expect(bob.position.x).toBeCloseTo(530, 0);
  });

  it('offline analysis of the circuit sketches gives correct currents', () => {
    const series = analyzeOffline(exampleById('series-circuit')!.sketch).config!;
    expect(solveCircuit(series).batteryCurrent).toBeCloseTo(6 / 12.1, 2);
    const parallel = analyzeOffline(exampleById('parallel-circuit')!.sketch).config!;
    expect(solveCircuit(parallel).batteryCurrent).toBeCloseTo(6 / (6 + 0.1), 2);
  });

  it('offline analysis of the spring sketch reads k from the label', () => {
    const c = analyzeOffline(exampleById('spring')!.sketch).config!;
    const s = c.connections.find((x) => x.type === 'spring')!;
    expect(s.stiffness).toBe(20);
  });

  it('offline analysis of the projectile reads the arrow as a launch velocity', () => {
    const c = analyzeOffline(exampleById('projectile')!.sketch).config!;
    const ball = c.objects.find((o) => o.velocity)!;
    expect(Math.hypot(ball.velocity!.x, ball.velocity!.y)).toBeCloseTo(15, 1);
    expect(ball.velocity!.y).toBeLessThan(0); // upward
  });

  it('offline analysis of the food chain follows arrow direction', () => {
    const c = analyzeOffline(exampleById('food-chain')!.sketch).config!;
    const eats = c.connections.filter((x) => x.type === 'eats').map((x) => `${x.from}>${x.to}`);
    expect(eats).toContain('rabbit>grass');
    expect(eats).toContain('fox>rabbit');
  });
});

/* ------------------------------------------------------------ physics accuracy */

describe('physics engine accuracy', () => {
  it('pendulum period matches 2π√(L/g) within 5%', () => {
    const c = cfg('pendulum');
    // small swing for the small-angle formula
    c.objects.find((o) => o.id === 'bob')!.position = { x: 400 + 250 * Math.sin(0.15), y: 86 + 250 * Math.cos(0.15) };
    c.parameters.damping = 0;
    const e = new PhysicsEngine(c);
    e.selected = 'bob';
    run(e, 12);
    const expected = 2 * Math.PI * Math.sqrt(2.5 / 9.81);
    expect(e.measuredPeriod()!).toBeGreaterThan(expected * 0.95);
    expect(e.measuredPeriod()!).toBeLessThan(expected * 1.05);
  });

  it('spring period matches 2π√(m/k) within 5%', () => {
    const c = cfg('spring');
    c.connections[0].damping = 0;
    const e = new PhysicsEngine(c);
    e.selected = 'block';
    run(e, 8);
    const expected = 2 * Math.PI * Math.sqrt(1 / 20);
    expect(e.measuredPeriod()!).toBeGreaterThan(expected * 0.95);
    expect(e.measuredPeriod()!).toBeLessThan(expected * 1.05);
  });

  it('free fall matches h = ½gt²', () => {
    const c: SimulationConfig = validateConfig({ title: 't', simulationType: 'physics', objects: [{ id: 'b', type: 'circle', position: { x: 400, y: 50 }, radius: 5, mass: 1 }], parameters: { gravity: 9.81, pixelsPerMeter: 100 } }).config!;
    const e = new PhysicsEngine(c);
    run(e, 0.5);
    const fallen = (e.bodies.get('b')!.position.y - 50) / 100;
    const expected = 0.5 * 9.81 * e.time * e.time;
    expect(fallen).toBeGreaterThan(expected * 0.97);
    expect(fallen).toBeLessThan(expected * 1.03);
  });

  it('projectile lands near R = v² sin2θ / g', () => {
    const c = cfg('projectile');
    c.objects = c.objects.filter((o) => o.id !== 'target');
    const e = new PhysicsEngine(c);
    const x0 = e.bodies.get('ball')!.position.x;
    let landed = 0;
    for (let i = 0; i < 400 && !landed; i++) {
      e.step(1 / 60);
      const b = e.bodies.get('ball')!;
      if (e.time > 0.5 && b.position.y >= 526) landed = (b.position.x - x0) / 20;
    }
    expect(landed).toBeGreaterThan(22.9 * 0.93);
    expect(landed).toBeLessThan(22.9 * 1.07);
  });

  it('extreme parameters do not produce NaN', () => {
    const c = cfg('bouncing-balls');
    c.parameters.gravity = 100;
    const e = new PhysicsEngine(c);
    run(e, 3);
    for (const b of e.bodies.values()) expect(Number.isFinite(b.position.y)).toBe(true);
  });
});

/* ------------------------------------------------------------ other engines */

describe('orbits, circuits, gears, ecosystems', () => {
  it('Earth completes an orbit in about the Kepler period', () => {
    const c = cfg('solar-system');
    c.objects = c.objects.filter((o) => o.id === 'sun' || o.id === 'earth');
    c.connections = [];
    const e = new OrbitalEngine(c);
    run(e, 12);
    const earth = e.bodies.find((b) => b.id === 'earth')!;
    const expected = 2 * Math.PI * Math.sqrt(120 ** 3 / (3000 * 1100));
    expect(earth.periods[0]).toBeGreaterThan(expected * 0.97);
    expect(earth.periods[0]).toBeLessThan(expected * 1.03);
  });

  it('the Moon stays bound to Earth for several orbits', () => {
    const e = new OrbitalEngine(cfg('solar-system'));
    run(e, 15);
    const earth = e.bodies.find((b) => b.id === 'earth')!, moon = e.bodies.find((b) => b.id === 'moon')!;
    expect(moon.alive).toBe(true);
    expect(Math.hypot(moon.x - earth.x, moon.y - earth.y)).toBeLessThan(40);
  });

  it('series circuit: Ohm law, and opening the switch stops the current', () => {
    const c = cfg('series-circuit');
    expect(Math.abs(solveCircuit(c).current.bulb)).toBeCloseTo(6 / 12.1, 4);
    c.objects.find((o) => o.id === 'switch')!.closed = false;
    expect(solveCircuit(c).batteryCurrent).toBeCloseTo(0, 6);
  });

  it('parallel circuit: each bulb gets ~6 V and currents add', () => {
    const s = solveCircuit(cfg('parallel-circuit'));
    expect(Math.abs(s.voltage.bulb1)).toBeCloseTo(Math.abs(s.voltage.bulb2), 6);
    expect(s.batteryCurrent).toBeCloseTo(Math.abs(s.current.bulb1) + Math.abs(s.current.bulb2), 6);
  });

  it('short circuit is detected', () => {
    const c = cfg('series-circuit');
    c.objects.find((o) => o.id === 'bulb')!.resistance = 0.001;
    expect(solveCircuit(c).shortCircuit).toBe(true);
  });

  it('gear ratios and directions; odd loops jam', () => {
    const s = solveGears(cfg('gear-train'));
    const rpm = (id: string) => (s.omega[id] * 60) / (2 * Math.PI);
    expect(rpm('motor')).toBeCloseTo(30, 6);
    expect(rpm('g2')).toBeCloseTo(-48, 6);
    expect(rpm('g3')).toBeCloseTo(60, 6);
    expect(rpm('pulley')).toBeCloseTo(-60, 6);
    const jam = cfg('gear-train');
    jam.connections.push({ type: 'mesh', from: 'motor', to: 'g3' });
    expect(solveGears(jam).jammed).toBe(true);
  });

  it('food chain populations stay positive and oscillate', () => {
    const e = new EcosystemEngine(cfg('food-chain'));
    const rabbits: number[] = [];
    for (let i = 0; i < 60 * 60; i++) { e.step(1 / 60); if (i % 30 === 0) rabbits.push(e.N[1]); }
    expect(Math.min(...e.N)).toBeGreaterThan(0);
    expect(Math.max(...rabbits)).toBeGreaterThan(Math.min(...rabbits) * 1.5);
  });
});

/* ------------------------------------------------------------ schema & edits */

describe('schema validation', () => {
  it('rejects garbage and missing fields with readable errors', () => {
    expect(validateConfig(null).config).toBeNull();
    expect(validateConfig({ title: 'x' }).errors[0]).toMatch(/simulationType/);
    const r = validateConfig({ title: 'x', simulationType: 'physics', objects: [{ id: 'a', type: 'laser', position: { x: 0, y: 0 } }] });
    expect(r.config).toBeNull();
  });

  it('rejects non-finite and out-of-range numbers', () => {
    const r = validateConfig({ title: 'x', simulationType: 'physics', objects: [{ id: 'a', type: 'circle', position: { x: 0, y: 0 }, mass: -1 }] });
    expect(r.config).toBeNull();
    const big = validateConfig({ title: 'x', simulationType: 'physics', objects: [{ id: 'a', type: 'circle', position: { x: 1e9, y: 0 } }] });
    expect(big.config).toBeNull();
  });

  it('drops connections to unknown objects and reports it', () => {
    const r = validateConfig({ title: 'x', simulationType: 'physics', objects: [{ id: 'a', type: 'circle', position: { x: 0, y: 0 } }], connections: [{ type: 'rod', from: 'a', to: 'ghost' }] });
    expect(r.config!.connections).toHaveLength(0);
    expect(r.fixes[0]).toMatch(/ghost/);
  });

  it('applies operations immutably', () => {
    const c = cfg('pendulum');
    const { config } = applyOperations(c, [{ op: 'set_parameter', key: 'gravity', value: 19.62 }, { op: 'update_object', id: 'bob', changes: { mass: 5 } }]);
    expect(config.parameters.gravity).toBe(19.62);
    expect(c.parameters.gravity).toBe(9.81);
    expect(config.objects.find((o) => o.id === 'bob')!.mass).toBe(5);
  });

  it('example What-If operations all apply and validate', () => {
    for (const ex of EXAMPLES) for (const w of ex.config.whatIf) {
      const { config } = applyOperations(ex.config, w.operations);
      expect(validateConfig(config).config, `${ex.id}: ${w.question}`).not.toBeNull();
    }
  });
});

describe('offline modifier', () => {
  it('handles the instructions from the brief', () => {
    const p = cfg('pendulum');
    expect(modifyOffline(p, 'Make gravity twice as strong')!.operations).toEqual([{ op: 'set_parameter', key: 'gravity', value: 19.62 }]);
    expect(modifyOffline(p, 'Increase the pendulum length')!.operations[0].op).toBe('update_connection');
    expect(modifyOffline(p, 'Make the ball heavier')!.operations[0]).toMatchObject({ op: 'update_object', id: 'bob' });
    expect(modifyOffline(cfg('inclined-plane'), 'Reduce friction')!.operations[0]).toMatchObject({ op: 'set_parameter', key: 'friction' });

    const solar = cfg('solar-system');
    const added = applyOperations(solar, modifyOffline(solar, 'Add another planet')!.operations).config;
    expect(added.objects.filter((o) => o.type === 'planet')).toHaveLength(3);

    const circ = cfg('series-circuit');
    const more = applyOperations(circ, modifyOffline(circ, 'Connect another light bulb')!.operations).config;
    expect(more.objects.filter((o) => o.type === 'bulb')).toHaveLength(2);
    expect(solveCircuit(more).batteryCurrent).toBeGreaterThan(solveCircuit(circ).batteryCurrent * 1.8);

    const res = applyOperations(circ, modifyOffline(circ, 'add a resistor')!.operations).config;
    expect(solveCircuit(res).batteryCurrent).toBeLessThan(solveCircuit(circ).batteryCurrent * 0.6);
  });

  it('returns null for instructions it does not understand', () => {
    expect(modifyOffline(cfg('pendulum'), 'paint it like van gogh')).toBeNull();
  });
});

/* ------------------------------------------------------------ edge cases */

describe('edge cases', () => {
  it('empty canvas', () => {
    const r = analyzeOffline([]);
    expect(r.config).toBeNull();
    expect(r.analysis.unsupportedReason).toMatch(/Draw something/);
  });

  it('photo only (offline) asks for the AI analyzer', () => {
    const r = analyzeOffline([{ kind: 'image', x: 0, y: 0, w: 800, h: 600 }]);
    expect(r.config).toBeNull();
    expect(r.analysis.unsupportedReason).toMatch(/Gemini/);
  });

  it('unsupported topic (water cycle) is explained, not faked', () => {
    const r = analyzeOffline([
      { kind: 'text', x: 100, y: 100, text: 'cloud' }, { kind: 'text', x: 300, y: 300, text: 'rain' },
      { kind: 'text', x: 500, y: 500, text: 'evaporation' }, { kind: 'arrow', points: [{ x: 120, y: 120 }, { x: 280, y: 280 }] },
    ]);
    expect(r.config).toBeNull();
    expect(r.analysis.unsupportedReason).toMatch(/water cycle/i);
  });

  it('only ground lines → nothing can move', () => {
    const r = analyzeOffline([{ kind: 'line', points: [{ x: 50, y: 500 }, { x: 750, y: 500 }] }]);
    expect(r.config).toBeNull();
    expect(r.analysis.unsupportedReason).toMatch(/Nothing in the drawing can move/);
  });

  it('messy unlabeled circle still becomes a falling ball with an honest confidence', () => {
    const pts = Array.from({ length: 70 }, (_, i) => ({ x: 300 + Math.cos((i / 64) * Math.PI * 2) * (40 + Math.sin(i) * 3), y: 200 + Math.sin((i / 64) * Math.PI * 2) * (40 + Math.cos(i * 1.3) * 3) }));
    const prim = recognizeStroke(pts)!;
    expect(prim.kind).toBe('circle');
    const r = analyzeOffline([prim]);
    expect(r.config!.objects[0].type).toBe('circle');
    expect(r.analysis.confidence).toBeLessThan(0.8);
  });

  it('dangling arrow and stray label are reported as ambiguities', () => {
    const r = analyzeOffline([
      { kind: 'circle', cx: 400, cy: 200, r: 30 },
      { kind: 'arrow', points: [{ x: 100, y: 500 }, { x: 200, y: 450 }] },
      { kind: 'text', x: 700, y: 50, text: 'hello' },
    ]);
    expect(r.config!.ambiguities.join(' ')).toMatch(/arrow/);
    expect(r.config!.ambiguities.join(' ')).toMatch(/hello/);
  });

  it('predictions update with parameters', () => {
    const c = cfg('pendulum');
    const T1 = parseFloat(predictions(c)[0].value);
    c.parameters.gravity = 9.81 * 4;
    const T2 = parseFloat(predictions(c)[0].value);
    expect(T2).toBeCloseTo(T1 / 2, 1);
  });
});

describe('sharing and edits', () => {
  it('share links round-trip and reject tampering', async () => {
    const { encodeShare, decodeShare } = await import('./storage');
    const ex = exampleById('spring')!;
    const token = await encodeShare({ config: ex.config, sketch: ex.sketch });
    const back = await decodeShare(token);
    expect(back!.config.title).toBe(ex.config.title);
    expect(back!.config.source).toBe('shared');
    expect(back!.sketch).toHaveLength(ex.sketch.length);
    expect(await decodeShare(token.slice(0, -6) + 'AAAAAA')).toBeNull();
    expect(await decodeShare('not-a-token')).toBeNull();
  });

  it('added parallel bulbs stay inside the world', () => {
    for (const id of ['series-circuit', 'parallel-circuit']) {
      let c = cfg(id);
      for (let i = 0; i < 3; i++) c = applyOperations(c, modifyOffline(c, 'connect another bulb')!.operations).config;
      for (const o of c.objects) {
        expect(o.position.x, `${id}:${o.id}`).toBeGreaterThan(0);
        expect(o.position.x).toBeLessThan(c.world.width);
        expect(o.position.y).toBeLessThan(c.world.height);
      }
    }
  });
});
