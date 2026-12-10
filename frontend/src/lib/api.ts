import { validateCodeSimulation, type CodeSimulation } from './sandbox';
// Thin client for the FastAPI backend. Every response is re-validated on the
// client with the same schema, so nothing the model returns is trusted blindly.

import { SketchAnalysis, validateConfig, type Operation, type SimulationConfig } from './schema';
import type { Primitive } from './sketch/primitives';

export interface Health {
  status: string;
  /** Whether AI can be used right now: the server has a key, or the visitor added their own. */
  aiAvailable: boolean;
  model: string | null;
  version?: string;
  /** Whether the server itself has a key (set by the store from the raw health answer). */
  serverKey?: boolean;
  /** Whether the server accepts visitors' own keys. */
  userKeys?: boolean;
}

// ---------------------------------------------------------------- visitor's own Gemini key
// Kept in this browser only: sessionStorage by default (gone when the tab
// closes), or localStorage if the visitor ticks "remember". Sent to our server
// in a header with AI requests; the server uses it for that request and never
// stores or logs it. The sandboxed code frame has an opaque origin, so it
// can't read either storage.

const KEY_STORAGE = 's2l.geminiKey';
let userKey: string | null = null;

export function loadUserKey(): string | null {
  try {
    userKey = localStorage.getItem(KEY_STORAGE) ?? sessionStorage.getItem(KEY_STORAGE);
  } catch {
    userKey = null;
  }
  return userKey;
}

export function saveUserKey(key: string | null, remember = false): void {
  userKey = key;
  try {
    localStorage.removeItem(KEY_STORAGE);
    sessionStorage.removeItem(KEY_STORAGE);
    if (key) (remember ? localStorage : sessionStorage).setItem(KEY_STORAGE, key);
  } catch { /* storage blocked: keep it in memory for this page */ }
}

export function isKeyRemembered(): boolean {
  try { return localStorage.getItem(KEY_STORAGE) !== null; } catch { return false; }
}

export const maskKey = (k: string) => (k.length > 10 ? `${k.slice(0, 4)}…${k.slice(-4)}` : '••••');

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
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(userKey ? { 'X-Gemini-Key': userKey } : {}),
      },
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

/** Check a key with the server (one cheap call to Google) before saving it. */
export async function verifyKey(key: string): Promise<{ ok: boolean; error?: string | null; model?: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20_000);
  try {
    const res = await fetch('/api/verify-key', { method: 'POST', headers: { 'X-Gemini-Key': key }, signal: ctrl.signal });
    if (res.status === 429) return { ok: false, error: 'Too many attempts. Please wait a minute.' };
    if (!res.ok) return { ok: false, error: `The server could not check the key (${res.status}).` };
    return await res.json();
  } catch {
    return { ok: false, error: 'Cannot reach the Sketch2Life server.' };
  } finally {
    clearTimeout(timer);
  }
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
