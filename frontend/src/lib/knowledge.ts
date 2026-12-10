// Educational content computed from a configuration: principles with real
// numbers, live predictions, suggested experiments and What-If scenarios.
// Used for offline configs and for the "Live predictions" panel everywhere.

import { CustomEngine } from './sim/custom';
import type { Operation, SimObject, SimulationConfig, WhatIf } from './schema';
import { param } from './schema';
import { solveCircuit, wireTerminals } from './sim/circuit';
import { solveGears } from './sim/mechanical';
import { G_BASE } from './sim/orbital';
import { dist } from './sketch/geometry';

type Principle = SimulationConfig['principles'][number];

export interface Education {
  explanation: string;
  principles: Principle[];
  suggestedExperiments: string[];
  whatIf: WhatIf[];
}

const f = (v: number, d = 2) => (Number.isFinite(v) ? Number(v.toFixed(d)).toString() : '—');

const isDyn = (o?: SimObject) => !!o && !o.isStatic && !['anchor', 'ground', 'wall', 'ramp'].includes(o.type);

/* ------------------------------------------------------------ predictions */

export interface Prediction {
  label: string;
  value: string;
  formula?: string;
}

export function predictions(cfg: SimulationConfig): Prediction[] {
  const out: Prediction[] = [];
  if (cfg.simulationType === 'custom' && cfg.model) {
    // derived values computed from the current constants (labelled ones only; unlabelled are internal helpers)
    try {
      const e = new CustomEngine(cfg);
      const live = new Map(e.readouts().flatMap((r) => r.values).map((v) => [v.name, v.value]));
      for (const d of cfg.model.derived) {
        if (!d.label || d.label === d.id) continue;
        out.push({ label: d.label, value: live.get(d.label) ?? '—', formula: typeof d.expr === 'string' ? `${d.id} = ${d.expr}` : undefined });
      }
    } catch {
      /* invalid models are caught by validation before this point */
    }
    return out;
  }
  const byId = new Map(cfg.objects.map((o) => [o.id, o]));
  if (cfg.simulationType === 'physics') {
    const g = param(cfg, 'gravity', 9.81);
    const ppm = param(cfg, 'pixelsPerMeter', 100);
    for (const c of cfg.connections) {
      const a = byId.get(c.from), b = byId.get(c.to);
      if (!a || !b) continue;
      const bob = isDyn(b) ? b : isDyn(a) ? a : undefined;
      const fixed = bob === b ? a : b;
      if (!bob || isDyn(fixed)) continue;
      if (c.type === 'rod' || c.type === 'rope') {
        const L = (c.length ?? dist(a.position, b.position)) / ppm;
        if (g > 0) out.push({ label: `Pendulum period (${bob.label || bob.id})`, value: `${f(2 * Math.PI * Math.sqrt(L / g))} s`, formula: `T = 2π√(L/g), L = ${f(L)} m` });
        else out.push({ label: 'Pendulum period', value: 'no oscillation without gravity' });
      }
      if (c.type === 'spring') {
        const m = bob.mass ?? 1, k = c.stiffness ?? 20;
        out.push({ label: `Spring period (${bob.label || bob.id})`, value: `${f(2 * Math.PI * Math.sqrt(m / k))} s`, formula: `T = 2π√(m/k), m = ${f(m)} kg, k = ${f(k)} N/m` });
        out.push({ label: 'Equilibrium stretch', value: `${f((m * g) / k)} m`, formula: 'x₀ = mg/k' });
      }
    }
    for (const o of cfg.objects) {
      if (!isDyn(o) || !o.velocity) continue;
      const vx = o.velocity.x, vy = -o.velocity.y;
      const v = Math.hypot(vx, vy);
      const theta = (Math.atan2(vy, vx) * 180) / Math.PI;
      if (g > 0 && vy > 0) {
        out.push({ label: `Range (${o.label || o.id})`, value: `${f((2 * vx * vy) / g)} m`, formula: `R = v² sin2θ / g, v = ${f(v)} m/s, θ = ${f(theta, 1)}°` });
        out.push({ label: 'Time of flight', value: `${f((2 * vy) / g)} s`, formula: 't = 2v sinθ / g' });
        out.push({ label: 'Maximum height', value: `${f((vy * vy) / (2 * g))} m`, formula: 'h = (v sinθ)² / 2g' });
      }
    }
    for (const o of cfg.objects) {
      if (!isDyn(o) || !o.angle || o.velocity) continue;
      const th = (Math.abs(o.angle) * Math.PI) / 180;
      const mu = o.friction ?? param(cfg, 'friction', 0.3);
      const a = g * (Math.sin(th) - mu * Math.cos(th));
      out.push({ label: `On the slope (${o.label || o.id})`, value: a > 0 ? `slides, a = ${f(a)} m/s²` : 'stays put (friction wins)', formula: `tan θ = ${f(Math.tan(th))} vs μ = ${f(mu)}` });
    }
    if (!out.length) {
      const o = cfg.objects.find(isDyn);
      if (o && g > 0) {
        const h = (cfg.world.height - o.position.y - (o.radius ?? (o.height ?? 40) / 2)) / ppm;
        if (h > 0) out.push({ label: `Fall time (${o.label || o.id})`, value: `${f(Math.sqrt((2 * h) / g))} s`, formula: `t = √(2h/g), h = ${f(h)} m` });
        if (o.restitution !== undefined) out.push({ label: 'Bounce height ratio', value: `${f(o.restitution ** 2 * 100, 0)} %`, formula: 'h₂/h₁ = e²' });
      }
    }
  }
  if (cfg.simulationType === 'orbital') {
    const G = G_BASE * param(cfg, 'gravityStrength', 1);
    for (const c of cfg.connections.filter((x) => x.type === 'orbit')) {
      const b = byId.get(c.from), p = byId.get(c.to);
      if (!b || !p) continue;
      const r = dist(b.position, p.position);
      const M = (p.mass ?? 1000) + (b.mass ?? 1);
      if (G > 0) out.push({ label: `${b.label || b.id}: orbital period`, value: `${f(2 * Math.PI * Math.sqrt(r ** 3 / (G * M)))} s`, formula: `T = 2π√(r³/GM), r = ${f(r, 0)} px` });
    }
  }
  if (cfg.simulationType === 'circuit') {
    const s = solveCircuit(cfg);
    out.push({ label: 'Battery current', value: `${f(s.batteryCurrent, 3)} A`, formula: 'I = V / R_total' });
    for (const o of cfg.objects.filter((x) => x.type === 'bulb' || x.type === 'resistor')) {
      out.push({ label: `${o.label || o.id}`, value: `${f(Math.abs(s.current[o.id] ?? 0), 3)} A, ${f(Math.abs(s.power[o.id] ?? 0))} W`, formula: 'P = I²R' });
    }
    if (s.batteryCurrent > 0) {
      const V = cfg.objects.find((o) => o.type === 'battery')?.voltage ?? 6;
      out.push({ label: 'Total resistance seen by the battery', value: `${f(V / s.batteryCurrent)} Ω` });
    }
  }
  if (cfg.simulationType === 'mechanical') {
    const s = solveGears(cfg);
    for (const o of cfg.objects.filter((x) => x.type === 'gear' || x.type === 'pulley')) {
      const rpm = ((s.omega[o.id] ?? 0) * 60) / (2 * Math.PI);
      out.push({ label: o.label || o.id, value: s.jammed ? 'jammed' : `${f(Math.abs(rpm), 1)} rpm ${rpm > 0 ? 'clockwise' : rpm < 0 ? 'anticlockwise' : ''}` });
    }
  }
  if (cfg.simulationType === 'ecosystem') {
    const K = param(cfg, 'carryingCapacity', 1000);
    out.push({ label: 'Producer carrying capacity', value: f(K, 0), formula: 'dN/dt = rN(1 − N/K)' });
    const top = cfg.objects.filter((o) => o.type === 'species' && o.role === 'carnivore');
    if (top.length) out.push({ label: 'Top predators', value: top.map((t) => t.label).join(', ') });
  }
  return out;
}

