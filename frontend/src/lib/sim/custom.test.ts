import { describe, expect, it } from 'vitest';
import { compile, compileTemplate, checkExpr, ExprError } from '../expr';
import { exampleById } from '../examples';
import { applyOperations, validateConfig, type SimulationConfig } from '../schema';
import { CustomEngine } from './custom';
import { controlsFor, createEngine } from './index';

const run = (cfg: SimulationConfig, seconds: number, dt = 1 / 60) => {
  const e = new CustomEngine(cfg);
  for (let i = 0; i < seconds / dt; i++) e.step(dt);
  return e;
};
const cfgOf = (id: string) => structuredClone(exampleById(id)!.config);

describe('safe expression language', () => {
  it('evaluates arithmetic, precedence, functions and conditionals', () => {
    expect(compile('2 + 3 * 4 ^ 2')({})).toBe(50);
    expect(compile('-2^2')({})).toBe(-4);
    expect(compile('2^3^2')({})).toBe(512); // right-associative
    expect(compile('x > 1 ? sqrt(x) : -1')({ x: 16 })).toBe(4);
    expect(compile('clamp(v, 0, 10) + if(a && !b, 1, 0)')({ v: 42, a: 1, b: 0 })).toBe(11);
    expect(compile('max(1, 5, 3) % 3')({})).toBe(2);
    expect(compile('sin(pi/2) + deg(rad(90))')({})).toBeCloseTo(91);
    expect(compileTemplate('v = {v:1} m/s, {n:0} items')({ v: 3.14159, n: 7.6 })).toBe('v = 3.1 m/s, 8 items');
  });

  it('rejects anything that is not a whitelisted formula', () => {
    const known = new Set(['x']);
    for (const bad of [
      'alert(1)', 'constructor', 'x.constructor', 'window', 'process.exit()', 'x; y', 'x = 1', '"str"', '`x`',
      'x[0]', '() => 1', 'eval("1")', 'Function("return 1")', 'sin()', 'sin(1, 2)', '1 +', '(1', '#', 'x ? 1',
      'a'.repeat(401), '('.repeat(60) + '1' + ')'.repeat(60),
    ]) {
      expect(checkExpr(bad, known), bad.slice(0, 30)).not.toBeNull();
    }
    expect(checkExpr('x * 2 + sin(x)', known)).toBeNull();
    expect(() => compile('y', new Set(['x']))).toThrow(ExprError);
  });

  it('schema rejects unknown names, reserved ids and bad events in a model', () => {
    const base = cfgOf('coffee');
    const withRate = (rate: string) => ({ ...base, model: { ...base.model!, variables: [{ ...base.model!.variables[0], rate }, base.model!.variables[1]] } });
    expect(validateConfig(withRate('-k_open*(Ta - Troom)')).config).not.toBeNull();
    expect(validateConfig(withRate('-k_open*(Ta - nope)')).errors.join(' ')).toMatch(/unknown name "nope"/);
    expect(validateConfig(withRate('fetch(1)')).errors.join(' ')).toMatch(/unknown function/);
    const reserved = { ...base, model: { ...base.model!, constants: [...base.model!.constants, { id: 'sin', value: 1, min: 0, max: 2 }] } };
    expect(validateConfig(reserved).config).toBeNull();
    const badEvent = { ...base, model: { ...base.model!, events: [{ when: 't > 1', set: [{ variable: 'Troom', value: 0 }] }] } };
    expect(validateConfig(badEvent).errors.join(' ')).toMatch(/not a variable/);
    expect(validateConfig({ ...base, model: undefined }).config).toBeNull();
  });
});

