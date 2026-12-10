import { create } from 'zustand';
import * as api from './lib/api';
import type { Health } from './lib/api';
import { predictions } from './lib/knowledge';
import { modifyOffline } from './lib/modify';
import { applyOperations, validateConfig, type Operation, type SimObject, type SimulationConfig, type SketchAnalysis } from './lib/schema';
import { createEngine } from './lib/sim';
import type { Sample, SimEngine } from './lib/sim/engine';
import { analyzeOffline } from './lib/sketch/analyzer';
import type { SketchController } from './lib/sketch/controller';
import type { Primitive } from './lib/sketch/primitives';
import { textToSimulation } from './lib/text/describe';
import { configToSketch } from './lib/text/toSketch';
import type { CodeSimulation } from './lib/sandbox';

export const STAGES = [
  'Analyzing your sketch',
  'Identifying objects',
  'Understanding relationships',
  'Building simulation configuration',
  'Validating simulation',
  'Bringing your drawing to life',
] as const;

export const TEXT_STAGES = [
  'Reading your description',
  'Identifying objects',
  'Understanding relationships',
  'Building simulation configuration',
  'Validating simulation',
  'Bringing your idea to life',
] as const;

/** AI is usable if the server has a key or the visitor brought one (and the server is reachable). */
function effectiveHealth(server: Health, hasUserKey: boolean): Health {
  const reachable = server.status === 'ok';
  return { ...server, serverKey: server.aiAvailable, aiAvailable: server.aiAvailable || (hasUserKey && reachable && server.userKeys !== false) };
}

export const CODE_STAGES = [
  'Reading your description',
  'AI is writing the simulation code',
  'Checking the code it returned',
  'Keeping the code untrusted',
  'Preparing the sandbox',
  'Running it in the sandbox',
] as const;

export type InputMode = 'draw' | 'describe';

export type Tab = 'properties' | 'ai' | 'learn' | 'charts';

export interface Processing {
  stage: number;
  details: string[];
  error?: string;
  mode: 'gemini' | 'offline';
  /** What started the run: a drawing or a text description. */
  source: 'sketch' | 'text' | 'code';
}

export interface Clarification {
  question: string;
  analysis: SketchAnalysis;
  input: api.SketchInput;
  mode: 'gemini' | 'offline';
}

export interface LogEntry {
  at: number;
  kind: 'build' | 'modify' | 'whatif' | 'edit' | 'info' | 'error';
  text: string;
}

interface State {
  health: Health | null;
  /** The server's own health answer, before the visitor's key is taken into account. */
  serverHealth: Health | null;
  /** Masked form of the visitor's own Gemini key (the key itself stays in lib/api). */
  userKeyMasked: string | null;
  keyDialog: boolean;
  config: SimulationConfig | null;
  original: SimulationConfig | null;
  analysis: SketchAnalysis | null;
  engine: SimEngine | null;
  engineKey: number;
  playing: boolean;
  speed: number;
  selected: string | null;
  samples: Sample[];
  processing: Processing | null;
  clarification: Clarification | null;
  unsupported: { reason: string; analysis: SketchAnalysis | null } | null;
  toast: { kind: 'info' | 'warn' | 'error' | 'success'; text: string; id: number } | null;
  log: LogEntry[];
  tab: Tab;
  prompt: string;
  busy: boolean;
  sketchDirty: boolean;
  inputMode: InputMode;
  description: string;
  /** Whether the current simulation came from a drawing or a text description. */
  origin: 'sketch' | 'text';
  /** Experimental: AI-written code running in the sandbox (replaces config while active). */
  codeSim: CodeSimulation | null;
  codeParams: Record<string, number>;
  codeRun: number;
  /** The request behind the last "unsupported" answer, so code mode can be offered for it. */
  lastRequest: string;