/* ------------------------------------------------------------ education */

export function educate(cfg: SimulationConfig): Education {
  switch (cfg.simulationType) {
    case 'physics': return physics(cfg);
    case 'orbital': return orbital(cfg);
    case 'circuit': return circuit(cfg);
    case 'mechanical': return mechanical(cfg);
    case 'ecosystem': return ecosystem(cfg);
    default: return { explanation: '', principles: [], suggestedExperiments: [], whatIf: [] };
  }
}

function physics(cfg: SimulationConfig): Education {
  const principles: Principle[] = [{ name: "Newton's second law", formula: 'F = m a', description: 'Every object accelerates in proportion to the net force on it; gravity gives all objects the same acceleration g.' }];
  const whatIf: WhatIf[] = [{ question: "What if Earth's gravity doubled?", operations: [{ op: 'set_parameter', key: 'gravity', value: param(cfg, 'gravity', 9.81) * 2 }], prediction: 'Everything falls faster: times shrink by √2. Pendulums swing faster, but spring periods stay the same.' }];
  const experiments = ['Drag an object while the simulation runs and let go.', 'Change gravity in the parameters panel and compare.'];
  const parts: string[] = [];
  const byId = new Map(cfg.objects.map((o) => [o.id, o]));
  const rod = cfg.connections.find((c) => (c.type === 'rod' || c.type === 'rope') && (isDyn(byId.get(c.to)) !== isDyn(byId.get(c.from))));
  const spring = cfg.connections.find((c) => c.type === 'spring');
  const thrown = cfg.objects.find((o) => isDyn(o) && o.velocity);
  const dyn = cfg.objects.filter(isDyn);

  if (rod) {
    parts.push('The rod keeps the bob at a fixed distance from its pivot, so gravity can only swing it along an arc. The sideways part of gravity always points back toward the bottom, which makes it oscillate.');
    principles.push({ name: 'Pendulum period', formula: 'T = 2π √(L / g)', description: 'The period depends only on the length and gravity (small-angle approximation) — the mass does not matter. See Live predictions for this pendulum.' });
    whatIf.push({ question: 'What if the pendulum were longer?', operations: [{ op: 'update_connection', from: rod.from, to: rod.to, changes: { length: Math.round((rod.length ?? 200) * 1.6) } }], prediction: 'A 1.6× longer rod swings √1.6 ≈ 1.26× more slowly.' });
    experiments.push('Make the bob heavier — does the period change?');
  }
  if (spring) {
    const bob = byId.get(spring.to) && isDyn(byId.get(spring.to)) ? byId.get(spring.to)! : byId.get(spring.from)!;
    parts.push("The spring pulls back in proportion to how far it is stretched (Hooke's law), so the attached mass oscillates around the point where the spring force balances gravity.");
    principles.push({ name: "Hooke's law", formula: 'F = −k x', description: 'The restoring force grows in proportion to the stretch x; k is the spring constant (editable via Modify).' });
    principles.push({ name: 'Mass–spring period', formula: 'T = 2π √(m / k)', description: 'Heavier masses oscillate more slowly, stiffer springs faster. Gravity shifts the centre but not the period.' });
    whatIf.push({ question: 'What if the spring were stiffer?', operations: [{ op: 'update_connection', from: spring.from, to: spring.to, changes: { stiffness: (spring.stiffness ?? 20) * 4 } }], prediction: 'Four times the stiffness halves the period.' });
    if (bob) whatIf.push({ question: 'What if the mass were 4× heavier?', operations: [{ op: 'update_object', id: bob.id, changes: { mass: (bob.mass ?? 1) * 4 } }], prediction: 'The period doubles and the mass hangs lower.' });
  }
  if (thrown) {
    parts.push('After launch only gravity acts, and only vertically, so the horizontal speed stays constant while the vertical speed changes steadily — the path is a parabola.');
    principles.push({ name: 'Projectile range', formula: 'R = v² sin(2θ) / g', description: 'Horizontal and vertical motion are independent; on level ground 45° gives the longest range. See Live predictions for this throw.' });
    whatIf.push({ question: 'What if there were air resistance?', operations: [{ op: 'set_parameter', key: 'damping', value: 0.02 }], prediction: 'The projectile lands shorter and its path is no longer symmetric.' });
  }
  if (!rod && !spring && !thrown && dyn.length) {
    parts.push('With nothing holding them, objects fall with the same acceleration regardless of their mass. When they hit something, some kinetic energy is lost depending on how bouncy they are.');
    principles.push({ name: 'Free fall', formula: 'h = ½ g t²', description: 'Without air resistance every object falls at the same rate, whatever its mass.' });
    principles.push({ name: 'Coefficient of restitution', formula: 'h₂ = e² h₁', description: 'Bounciness e sets how much height each bounce keeps.' });
    whatIf.push({ question: 'What if there were no friction?', operations: [{ op: 'set_parameter', key: 'friction', value: 0 }], prediction: 'Objects slide freely; on a slope they accelerate at g sin θ.' });
  }
  whatIf.push({ question: 'What if we were on the Moon?', operations: [{ op: 'set_parameter', key: 'gravity', value: 1.62 }], prediction: 'Gravity is about 1/6 as strong, so everything falls and swings more slowly.' });
  principles.push({ name: 'Conservation of energy', formula: 'E = ½mv² + mgh', description: 'Without friction or damping, kinetic plus potential energy stays constant — watch the energy chart.' });
  return { explanation: parts.join(' '), principles: principles.slice(0, 6), suggestedExperiments: experiments.slice(0, 5), whatIf: whatIf.slice(0, 5) };
}