describe('custom simulation engine', () => {
  it('all custom examples validate, build and stay finite', () => {
    for (const id of ['braking', 'rocket', 'coffee', 'seesaw', 'epidemic']) {
      const cfg = cfgOf(id);
      expect(createEngine(cfg), id).not.toBeNull();
      const e = run(cfg, 20);
      for (const [k, v] of Object.entries(e.sample())) expect(Number.isFinite(v), `${id}.${k}`).toBe(true);
      expect(e.warnings(), id).toEqual([]);
      expect(exampleById(id)!.sketch.length, `${id} sketch`).toBeGreaterThan(3);
    }
  });

  it('braking cars stop at d = v²/(2μg)', () => {
    const e = run(cfgOf('braking'), 12);
    const s = e.sample();
    expect(s.v1).toBe(0);
    expect(s.v2).toBe(0);
    expect(s.x1).toBeCloseTo(25 ** 2 / (2 * 0.7 * 9.81), 0);
    expect(s.x2).toBeCloseTo(25 ** 2 / (2 * 0.4 * 9.81), 0);
  });

  it('coffee follows exponential cooling', () => {
    const e = run(cfgOf('coffee'), 30); // 30 "minutes"
    const expected = 20 + 70 * Math.exp(-0.06 * 30);
    expect(e.sample().Ta).toBeCloseTo(expected, 2);
  });

  it('epidemic conserves the population and burns out', () => {
    const e = run(cfgOf('epidemic'), 40); // timeScale 6 → 240 days
    const s = e.sample();
    expect(s.S + s.I + s.R).toBeCloseTo(1000, 3);
    expect(s.R).toBeGreaterThan(800); // R0 = 3 → about 94% infected eventually
  });

  it('seesaw tips toward the larger torque and stops at the ground', () => {
    const e = run(cfgOf('seesaw'), 5);
    expect(e.sample().tilt).toBeCloseTo(15, 0); // 30·1.5 > 20·2 → left side down
    const balanced = applyOperations(cfgOf('seesaw'), [{ op: 'set_parameter', key: 'd2', value: 2.25 }]).config;
    expect(Math.abs(run(balanced, 5).sample().tilt)).toBeLessThan(0.01);
  });

  it('rocket lifts off, cuts off when fuel is gone and lands', () => {
    const cfg = cfgOf('rocket');
    const e = new CustomEngine(cfg);
    for (let i = 0; i < 60 * 4; i++) e.step(1 / 60); // timeScale 2 → 8 s
    expect(e.sample().h).toBeGreaterThan(50);
    for (let i = 0; i < 60 * 120; i++) e.step(1 / 60);
    expect(e.sample().h).toBe(0);
    const weak = applyOperations(cfg, [{ op: 'set_parameter', key: 'thrust', value: 5000 }]).config;
    expect(run(weak, 20).sample().h).toBe(0); // thrust below even the empty weight → never lifts off
    const medium = applyOperations(cfg, [{ op: 'set_parameter', key: 'thrust', value: 15000 }]).config;
    const m = new CustomEngine(medium);
    for (let i = 0; i < 60; i++) m.step(1 / 60); // 2 s: still too heavy
    expect(m.sample().h).toBe(0);
    for (let i = 0; i < 300; i++) m.step(1 / 60); // by 12 s enough fuel has burnt off to lift
    expect(m.sample().h).toBeGreaterThan(1);
  });

  it('turns constants into sliders and applies them live', () => {
    const cfg = cfgOf('coffee');
    const ctl = controlsFor(cfg);
    expect(ctl.sliders.map((s) => s.key)).toEqual(['T0', 'Troom', 'k_open', 'k_lid', 'timeScale']);
    const e = new CustomEngine(cfg);
    expect(e.setParameter('k_open', 0.2)).toBe(true); // rate constant: live
    expect(e.setParameter('T0', 70)).toBe(false); // start value depends on it: rebuild
  });

  it('reports formula failures instead of crashing', () => {
    const cfg = cfgOf('coffee');
    cfg.model!.variables[0].rate = '1/0 * Ta';
    const e = run(cfg, 1);
    expect(e.warnings().join(' ')).toMatch(/finite/);
  });

  it('set_model replaces the model through the normal edit path', () => {
    const coffee = cfgOf('coffee');
    const next = applyOperations(coffee, [{ op: 'set_model', model: { ...coffee.model!, stopWhen: 't > 1' } }]).config;
    expect(next.model!.stopWhen).toBe('t > 1');
  });
});