  init(): Promise<void>;
  setUserKey(key: string | null, remember?: boolean): void;
  setKeyDialog(open: boolean): void;
  bringToLife(clarification?: string): Promise<void>;
  answerClarification(answer: string | null): Promise<void>;
  loadConfig(config: SimulationConfig, opts?: { analysis?: SketchAnalysis | null; log?: string; origin?: 'sketch' | 'text' }): void;
  setParameter(key: string, value: number | boolean): void;
  updateObject(id: string, changes: Partial<SimObject>): void;
  applyOps(ops: Operation[], label: string, kind?: LogEntry['kind']): void;
  modify(instruction: string): Promise<void>;
  ask(question: string): Promise<string>;
  restart(): void;
  resetToOriginal(): void;
  setPlaying(p: boolean): void;
  setSpeed(s: number): void;
  select(id: string | null): void;
  pushSample(s: Sample): void;
  setTab(t: Tab): void;
  setPrompt(p: string): void;
  notify(kind: NonNullable<State['toast']>['kind'], text: string): void;
  dismissProcessing(): void;
  closeUnsupported(): void;
  markSketchDirty(d: boolean): void;
  setInputMode(m: InputMode): void;
  setDescription(t: string): void;
  describe(text?: string): Promise<void>;
  generateCode(text?: string): Promise<void>;
  setCodeParam(key: string, value: number): void;
  failCode(message: string): void;
  closeCode(): void;
}

/** The drawing surface lives outside React state. */
export const sketchRef: { current: SketchController | null } = { current: null };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Keep each stage on screen long enough to read; the work itself is real. */
const MIN_STAGE_MS = 280;