function orbital(cfg: SimulationConfig): Education {
  const star = cfg.objects.find((o) => o.type === 'star');
  const planets = cfg.objects.filter((o) => o.type === 'planet');
  const outer = planets.reduce((m, p) => Math.max(m, star ? dist(p.position, star.position) : 0), 0);
  const addPlanet: Operation = {
    op: 'add_object',
    object: { id: 'new_planet', type: 'planet', label: 'New planet', position: { x: (star?.position.x ?? 400) - Math.min(280, outer + 70), y: star?.position.y ?? 300 }, radius: 12, mass: 8, color: '#34d399' },
  };
  return {
    explanation: 'Each planet is falling toward the star but moving sideways fast enough to keep missing it. Gravity weakens with the square of the distance, so outer planets move more slowly and take much longer to complete an orbit.',
    principles: [
      { name: "Newton's law of gravitation", formula: 'F = G m₁ m₂ / r²', description: 'Every pair of bodies attracts each other.' },
      { name: 'Circular orbital speed', formula: 'v = √(G M / r)', description: 'Closer orbits are faster.' },
      { name: "Kepler's third law", formula: 'T² ∝ r³', description: 'Doubling the orbit radius makes the year 2.83× longer.' },
    ],
    suggestedExperiments: ['Drag a planet closer to the star and release it.', 'Change the gravity strength while it runs — orbits become ellipses.', 'Add a heavy planet and watch it disturb the others.'],
    whatIf: [
      { question: 'What if gravity were twice as strong?', operations: [{ op: 'set_parameter', key: 'gravityStrength', value: param(cfg, 'gravityStrength', 1) * 2 }], prediction: 'Planets are pulled inward onto elliptical paths and speed up near the star.' },
      { question: 'What if we added another planet?', operations: [addPlanet], prediction: 'A farther planet takes longer to orbit (T ∝ r^1.5).' },
    ],
  };
}

