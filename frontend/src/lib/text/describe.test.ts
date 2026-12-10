import { describe, expect, it } from 'vitest';
import { createEngine } from '../sim';
import { solveCircuit } from '../sim/circuit';
import { validateConfig } from '../schema';
import { configToSketch } from './toSketch';
import { TEXT_EXAMPLES, textToSimulation } from './describe';

const build = (t: string) => {
  const r = textToSimulation(t);
  expect(r.config, `${t}: ${r.errors.join('; ')}`).not.toBeNull();
  return r.config!;
};
const obj = (cfg: ReturnType<typeof build>, id: string) => cfg.objects.find((o) => o.id === id)!;

describe('text → simulation (offline parser)', () => {
  it('builds, validates and runs every starter description', () => {
    for (const ex of TEXT_EXAMPLES) {
      const cfg = build(ex.text);
      expect(validateConfig(cfg).config).not.toBeNull();
      const e = createEngine(cfg)!;
      for (let i = 0; i < 120; i++) e.step(1 / 60);
      for (const [k, v] of Object.entries(e.sample())) expect(Number.isFinite(v), `${ex.label}: ${k}`).toBe(true);
      e.dispose();
    }
  });

  it('reads numbers and units into a pendulum', () => {
    const cfg = build('A 2 kg pendulum 1.5 m long released from 40 degrees on the Moon');
    expect(cfg.simulationType).toBe('physics');
    expect(cfg.parameters.gravity).toBe(1.62);
    const bobs = cfg.objects.filter((o) => o.type === 'circle');
    expect(bobs).toHaveLength(1); // "2 kg" is a mass, not a count
    expect(bobs[0].mass).toBe(2);
    const rod = cfg.connections.find((c) => c.type === 'rod')!;
    expect(rod.length! / (cfg.parameters.pixelsPerMeter as number)).toBeCloseTo(1.5, 1);
  });

  it('turns speed and angle into a launch velocity', () => {
    const cfg = build('a ball thrown at 20 m/s at 30 degrees on Mars');
    const v = obj(cfg, 'ball').velocity!;
    expect(Math.hypot(v.x, v.y)).toBeCloseTo(20, 1);
    expect((Math.atan2(-v.y, v.x) * 180) / Math.PI).toBeCloseTo(30, 0);
    expect(cfg.parameters.gravity).toBe(3.71);
  });

  it('wires bulbs in parallel so each gets the full battery voltage', () => {
    const cfg = build('Three light bulbs in parallel with a 9 V battery');
    const bulbs = cfg.objects.filter((o) => o.type === 'bulb');
    expect(bulbs).toHaveLength(3);
    const sol = solveCircuit(cfg);
    for (const b of bulbs) expect(Math.abs(sol.voltage[b.id])).toBeCloseTo(9, 0);
  });

  it('puts resistors in series with the values given', () => {
    const cfg = build('A 12 V battery with resistors of 4 ohms and 8 ohms in series');
    expect(cfg.objects.filter((o) => o.type === 'resistor').map((o) => o.resistance)).toEqual([4, 8]);
    const sol = solveCircuit(cfg);
    expect(Math.abs(sol.current.r1)).toBeCloseTo(12 / (4 + 8 + 0.1), 2);
  });

  it('uses tooth counts for gear sizes and the motor speed', () => {
    const cfg = build('Three gears with 24 teeth, 12 teeth and 18 teeth driven at 20 rpm');
    expect(cfg.objects.map((o) => o.teeth)).toEqual([24, 12, 18]);
    expect(obj(cfg, 'gear1').rpm).toBe(20);
  });

  it('builds food webs from "eats" sentences with proper names', () => {
    const cfg = build('wolves eat deer and deer eat grass');
    expect(cfg.objects.map((o) => o.id).sort()).toEqual(['deer', 'grass', 'wolf']);
    expect(obj(cfg, 'wolf').role).toBe('carnivore');
    expect(cfg.connections.map((c) => `${c.from}>${c.to}`).sort()).toEqual(['deer>grass', 'wolf>deer']);
  });

  it('adds a moon around the right planet and keeps the solar system on screen', () => {
    const cfg = build('Mercury, Venus, Earth with its Moon, and Mars orbiting the Sun');
    expect(cfg.connections).toContainEqual(expect.objectContaining({ from: 'moon', to: 'earth' }));
    for (const o of cfg.objects) {
      expect(o.position.x).toBeGreaterThan(0);
      expect(o.position.x).toBeLessThan(800);
      expect(o.position.y).toBeGreaterThan(0);
      expect(o.position.y).toBeLessThan(600);
    }
  });

  it('does not mistake a drop height for bounciness', () => {
    const cfg = build('Drop three balls with different bounciness from 4 m');
    const balls = cfg.objects.filter((o) => o.type === 'circle');
    expect(balls).toHaveLength(3);
    for (const b of balls) expect(b.restitution).toBeLessThanOrEqual(1);
  });

  it('lists the defaults it assumed', () => {
    const cfg = build('a pendulum');
    expect(cfg.assumptions.join(' ')).toMatch(/length/);
    expect(cfg.assumptions.join(' ')).toMatch(/mass/);
  });

  it('refuses unsupported or meaningless descriptions honestly', () => {
    const water = textToSimulation('the water cycle with clouds and rain');
    expect(water.config).toBeNull();
    expect(water.analysis.unsupportedReason).toMatch(/water cycle/);
    expect(textToSimulation('hello there').config).toBeNull();
    expect(textToSimulation('').config).toBeNull();
  });

  it('draws every generated scene as sketch primitives inside the page', () => {
    for (const ex of TEXT_EXAMPLES) {
      const prims = configToSketch(build(ex.text));
      expect(prims.length, ex.label).toBeGreaterThan(1);
      for (const p of prims) {
        const pts = 'points' in p ? p.points : 'cx' in p ? [{ x: p.cx, y: p.cy }] : [{ x: p.x, y: p.y }];
        for (const q of pts) {
          expect(Number.isFinite(q.x) && Number.isFinite(q.y), ex.label).toBe(true);
          expect(q.x).toBeGreaterThan(-20);
          expect(q.x).toBeLessThan(820);
        }
      }
    }
  });
});

describe('text → simulation plurals without counts', () => {
  it('"bulbs in parallel" means at least two bulbs', () => {
    const cfg = textToSimulation('bulbs in parallel with a 6 V battery').config!;
    expect(cfg.objects.filter((o) => o.type === 'bulb')).toHaveLength(2);
  });
});

describe('text → simulation planet words and food chains', () => {
  it('"on Mars" with falling balls is physics with Mars gravity, not an orbit', () => {
    const cfg = textToSimulation('Drop four balls with different bounciness from 8 m on Mars').config!;
    expect(cfg.simulationType).toBe('physics');
    expect(cfg.parameters.gravity).toBe(3.71);
    expect(cfg.objects.filter((o) => o.type === 'circle')).toHaveLength(4);
  });
  it('a predator of a predator is a carnivore', () => {
    const cfg = textToSimulation('Hawks eat snakes, snakes eat mice, mice eat grass').config!;
    expect(cfg.objects.find((o) => o.id === 'hawk')!.role).toBe('carnivore');
    expect(cfg.objects.find((o) => o.id === 'mouse')!.role).toBe('herbivore');
  });
});