export const useStore = create<State>((set, get) => {
  const log = (kind: LogEntry['kind'], text: string) => set((s) => ({ log: [{ at: Date.now(), kind, text }, ...s.log].slice(0, 40) }));

  function mount(config: SimulationConfig) {
    get().engine?.dispose();
    const engine = createEngine(config);
    if (engine) {
      engine.selected = get().selected && config.objects.some((o) => o.id === get().selected) ? get().selected : null;
      engine.onObjectChange = (id, changes) => {
        const cfg = get().config;
        if (!cfg) return;
        set({ config: { ...cfg, objects: cfg.objects.map((o) => (o.id === id ? { ...o, ...changes } : o)) } });
      };
    }
    set((s) => ({ engine, engineKey: s.engineKey + 1, samples: [], selected: engine?.selected ?? null }));
  }

  async function stage(n: number, detail?: string) {
    const p = get().processing;
    if (!p) return;
    const details = [...p.details];
    if (detail !== undefined) details[n] = detail;
    set({ processing: { ...p, stage: n, details } });
    await wait(MIN_STAGE_MS);
  }

  function setDetail(n: number, detail: string) {
    const p = get().processing;
    if (!p) return;
    const details = [...p.details];
    details[n] = detail;
    set({ processing: { ...p, details } });
  }

  function fail(error: string) {
    const p = get().processing;
    set({ processing: p ? { ...p, error } : null, busy: false });
    log('error', error);
  }

  /** Stages 2–5 once an analysis exists. */
  async function finish(input: api.SketchInput, analysis: SketchAnalysis, mode: 'gemini' | 'offline', offlineConfig: SimulationConfig | null, clarification?: string) {
    await stage(2, `${analysis.relationships.length} relationship${analysis.relationships.length === 1 ? '' : 's'} · ${analysis.intendedSimulation} · ${Math.round(analysis.confidence * 100)}% confident`);
    if (!analysis.supported || analysis.intendedSimulation === 'unsupported') {
      set({ processing: null, busy: false, unsupported: { reason: analysis.unsupportedReason ?? 'This drawing does not match a supported simulation yet.', analysis }, analysis, lastRequest: [input.prompt, analysis.summary].filter(Boolean).join('. ').slice(0, 600) });
      log('info', 'Drawing not supported: ' + (analysis.unsupportedReason ?? ''));
      return;
    }
    if (analysis.clarificationQuestion && analysis.confidence < 0.6 && clarification === undefined) {
      set({ clarification: { question: analysis.clarificationQuestion, analysis, input, mode }, analysis });
      return;
    }

    await stage(3);
    let config: SimulationConfig | null = offlineConfig;
    let fixes: string[] = [];
    if (mode === 'gemini') {
      try {
        const r = await api.generateSimulation({ ...input, analysis, clarification });
        config = r.config;
        fixes = r.fixes;
      } catch (e) {
        get().notify('warn', `Gemini could not build the configuration (${(e as Error).message}). Using the offline analyzer instead.`);
        const off = analyzeOffline(input.primitives, [input.prompt, clarification].filter(Boolean).join('. '));
        config = off.config;
        if (!config) return fail(off.analysis.unsupportedReason ?? off.errors.join('; ') ?? 'Could not build a simulation.');
      }
    }
    if (!config) return fail('No configuration could be built from this drawing.');
    if (config.simulationType === 'unsupported') {
      set({ processing: null, busy: false, unsupported: { reason: config.description || config.explanation || 'This drawing does not match a supported simulation yet.', analysis }, analysis, lastRequest: [input.prompt, analysis.summary].filter(Boolean).join('. ').slice(0, 600) });
      return;
    }
    setDetail(3, `${config.objects.length} objects · ${config.connections.length} connections`);
    await validateAndMount(config, fixes, analysis, `Built "${config.title}" from the drawing (${mode === 'gemini' ? 'Gemini' : 'offline analyzer'})`);
  }

  /** Stages 4–5: schema validation, a dry run, then the live engine. */
  async function validateAndMount(config: SimulationConfig, fixes: string[], analysis: SketchAnalysis | null, message: string, after?: (cfg: SimulationConfig) => void, origin: 'sketch' | 'text' = 'sketch') {
    await stage(4);
    const v = validateConfig(config);
    if (!v.config) return fail('Validation failed: ' + v.errors.slice(0, 3).join('; '));
    // dry run: the engine must build and produce finite numbers
    const probe = createEngine(v.config);
    if (!probe) return fail(`The "${v.config.simulationType}" simulation type has no renderer.`);
    try {
      for (let i = 0; i < 30; i++) probe.step(1 / 60);
      const bad = Object.entries(probe.sample()).find(([, x]) => !Number.isFinite(x));
      if (bad) return fail(`The simulation became unstable (${bad[0]} is not finite). Try adjusting the drawing.`);
    } catch (e) {
      return fail('The simulation could not start: ' + (e as Error).message);
    } finally {
      probe.dispose();
    }
    setDetail(4, [...fixes, ...v.fixes].length ? `Schema OK · ${[...fixes, ...v.fixes].length} auto-fix(es)` : 'Schema OK · physics dry-run stable');

    await stage(5);
    get().loadConfig(v.config, { analysis, log: message.replace(config.title, v.config.title), origin });
    after?.(v.config);
    for (const f of [...fixes, ...v.fixes]) log('info', 'Auto-fix: ' + f);
    await wait(350);
    set({ processing: null, busy: false, sketchDirty: false });
  }

  /** An analysis-shaped summary of a config the AI built straight from text. */
  function analysisFromConfig(cfg: SimulationConfig, text: string): SketchAnalysis {
    const conf = cfg.confidence ?? 0.8;
    return {
      summary: `${cfg.title}: ${cfg.description ?? ''}`.slice(0, 600),
      intendedSimulation: cfg.simulationType,
      confidence: conf,
      supported: cfg.simulationType !== 'unsupported',
      unsupportedReason: cfg.simulationType === 'unsupported' ? (cfg.explanation || cfg.description || 'Not supported yet.').slice(0, 500) : undefined,
      objects: cfg.objects.slice(0, 80).map((o) => ({ id: o.id, label: (o.label || o.id).slice(0, 80), kind: o.type, position: o.position, confidence: cfg.recognized?.find((r) => r.objectId === o.id)?.confidence ?? conf })),
      relationships: cfg.connections.slice(0, 150).map((c) => ({ from: c.from, to: c.to, kind: c.type })),
      annotations: [`Described as: “${text.slice(0, 180)}”`],
      ambiguities: cfg.ambiguities ?? [],
    };
  }

  return {
    health: null,
    serverHealth: null,
    userKeyMasked: null,
    keyDialog: false,
    config: null,
    original: null,
    analysis: null,
    engine: null,
    engineKey: 0,
    playing: true,
    speed: 1,
    selected: null,
    samples: [],
    processing: null,
    clarification: null,
    unsupported: null,
    toast: null,
    log: [],
    tab: 'properties',
    prompt: '',
    busy: false,
    sketchDirty: false,
    inputMode: 'draw',
    description: '',
    origin: 'sketch',
    codeSim: null,
    codeParams: {},
    codeRun: 0,
    lastRequest: '',

    setInputMode(inputMode) {
      set({ inputMode });
    },

    setDescription(description) {
      set({ description });
    },

    async describe(textArg) {
      if (get().busy) return;
      const text = (textArg ?? get().description).trim().slice(0, 600);
      if (textArg !== undefined) set({ description: textArg });
      set({ lastRequest: text });
      const mode = get().health?.aiAvailable ? 'gemini' : 'offline';
      set({ busy: true, unsupported: null, clarification: null, inputMode: 'describe', processing: { stage: 0, details: [], mode, source: 'text' } });
      const words = text ? text.split(/\s+/).length : 0;
      setDetail(0, `${words} word${words === 1 ? '' : 's'}`);
      await wait(MIN_STAGE_MS);
      if (text.length < 3) return fail('Type a description first, for example “a 2 kg pendulum on the Moon”.');

      await stage(1);
      let config: SimulationConfig | null = null;
      let analysis: SketchAnalysis | null = null;
      let fixes: string[] = [];
      let used: 'gemini' | 'offline' = mode;
      if (mode === 'gemini') {
        try {
          const r = await api.textToSimulation(text);
          config = r.config;
          fixes = r.fixes;
          analysis = analysisFromConfig(config, text);
          setDetail(1, `${config.objects.length} object${config.objects.length === 1 ? '' : 's'} understood by Gemini`);
        } catch (e) {
          get().notify('warn', `Gemini could not build it (${(e as Error).message}). Using the offline text parser instead.`);
          used = 'offline';
          set((s) => ({ processing: s.processing && { ...s.processing, mode: 'offline' } }));
        }
      }
      if (used === 'offline') {
        const off = textToSimulation(text);
        analysis = off.analysis;
        if (!off.config) {
          set({ processing: null, busy: false, unsupported: { reason: off.analysis.unsupportedReason ?? off.errors[0] ?? 'That description could not be turned into a simulation.', analysis: off.analysis }, analysis: off.analysis });
          log('info', 'Description not supported: ' + (off.analysis.unsupportedReason ?? ''));
          return;
        }
        config = off.config;
        setDetail(1, `${off.analysis.objects.length} objects · read ${off.analysis.annotations.length} value${off.analysis.annotations.length === 1 ? '' : 's'}`);
      }
      if (!config || !analysis) return fail('No configuration could be built from that description.');

      await stage(2, `${analysis.relationships.length} relationship${analysis.relationships.length === 1 ? '' : 's'} · ${analysis.intendedSimulation}`);
      if (config.simulationType === 'unsupported' || !analysis.supported) {
        set({ processing: null, busy: false, unsupported: { reason: analysis.unsupportedReason ?? config.explanation ?? 'That is not supported yet.', analysis }, analysis });
        return;
      }
      await stage(3, `${config.objects.length} objects · ${config.connections.length} connections`);
      await validateAndMount(config, fixes, analysis, `Built "${config.title}" from your description (${used === 'gemini' ? 'Gemini' : 'offline text parser'})`, (cfg) => {
        // draw the scene so it can be edited and re-run like any sketch
        const sketch = sketchRef.current;
        if (sketch) sketch.loadPrimitives(configToSketch(cfg));
        set({ prompt: text.slice(0, 500) });
      }, 'text');
    },

    async generateCode(textArg) {
      if (get().busy) return;
      const text = (textArg ?? get().lastRequest ?? get().description).trim().slice(0, 600);
      if (!get().health?.aiAvailable) {
        get().notify('warn', 'Experimental code mode needs an AI key on the server.');
        return;
      }
      if (text.length < 3) return;
      set({ busy: true, unsupported: null, clarification: null, processing: { stage: 0, details: ['Experimental code mode'], mode: 'gemini', source: 'code' } });
      await wait(MIN_STAGE_MS);
      await stage(1, 'Asking the AI to write the simulation code…');
      let sim: CodeSimulation;
      try {
        sim = await api.generateCodeSimulation(text);
      } catch (e) {
        return fail(`The AI could not write this simulation: ${(e as Error).message}`);
      }
      await stage(2, `${sim.code.length.toLocaleString()} characters of code · ${sim.controls.length} control${sim.controls.length === 1 ? '' : 's'}`);
      await stage(3, 'Code stays untrusted: it will only run inside the sandbox');
      await stage(4, 'Sandbox: isolated frame, no network, watchdog on');
      get().engine?.dispose();
      set({
        config: null, original: null, engine: null, analysis: null, samples: [], selected: null,
        codeSim: sim, codeParams: Object.fromEntries(sim.controls.map((c) => [c.key, c.value])), codeRun: get().codeRun + 1, playing: true,
      });
      await stage(5);
      log('build', `Experimental: AI-written code simulation "${sim.title}" running in the sandbox`);
      await wait(300);
      set({ processing: null, busy: false });
    },

    setCodeParam(key, value) {
      set((s) => ({ codeParams: { ...s.codeParams, [key]: value } }));
    },

    failCode(message) {
      log('error', `Sandbox stopped the code simulation: ${message}`);
      get().notify('error', message);
    },

    closeCode() {
      set({ codeSim: null, codeParams: {}, samples: [] });
    },

    async init() {
      const key = api.loadUserKey();
      const server = await api.health();
      set({ serverHealth: server, userKeyMasked: key ? api.maskKey(key) : null, health: effectiveHealth(server, !!key) });
    },

    setUserKey(key, remember = false) {
      api.saveUserKey(key, remember);
      const server = get().serverHealth;
      set({ userKeyMasked: key ? api.maskKey(key) : null, health: server ? effectiveHealth(server, !!key) : null });
      log('build', key ? `Using your own Gemini key (${api.maskKey(key)})${remember ? ', remembered on this device' : ' for this tab'}` : 'Removed your Gemini key');
    },

    setKeyDialog(open) {
      set({ keyDialog: open });
    },

    async bringToLife() {
      const sketch = sketchRef.current;
      if (!sketch || get().busy) return;
      const mode = get().health?.aiAvailable ? 'gemini' : 'offline';
      set({ busy: true, unsupported: null, clarification: null, processing: { stage: 0, details: [], mode, source: 'sketch' } });

      const primitives: Primitive[] = sketch.primitives();
      const hasImage = primitives.some((p) => p.kind === 'image');
      setDetail(0, `${primitives.length} stroke${primitives.length === 1 ? '' : 's'}${hasImage ? ' + photo' : ''}`);
      if (!primitives.length) {
        await wait(MIN_STAGE_MS);
        return fail('The canvas is empty. Draw something, upload a photo, or load an example first.');
      }
      const input: api.SketchInput = { image: mode === 'gemini' ? sketch.exportPNG() : null, primitives, prompt: get().prompt.trim().slice(0, 500) };
      await wait(MIN_STAGE_MS);

      await stage(1);
      if (mode === 'gemini') {
        try {
          const analysis = await api.analyzeSketch(input);
          setDetail(1, `${analysis.objects.length} object${analysis.objects.length === 1 ? '' : 's'} recognized by Gemini`);
          return await finish(input, analysis, 'gemini', null);
        } catch (e) {
          get().notify('warn', `Gemini analysis failed (${(e as Error).message}). Falling back to the offline analyzer.`);
          set((s) => ({ processing: s.processing && { ...s.processing, mode: 'offline' } }));
        }
      }
      const off = analyzeOffline(primitives, input.prompt);
      setDetail(1, `${off.analysis.objects.length} object${off.analysis.objects.length === 1 ? '' : 's'} recognized offline`);
      await finish(input, off.analysis, 'offline', off.config);
    },

    async answerClarification(answer) {
      const c = get().clarification;
      if (!c) return;
      set({ clarification: null });
      const extra = answer?.trim() ?? '';
      if (c.mode === 'gemini') return finish(c.input, c.analysis, 'gemini', null, extra);
      // offline: the answer is treated as extra description and the analysis is re-run
      const off = analyzeOffline(c.input.primitives, [c.input.prompt, extra].filter(Boolean).join('. '));
      setDetail(1, `${off.analysis.objects.length} objects recognized offline`);
      return finish({ ...c.input, prompt: [c.input.prompt, extra].filter(Boolean).join('. ') }, off.analysis, 'offline', off.config, extra);
    },

    loadConfig(config, opts = {}) {
      set({ config, original: config, analysis: opts.analysis ?? null, playing: true, selected: null, unsupported: null, origin: opts.origin ?? 'sketch', codeSim: null });
      mount(config);
      if (opts.log) log('build', opts.log);
    },

    setParameter(key, value) {
      const { config, engine } = get();
      if (!config) return;
      const next = { ...config, parameters: { ...config.parameters, [key]: value } };
      set({ config: next });
      if (!engine?.setParameter(key, value)) mount(next);
    },

    updateObject(id, changes) {
      const { config, engine } = get();
      if (!config) return;
      const next = { ...config, objects: config.objects.map((o) => (o.id === id ? { ...o, ...changes } : o)) };
      set({ config: next });
      if (!engine?.updateObject(id, changes)) mount(next);
    },

    applyOps(ops, label, kind = 'modify') {
      const { config } = get();
      if (!config) return;
      const { config: applied, notes } = applyOperations(config, ops);
      const v = validateConfig(applied);
      if (!v.config) {
        get().notify('error', 'That change would make the simulation invalid: ' + v.errors[0]);
        return;
      }
      set({ config: v.config, playing: true });
      mount(v.config);
      log(kind, label + (notes.length ? ` (${notes.join('; ')})` : ''));
    },

    async modify(instruction) {
      const { config, selected, health } = get();
      if (!config || !instruction.trim() || get().busy) return;
      set({ busy: true });
      try {
        if (health?.aiAvailable) {
          try {
            const r = await api.modifySimulation(config, instruction, selected);
            set({ config: r.config, playing: true });
            mount(r.config);
            log('modify', `“${instruction}” → ${r.summary || `${r.operations.length} change(s)`} (Gemini)`);
            get().notify('success', r.summary || 'Simulation updated.');
            return;
          } catch (e) {
            get().notify('warn', `Gemini could not apply that (${(e as Error).message}). Trying the offline modifier.`);
          }
        }
        const r = modifyOffline(config, instruction, selected);
        if (!r) {
          get().notify('warn', health?.aiAvailable
            ? 'Could not apply that change.'
            : 'Demo mode understands instructions like “double gravity”, “make the ball heavier”, “add another planet”, “add a bulb”, “reduce friction”. Add a Gemini key for free-form edits.');
          return;
        }
        get().applyOps(r.operations, `“${instruction}” → ${r.summary} (offline)`);
        get().notify('success', r.summary);
      } finally {
        set({ busy: false });
      }
    },

    async ask(question) {
      const { config, health } = get();
      if (!config) return '';
      if (health?.aiAvailable) {
        try {
          return await api.explainSimulation(config, question);
        } catch (e) {
          get().notify('warn', `Gemini is unavailable (${(e as Error).message}); showing the built-in explanation.`);
        }
      }
      const preds = predictions(config).map((p) => `• ${p.label}: ${p.value}${p.formula ? ` (${p.formula})` : ''}`).join('\n');
      return `${config.explanation}\n\n${preds ? 'Current predictions:\n' + preds + '\n\n' : ''}(Demo mode answers with the built-in explanation. Add a Gemini key on the server for free-form answers.)`;
    },

    restart() {
      const { config } = get();
      if (config) mount(config);
      set({ playing: true });
    },

    resetToOriginal() {
      const { original } = get();
      if (!original) return;
      set({ config: original, playing: true });
      mount(original);
      log('info', 'Reset to the configuration generated from the drawing');
    },

    setPlaying: (playing) => set({ playing }),
    setSpeed: (speed) => set({ speed }),
    select(id) {
      const e = get().engine;
      if (e) e.selected = id;
      set({ selected: id, samples: [] });
      if (id) set({ tab: 'properties' });
    },
    pushSample: (s) => set((st) => ({ samples: st.samples.length >= 400 ? [...st.samples.slice(-399), s] : [...st.samples, s] })),
    setTab: (tab) => set({ tab }),
    setPrompt: (prompt) => set({ prompt }),
    notify: (kind, text) => set({ toast: { kind, text, id: Date.now() } }),
    dismissProcessing: () => set({ processing: null, busy: false, clarification: null }),
    closeUnsupported: () => set({ unsupported: null }),
    markSketchDirty: (sketchDirty) => set({ sketchDirty }),
  };
});