function circuit(cfg: SimulationConfig): Education {
  const s = solveCircuit(cfg);
  const battery = cfg.objects.find((o) => o.type === 'battery');
  const whatIf: WhatIf[] = [];
  if (battery) whatIf.push({ question: 'What if the battery voltage doubled?', operations: [{ op: 'update_object', id: battery.id, changes: { voltage: (battery.voltage ?? 6) * 2 } }], prediction: 'Current doubles and each bulb uses four times the power (P = V²/R).' });
  const series = seriesInsert(cfg, 'resistor');
  if (series) whatIf.push({ question: 'What happens when another resistor is added?', operations: series, prediction: 'In series, total resistance increases, so the current — and the bulbs\' brightness — drops.' });
  const par = parallelBulb(cfg);
  if (par) whatIf.push({ question: 'What if another bulb were connected in parallel?', operations: par, prediction: 'Each bulb still gets the full voltage, so brightness stays the same, but the battery supplies more current.' });
  return {
    explanation: `The battery creates a voltage that pushes charge around any closed loop. ${s.batteryCurrent > 0 ? 'Current flows from the battery through every closed path.' : 'When built, no current flowed — the loop was open or incomplete.'} Bulbs glow brighter the more power they dissipate.`,
    principles: [
      { name: "Ohm's law", formula: 'V = I R', description: 'Current equals voltage divided by resistance.' },
      { name: 'Electrical power', formula: 'P = I² R = V² / R', description: 'Power turns into light and heat: the more power a bulb dissipates, the brighter it glows. Live predictions show each bulb.' },
      { name: "Kirchhoff's laws", formula: 'ΣI = 0 at a junction, ΣV = 0 around a loop', description: 'Current splits at junctions; voltages around any loop add to zero.' },
    ],
    suggestedExperiments: ['Click a switch to open the circuit.', 'Change a bulb\'s resistance and see where the current goes.', 'Raise the battery voltage — watch for a short circuit warning if resistance gets too low.'],
    whatIf,
  };
}

