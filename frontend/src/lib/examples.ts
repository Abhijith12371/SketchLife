import raw from '../../../shared/examples.json';
import type { Primitive } from './sketch/primitives';
import { validateConfig, type SimulationConfig } from './schema';
import { configToSketch } from './text/toSketch';

export interface Example {
  id: string;
  title: string;
  category: 'physics' | 'orbital' | 'circuit' | 'mechanical' | 'ecosystem' | 'custom';
  description: string;
  expectedBehavior: string;
  prompt: string;
  sketch: Primitive[];
  config: SimulationConfig;
}

export const EXAMPLES: Example[] = (raw.examples as unknown[]).map((e) => {
  const ex = e as Omit<Example, 'config'> & { config: unknown };
  const { config, errors } = validateConfig(ex.config);
  if (!config) throw new Error(`Example "${ex.id}" has an invalid config: ${errors.join('; ')}`);
  // custom examples are drawn from their own model
  return { ...ex, config, sketch: ex.sketch.length ? ex.sketch : configToSketch(config) };
});

export const CATEGORY_LABEL: Record<Example['category'], string> = {
  physics: 'Physics lab',
  orbital: 'Space explorer',
  circuit: 'Electric circuits',
  mechanical: 'Mechanical systems',
  ecosystem: 'Ecosystems',
  custom: 'Any system (custom)',
};

export function exampleById(id: string) {
  return EXAMPLES.find((e) => e.id === id);
}
