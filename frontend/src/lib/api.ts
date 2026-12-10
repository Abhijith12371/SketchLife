import { validateCodeSimulation, type CodeSimulation } from './sandbox';
// Thin client for the FastAPI backend. Every response is re-validated on the
// client with the same schema, so nothing the model returns is trusted blindly.

import { SketchAnalysis, validateConfig, type Operation, type SimulationConfig } from './schema';
import type { Primitive } from './sketch/primitives';

export interface Health {
  status: string;
  aiAvailable: boolean;
  model: string | null;
  version?: string;
}

export class ApiError extends Error {
  constructor(message: string, public status = 0, public retryable = false) {
    super(message);
  }
}

const TIMEOUT_MS = 60_000;

async function request<T>(path: string, body?: unknown, timeout = TIMEOUT_MS): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (e) {
    throw new ApiError(ctrl.signal.aborted ? 'The request timed out.' : 'Cannot reach the Sketch2Life server.', 0, true);
  } finally {
    clearTimeout(timer);
  }
  let data: unknown = null;
  try { data = await res.json(); } catch { /* non-JSON error page */ }
  if (!res.ok) {
    const detail = (data as { detail?: unknown } | null)?.detail;
    const msg = typeof detail === 'string' ? detail : Array.isArray(detail) ? 'The request was rejected by validation.' : `Server error (${res.status}).`;
    throw new ApiError(msg, res.status, res.status === 429 || res.status >= 500);
  }
  return data as T;
}

export async function health(): Promise<Health> {
  try {
    return await request<Health>('/health', undefined, 4000);
  } catch {
    return { status: 'offline', aiAvailable: false, model: null };
  }
}

export interface SketchInput {
  image: string | null;
  primitives: Primitive[];
  prompt: string;
}

export async function analyzeSketch(input: SketchInput): Promise<SketchAnalysis> {
  const res = await request<{ analysis: unknown }>('/analyze-sketch', input);
  const parsed = SketchAnalysis.safeParse(res.analysis);
  if (!parsed.success) throw new ApiError('The AI returned an analysis that failed validation.');
  return parsed.data;
}

export async function generateSimulation(input: SketchInput & { analysis: SketchAnalysis; clarification?: string }): Promise<{ config: SimulationConfig; fixes: string[] }> {
  const res = await request<{ config: unknown }>('/generate-simulation', input);
  const { config, errors, fixes } = validateConfig(res.config);
  if (!config) throw new ApiError(`The AI configuration failed validation: ${errors.slice(0, 3).join('; ')}`);
  return { config: { ...config, source: 'gemini' }, fixes };
}

export async function textToSimulation(text: string): Promise<{ config: SimulationConfig; fixes: string[] }> {
  const res = await request<{ config: unknown; fixes?: string[] }>('/text-to-simulation', { text });
  const { config, errors, fixes } = validateConfig(res.config);
  if (!config) throw new ApiError(`The AI configuration failed validation: ${errors.slice(0, 3).join('; ')}`);
  return { config: { ...config, source: 'gemini' }, fixes: [...(res.fixes ?? []), ...fixes] };
}

export async function generateCodeSimulation(text: string): Promise<CodeSimulation> {
  const res = await request<{ simulation: unknown }>('/generate-code-simulation', { text });
  const sim = validateCodeSimulation(res.simulation);
  if (!sim) throw new ApiError('The AI returned an unusable code simulation.');
  return sim;
}

export async function modifySimulation(config: SimulationConfig, instruction: string, selected: string | null) {
  const res = await request<{ config: unknown; operations: Operation[]; summary: string }>('/modify-simulation', { config, instruction, selected });
  const v = validateConfig(res.config);
  if (!v.config) throw new ApiError('The modified configuration failed validation.');
  return { config: v.config, operations: res.operations ?? [], summary: res.summary ?? '' };
}

export async function explainSimulation(config: SimulationConfig, question: string): Promise<string> {
  const res = await request<{ answer: string }>('/explain-simulation', { config, question });
  return res.answer;
}