function mechanical(cfg: SimulationConfig): Education {
  const gears = cfg.objects.filter((o) => o.type === 'gear' || o.type === 'pulley');
  const last = gears[gears.length - 1];
  return {
    explanation: 'Where gears mesh, their teeth move at the same edge speed, so a smaller gear spins faster and in the opposite direction. Belts also share edge speed but keep the direction. A gear train trades speed for turning force (torque).',
    principles: [
      { name: 'Gear ratio', formula: 'ω₂ = −ω₁ · r₁ / r₂', description: 'Speed scales with the radius ratio; meshing reverses direction.' },
      { name: 'Torque trade-off', formula: 'τ₂ = τ₁ · r₂ / r₁', description: 'A gear that turns slower can push harder (ignoring friction).' },
    ],
    suggestedExperiments: ['Change the motor speed.', 'Ask the AI to add a gear meshed with the last one.', 'Mesh three gears in a triangle and see what happens.'],
    whatIf: [
      { question: 'What if the motor ran twice as fast?', operations: [{ op: 'set_parameter', key: 'motorRpm', value: param(cfg, 'motorRpm', 30) * 2 }], prediction: 'Every gear doubles its speed; ratios stay the same.' },
      ...(last ? [{ question: 'What if we added another gear?', operations: [{ op: 'add_object' as const, object: { id: 'extra_gear', type: 'gear' as const, label: 'new gear', position: { x: last.position.x + (last.radius ?? 30) + 30, y: last.position.y }, radius: 30, teeth: 9 } }, { op: 'add_connection' as const, connection: { type: 'mesh' as const, from: last.id, to: 'extra_gear' } }], prediction: 'It turns opposite to its neighbour, faster if it is smaller.' }] : []),
    ],
  };
}

