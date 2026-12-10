import type { SimObject, SimType, SimulationConfig } from '../schema';
import { CircuitEngine } from './circuit';
import { CustomEngine, constantValue } from './custom';
import { EcosystemEngine } from './ecosystem';
import type { SimEngine } from './engine';
import { MechanicalEngine } from './mechanical';
import { OrbitalEngine } from './orbital';
import { PhysicsEngine } from './physics';

export function createEngine(config: SimulationConfig): SimEngine | null {
  switch (config.simulationType) {
    case 'physics': return new PhysicsEngine(config);
    case 'orbital': return new OrbitalEngine(config);
    case 'circuit': return new CircuitEngine(config);
    case 'mechanical': return new MechanicalEngine(config);
    case 'ecosystem': return new EcosystemEngine(config);
    case 'custom': return config.model ? new CustomEngine(config) : null;
    default: return null;
  }
}

export interface ParamControl {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
  fallback: number;
  hint?: string;
}

export interface ToggleControl {
  key: string;
  label: string;
  fallback: boolean;
}

export const PARAM_CONTROLS: Record<SimType, { sliders: ParamControl[]; toggles: ToggleControl[] }> = {
  physics: {
    sliders: [
      { key: 'gravity', label: 'Gravity', min: -20, max: 50, step: 0.01, unit: 'm/s²', fallback: 9.81, hint: 'Earth 9.81 · Moon 1.62 · Mars 3.71 · Jupiter 24.8' },
      { key: 'damping', label: 'Air resistance', min: 0, max: 0.1, step: 0.001, fallback: 0 },
      { key: 'friction', label: 'Friction (all objects)', min: 0, max: 1, step: 0.01, fallback: 0.3 },
    ],
    toggles: [
      { key: 'showTrails', label: 'Motion trails', fallback: true },
      { key: 'bounds', label: 'Solid screen edges', fallback: true },
    ],
  },
  orbital: {
    sliders: [
      { key: 'gravityStrength', label: 'Gravity strength (G ×)', min: 0, max: 5, step: 0.05, fallback: 1 },
      { key: 'timeScale', label: 'Orbital speed', min: 0.1, max: 5, step: 0.1, unit: '×', fallback: 1 },
    ],
    toggles: [{ key: 'showTrails', label: 'Orbit trails', fallback: true }],
  },
  circuit: {
    sliders: [{ key: 'bulbRatedPower', label: 'Bulb rated power', min: 0.5, max: 30, step: 0.5, unit: 'W', fallback: 3, hint: 'Power at which a bulb reaches full brightness' }],
    toggles: [],
  },
  mechanical: {
    sliders: [
      { key: 'motorRpm', label: 'Motor speed', min: -120, max: 120, step: 1, unit: 'rpm', fallback: 30 },
      { key: 'timeScale', label: 'Playback speed', min: 0.1, max: 3, step: 0.1, unit: '×', fallback: 1 },
    ],
    toggles: [],
  },
  ecosystem: {
    sliders: [
      { key: 'carryingCapacity', label: 'Carrying capacity (K)', min: 50, max: 5000, step: 10, fallback: 1000 },
      { key: 'efficiency', label: 'Energy transfer efficiency', min: 0.01, max: 1, step: 0.01, fallback: 0.3 },
      { key: 'timeScale', label: 'Time speed', min: 0.1, max: 10, step: 0.1, unit: '×', fallback: 1 },
    ],
    toggles: [],
  },
  custom: { sliders: [], toggles: [] }, // built per model by controlsFor()
  unsupported: { sliders: [], toggles: [] },
};

/** Sliders and toggles for a config; custom models declare their own constants. */
export function controlsFor(config: SimulationConfig): { sliders: ParamControl[]; toggles: ToggleControl[] } {
  if (config.simulationType !== 'custom' || !config.model) return PARAM_CONTROLS[config.simulationType];
  const sliders: ParamControl[] = config.model.constants.map((c) => ({
    key: c.id,
    label: c.label ?? c.id,
    min: c.min,
    max: c.max,
    step: c.step ?? niceStep(c.max - c.min),
    unit: c.unit,
    fallback: constantValue(config, c.id) ?? c.value,
  }));
  sliders.push({ key: 'timeScale', label: 'Playback speed', min: 0.1, max: 5, step: 0.1, unit: '×', fallback: 1 });
  return { sliders, toggles: [] };
}

function niceStep(range: number): number {
  const raw = Math.abs(range) / 200 || 0.01;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  return [1, 2, 5, 10].map((k) => k * p).find((s) => s >= raw) ?? raw;
}

export interface ObjectControl {
  key: keyof SimObject;
  label: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
  kind?: 'number' | 'boolean' | 'velocity';
}

export function objectControls(type: SimType, o: SimObject): ObjectControl[] {
  if (type === 'physics') {
    if (o.type === 'anchor') return [];
    if (o.isStatic || o.type === 'ground' || o.type === 'wall' || o.type === 'ramp') {
      return [
        { key: 'friction', label: 'Friction μ', min: 0, max: 1, step: 0.01 },
        { key: 'restitution', label: 'Bounciness', min: 0, max: 1, step: 0.01 },
      ];
    }
    return [
      { key: 'mass', label: 'Mass', min: 0.05, max: 50, step: 0.05, unit: 'kg' },
      { key: 'friction', label: 'Friction μ', min: 0, max: 1, step: 0.01 },
      { key: 'restitution', label: 'Bounciness (restitution)', min: 0, max: 1, step: 0.01 },
      { key: 'velocity', label: 'Launch velocity', min: -40, max: 40, step: 0.1, unit: 'm/s', kind: 'velocity' },
      { key: 'angularVelocity', label: 'Motor spin', min: -20, max: 20, step: 0.1, unit: 'rad/s' },
    ];
  }
  if (type === 'orbital') {
    return [
      { key: 'mass', label: 'Mass', min: 0.1, max: 5000, step: 0.1 },
      { key: 'radius', label: 'Size', min: 2, max: 80, step: 1, unit: 'px' },
    ];
  }
  if (type === 'circuit') {
    if (o.type === 'battery') return [
      { key: 'voltage', label: 'Voltage', min: 0, max: 24, step: 0.5, unit: 'V' },
      { key: 'resistance', label: 'Internal resistance', min: 0.01, max: 5, step: 0.01, unit: 'Ω' },
    ];
    if (o.type === 'switch') return [{ key: 'closed', label: 'Closed', min: 0, max: 1, step: 1, kind: 'boolean' }];
    return [{ key: 'resistance', label: 'Resistance', min: 0.5, max: 200, step: 0.5, unit: 'Ω' }];
  }
  if (type === 'mechanical') {
    return o.type === 'gear' ? [{ key: 'teeth', label: 'Teeth', min: 6, max: 60, step: 1 }] : [];
  }
  if (type === 'ecosystem') {
    const base: ObjectControl[] = [{ key: 'population', label: 'Population (reset)', min: 0, max: 2000, step: 1 }];
    if (o.role === 'producer') base.push({ key: 'growthRate', label: 'Growth rate r', min: 0, max: 3, step: 0.01 });
    else base.push({ key: 'deathRate', label: 'Death rate m', min: 0, max: 2, step: 0.01 });
    return base;
  }
  return [];
}