function ecosystem(cfg: SimulationConfig): Education {
  const top = cfg.objects.find((o) => o.type === 'species' && o.role === 'carnivore');
  return {
    explanation: 'Energy flows up the food chain. When food is plentiful, consumers multiply; then they eat their food faster than it can recover, their own numbers crash, and the cycle repeats. Only a fraction of the energy eaten becomes new organisms.',
    principles: [
      { name: 'Logistic growth', formula: 'dN/dt = r N (1 − N/K)', description: 'Producers grow fast when sparse and level off at the carrying capacity K.' },
      { name: 'Lotka–Volterra predation', formula: 'dP/dt = e·a·N·P − m·P', description: 'Predators grow when they meet prey often and die at a constant rate otherwise.' },
      { name: 'Energy transfer', formula: 'efficiency ≈ 10–30 %', description: 'Most energy is lost at each step, which is why there are fewer top predators.' },
    ],
    suggestedExperiments: ['Lower the carrying capacity to simulate a drought.', 'Raise a predator\'s death rate.', 'Remove the top predator.'],
    whatIf: [
      { question: 'What if there were a drought?', operations: [{ op: 'set_parameter', key: 'carryingCapacity', value: Math.round(param(cfg, 'carryingCapacity', 1000) * 0.3) }], prediction: 'Less food at the bottom means fewer consumers; top predators may die out.' },
      ...(top ? [{ question: `What if the ${top.label} disappeared?`, operations: [{ op: 'remove_object' as const, id: top.id }], prediction: 'Their prey increases until its own food supply limits it.' }] : []),
    ],
  };
}

/* ------------------------------------------------------------ circuit edits */

/** Operations that insert a new component in series right after the battery's + terminal. */
export function seriesInsert(cfg: SimulationConfig, type: 'resistor' | 'bulb', resistance = type === 'bulb' ? 12 : 12): Operation[] | null {
  const battery = cfg.objects.find((o) => o.type === 'battery');
  if (!battery) return null;
  const plus = `${battery.id}.b`;
  const wire = cfg.connections.find((c) => c.type === 'wire' && wireTerminals(c).includes(plus));
  if (!wire) return null;
  const [ta, tb] = wireTerminals(wire);
  const other = ta === plus ? tb : ta;
  const [oid, ot] = other.split('.') as [string, 'a' | 'b'];
  const otherObj = cfg.objects.find((o) => o.id === oid);
  const id = `${type}_${cfg.objects.length + 1}`;
  const pos = otherObj ? { x: Math.round((battery.position.x + otherObj.position.x) / 2), y: Math.round((battery.position.y + otherObj.position.y) / 2) + 60 } : { x: 400, y: 520 };
  return [
    { op: 'add_object', object: { id, type, label: type === 'bulb' ? 'new bulb' : `${resistance} Ω resistor`, position: pos, resistance } },
    { op: 'remove_connection', from: wire.from, to: wire.to },
    { op: 'add_connection', connection: { type: 'wire', from: battery.id, fromTerminal: 'b', to: id, toTerminal: 'a' } },
    { op: 'add_connection', connection: { type: 'wire', from: id, fromTerminal: 'b', to: oid, toTerminal: ot } },
  ];
}

/** Operations that add a bulb in parallel with an existing bulb (or the battery). */
export function parallelBulb(cfg: SimulationConfig): Operation[] | null {
  const ref = cfg.objects.find((o) => o.type === 'bulb') ?? cfg.objects.find((o) => o.type === 'battery');
  if (!ref) return null;
  const id = `bulb_${cfg.objects.length + 1}`;
  const offset = Math.abs(Math.sin(((ref.angle ?? 0) * Math.PI) / 180)) > 0.7 ? { x: 110, y: 0 } : { x: 0, y: 110 };
  // step outward, or inward when that would leave the world
  const sx = ref.position.x + offset.x > cfg.world.width - 70 ? -1 : 1;
  const sy = ref.position.y + offset.y > cfg.world.height - 70 ? -1 : 1;
  const x = ref.position.x + sx * offset.x, y = ref.position.y + sy * offset.y;
  return [
    { op: 'add_object', object: { id, type: 'bulb', label: 'new bulb', position: { x, y }, angle: ref.angle, resistance: ref.type === 'bulb' ? ref.resistance ?? 12 : 12 } },
    { op: 'add_connection', connection: { type: 'wire', from: ref.id, fromTerminal: 'a', to: id, toTerminal: 'a' } },
    { op: 'add_connection', connection: { type: 'wire', from: ref.id, fromTerminal: 'b', to: id, toTerminal: 'b' } },
  ];
}
