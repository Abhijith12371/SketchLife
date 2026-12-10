import { BookOpen, Brain, ChartLine, FlaskConical, Lightbulb, Loader2, MessageCircleQuestion, SlidersHorizontal, TriangleAlert } from 'lucide-react';
import { useMemo, useState, type ReactNode } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { predictions } from '../lib/knowledge';
import { param, type SimObject } from '../lib/schema';
import { controlsFor, objectControls, type ObjectControl } from '../lib/sim';
import { useStore, type Tab } from '../store';

const TABS: { id: Tab; label: string; icon: ReactNode }[] = [
  { id: 'properties', label: 'Properties', icon: <SlidersHorizontal size={15} /> },
  { id: 'ai', label: 'AI', icon: <Brain size={15} /> },
  { id: 'learn', label: 'Learn', icon: <BookOpen size={15} /> },
  { id: 'charts', label: 'Charts', icon: <ChartLine size={15} /> },
];

export default function Sidebar() {
  const { tab, setTab, config, codeSim } = useStore();
  if (codeSim) return <CodePanel />;
  return (
    <aside className="panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <nav className="flex shrink-0 gap-1 border-b border-white/[0.06] p-1.5" role="tablist">
        {TABS.map((t) => (
          <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
            className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium transition ${tab === t.id ? 'bg-white/[0.08] text-white' : 'text-slate-400 hover:text-white'}`}>
            {t.icon}{t.label}
          </button>
        ))}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {!config ? (
          <p className="mt-10 text-center text-sm text-slate-500">Bring a drawing to life to see its properties, the AI's reasoning, the science behind it and live charts.</p>
        ) : tab === 'properties' ? <Properties /> : tab === 'ai' ? <AiPanel /> : tab === 'learn' ? <Learn /> : <Charts />}
      </div>
    </aside>
  );
}

/* ------------------------------------------------------------ helpers */

function Section({ title, children, icon }: { title: string; children: ReactNode; icon?: ReactNode }) {
  return (
    <section className="mb-5">
      <h3 className="label mb-2 flex items-center gap-1.5">{icon}{title}</h3>
      {children}
    </section>
  );
}

function Slider({ label, value, min, max, step, unit, onChange, hint }: { label: string; value: number; min: number; max: number; step: number; unit?: string; hint?: string; onChange(v: number): void }) {
  const fill = `${((Math.min(max, Math.max(min, value)) - min) / (max - min)) * 100}%`;
  return (
    <label className="mb-3 block">
      <div className="mb-1.5 flex items-center justify-between text-xs">
        <span className="text-slate-300">{label}</span>
        <span className="flex items-center gap-1">
          <input
            type="number"
            className="w-16 rounded-md border border-white/10 bg-ink-950 px-1.5 py-0.5 text-right font-mono text-[11px] text-slate-200 outline-none focus:border-violet-400/50"
            value={Number(value.toFixed(4))}
            step={step}
            onChange={(e) => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v))); }}
          />
          {unit && <span className="w-9 text-[11px] text-slate-500">{unit}</span>}
        </span>
      </div>
      <input type="range" className="w-full" min={min} max={max} step={step} value={value} style={{ ['--fill' as string]: fill }} onChange={(e) => onChange(parseFloat(e.target.value))} />
      {hint && <p className="mt-1 text-[11px] text-slate-500">{hint}</p>}
    </label>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange(v: boolean): void }) {
  return (
    <button className="mb-2 flex w-full items-center justify-between text-xs text-slate-300" onClick={() => onChange(!value)} role="switch" aria-checked={value}>
      {label}
      <span className={`relative h-5 w-9 rounded-full transition ${value ? 'bg-violet-500' : 'bg-ink-600'}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${value ? 'left-[18px]' : 'left-0.5'}`} />
      </span>
    </button>
  );
}

const TYPE_ICON: Record<string, string> = {
  circle: '●', box: '■', polygon: '⬟', anchor: '⊥', ground: '▁', ramp: '◢', wall: '▌', star: '☀', planet: '◉', moon: '◌',
  battery: '⊣⊢', bulb: '💡', resistor: '⏛', switch: '⏻', gear: '⚙', pulley: '◎', species: '🌿',
};

/* ------------------------------------------------------------ properties */

function Properties() {
  const { config, setParameter, selected, select, updateObject, engine } = useStore();
  if (!config) return null;
  const controls = controlsFor(config);
  const obj = config.objects.find((o) => o.id === selected);
  const readouts = engine?.readouts().find((r) => r.id === selected);

  return (
    <>
      <Section title="World">
        {controls.sliders.map((c) => (
          <Slider key={c.key} label={c.label} min={c.min} max={c.max} step={c.step} unit={c.unit} hint={c.hint} value={param(config, c.key, c.fallback)} onChange={(v) => setParameter(c.key, v)} />
        ))}
        {controls.toggles.map((t) => (
          <Toggle key={t.key} label={t.label} value={(config.parameters[t.key] as boolean | undefined) ?? t.fallback} onChange={(v) => setParameter(t.key, v)} />
        ))}
      </Section>

      {config.simulationType !== 'custom' && (
        <>
      <Section title={`Objects (${config.objects.length})`}>
        <div className="flex flex-wrap gap-1.5">
          {config.objects.map((o) => (
            <button key={o.id} onClick={() => select(o.id === selected ? null : o.id)}
              className={`chip ${o.id === selected ? 'border-violet-400/60 bg-violet-500/20 text-white' : 'hover:text-white'}`}>
              <span className="text-[10px] opacity-70">{TYPE_ICON[o.type] ?? '•'}</span>{o.label || o.id}
            </button>
          ))}
        </div>
      </Section>
        </>
      )}

      {obj ? (
        <Section title={`${obj.label || obj.id} · ${obj.type}`}>
          <ObjectEditor obj={obj} controls={objectControls(config.simulationType, obj)} onChange={(c) => updateObject(obj.id, c)} />
          {readouts && (
            <div className="mt-2 grid grid-cols-2 gap-1.5">
              {readouts.values.map((v) => (
                <div key={v.name} className="rounded-lg bg-white/[0.03] px-2 py-1.5">
                  <div className="text-[10px] text-slate-500">{v.name}</div>
                  <div className="font-mono text-xs text-cyan-200">{v.value}</div>
                </div>
              ))}
            </div>
          )}
        </Section>
      ) : (
        <p className="text-xs text-slate-500">{config.simulationType === 'custom'
          ? 'This is a general formula-based model: change the sliders above, see its formulas in Learn and live values in Charts.'
          : 'Click an object in the simulation or above to edit it.'}</p>
      )}
    </>
  );
}

function ObjectEditor({ obj, controls, onChange }: { obj: SimObject; controls: ObjectControl[]; onChange(c: Partial<SimObject>): void }) {
  if (!controls.length) return <p className="mb-2 text-xs text-slate-500">This object is fixed; drag the objects attached to it instead.</p>;
  return (
    <>
      {controls.map((c) => {
        if (c.kind === 'boolean') return <Toggle key={c.key} label={c.label} value={obj[c.key] !== false} onChange={(v) => onChange({ [c.key]: v })} />;
        if (c.kind === 'velocity') {
          const v = obj.velocity ?? { x: 0, y: 0 };
          return (
            <div key={c.key}>
              <Slider label="Launch velocity → (x)" min={c.min} max={c.max} step={c.step} unit={c.unit} value={v.x} onChange={(x) => onChange({ velocity: { x, y: v.y } })} />
              <Slider label="Launch velocity ↑ (up)" min={c.min} max={c.max} step={c.step} unit={c.unit} value={-v.y} onChange={(y) => onChange({ velocity: { x: v.x, y: -y } })} hint="Applied when the simulation restarts." />
            </div>
          );
        }
        const val = (obj[c.key] as number | undefined) ?? (c.key === 'mass' ? 1 : c.key === 'restitution' ? 0.3 : c.key === 'friction' ? 0.3 : 0);
        return <Slider key={c.key} label={c.label} min={c.min} max={c.max} step={c.step} unit={c.unit} value={val} onChange={(v) => onChange({ [c.key]: v })} />;
      })}
    </>
  );
}

/* ------------------------------------------------------------ AI panel */

function AiPanel() {
  const { config, analysis, log, ask, health, origin } = useStore();
  const [q, setQ] = useState('');
  const [answer, setAnswer] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  if (!config) return null;
  const conf = Math.round((analysis?.confidence ?? config.confidence) * 100);
  const fromText = origin === 'text';
  const source = { gemini: `Gemini (${health?.model ?? 'model'})${fromText ? ' · from your description' : ''}`, offline: fromText ? 'Offline text parser (demo mode)' : 'Offline geometric analyzer (demo mode)', example: 'Curated example configuration', shared: 'Shared link' }[config.source ?? 'offline'];

  return (
    <>
      <Section title="Interpretation" icon={<Brain size={12} />}>
        {analysis?.summary && <p className="mb-2 text-sm text-slate-300">{analysis.summary}</p>}
        <p className="text-sm text-slate-400">{config.description}</p>
        <div className="mt-3 flex items-center gap-2 text-xs">
          <span className="text-slate-500">Confidence</span>
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink-600">
            <div className={`h-full rounded-full ${conf >= 70 ? 'bg-emerald-400' : conf >= 45 ? 'bg-amber-400' : 'bg-rose-400'}`} style={{ width: `${conf}%` }} />
          </div>
          <span className="font-mono text-slate-300">{conf}%</span>
        </div>
        <p className="mt-2 text-[11px] text-slate-500">Source: {source}</p>
      </Section>

      {analysis && analysis.annotations.length > 0 && (
        <Section title={fromText ? 'Read from your description' : 'Read from labels'}>
          <ul className="space-y-1 text-xs text-slate-300">{analysis.annotations.map((a, i) => <li key={i} className="rounded-lg bg-violet-500/[0.07] px-2.5 py-1.5">{a.replace(/^Read /, '')}</li>)}</ul>
        </Section>
      )}

      <Section title="Recognized objects">
        {config.recognized.length ? (
          <ul className="space-y-1">
            {config.recognized.map((r, i) => (
              <li key={i} className="flex items-center justify-between rounded-lg bg-white/[0.03] px-2.5 py-1.5 text-xs">
                <span className="text-slate-200">{r.label}</span>
                <span className="flex items-center gap-2 text-slate-500">{r.kind}<span className="font-mono text-[10px]">{Math.round(r.confidence * 100)}%</span></span>
              </li>
            ))}
          </ul>
        ) : <p className="text-xs text-slate-500">No object list was reported.</p>}
      </Section>

      {config.assumptions.length > 0 && (
        <Section title="Assumptions">
          <ul className="list-disc space-y-1 pl-4 text-xs text-slate-400">{config.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>
        </Section>
      )}
      {config.ambiguities.length > 0 && (
        <Section title="Ambiguities" icon={<TriangleAlert size={12} className="text-amber-300" />}>
          <ul className="list-disc space-y-1 pl-4 text-xs text-amber-100/80">{config.ambiguities.map((a, i) => <li key={i}>{a}</li>)}</ul>
        </Section>
      )}

      <Section title="Ask about this simulation" icon={<MessageCircleQuestion size={12} />}>
        <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (!q.trim()) return; setAsking(true); setAnswer(await ask(q)); setAsking(false); }}>
          <input className="input text-xs" value={q} maxLength={300} onChange={(e) => setQ(e.target.value)} placeholder="Why does it slow down?" />
          <button className="btn-outline px-3" disabled={asking}>{asking ? <Loader2 size={14} className="animate-spin" /> : 'Ask'}</button>
        </form>
        {answer && <p className="mt-2 whitespace-pre-wrap rounded-lg bg-white/[0.03] p-2.5 text-xs leading-relaxed text-slate-300">{answer}</p>}
      </Section>

      <Section title="Activity">
        <ul className="space-y-1.5">
          {log.slice(0, 12).map((l) => (
            <li key={l.at + l.text} className={`text-[11px] ${l.kind === 'error' ? 'text-rose-300' : 'text-slate-400'}`}>
              <span className="font-mono text-slate-600">{new Date(l.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span> {l.text}
            </li>
          ))}
        </ul>
      </Section>
    </>
  );
}

/* ------------------------------------------------------------ learn */

function Learn() {
  const { config, applyOps } = useStore();
  const preds = useMemo(() => (config ? predictions(config) : []), [config]);
  if (!config) return null;
  return (
    <>
      <Section title="What's happening" icon={<Lightbulb size={12} />}>
        <p className="text-sm leading-relaxed text-slate-300">{config.explanation}</p>
        <p className="mt-2 rounded-lg border border-cyan-400/15 bg-cyan-500/5 px-2.5 py-2 text-[11px] text-cyan-100/80">
          {config.fidelity === 'precise'
            ? 'Numerically accurate for the idealized model shown.'
            : 'Simplified educational model: real-world effects such as air drag, wire resistance or non-ideal parts are ignored unless stated.'}
        </p>
      </Section>

      {preds.length > 0 && (
        <Section title="Live predictions">
          <div className="space-y-1.5">
            {preds.map((p) => (
              <div key={p.label} className="rounded-lg bg-white/[0.03] px-2.5 py-1.5">
                <div className="flex items-baseline justify-between gap-2 text-xs"><span className="text-slate-400">{p.label}</span><span className="font-mono text-cyan-200">{p.value}</span></div>
                {p.formula && <div className="mt-0.5 font-mono text-[10px] text-slate-500">{p.formula}</div>}
              </div>
            ))}
          </div>
        </Section>
      )}

      <Section title="Principles" icon={<BookOpen size={12} />}>
        <div className="space-y-2">
          {config.principles.map((p) => (
            <div key={p.name} className="rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
              <div className="text-sm font-medium text-white">{p.name}</div>
              {p.formula && <div className="my-1.5 font-mono text-sm text-violet-200">{p.formula}</div>}
              <p className="text-xs text-slate-400">{p.description}</p>
            </div>
          ))}
        </div>
      </Section>

      {config.whatIf.length > 0 && (
        <Section title="What if…?" icon={<FlaskConical size={12} />}>
          <div className="space-y-2">
            {config.whatIf.map((w) => (
              <button key={w.question} onClick={() => applyOps(w.operations, `What if: ${w.question}`, 'whatif')}
                className="group block w-full rounded-xl border border-violet-400/20 bg-violet-500/5 p-3 text-left transition hover:border-violet-400/50 hover:bg-violet-500/10">
                <div className="text-sm text-violet-100">{w.question}</div>
                <div className="mt-1 text-xs text-slate-400"><span className="text-slate-500">Prediction:</span> {w.prediction}</div>
                <div className="mt-1.5 text-[11px] text-violet-300 opacity-0 transition group-hover:opacity-100">Click to try it →</div>
              </button>
            ))}
          </div>
        </Section>
      )}

      {config.suggestedExperiments.length > 0 && (
        <Section title="Try this">
          <ul className="list-disc space-y-1 pl-4 text-xs text-slate-400">{config.suggestedExperiments.map((s) => <li key={s}>{s}</li>)}</ul>
        </Section>
      )}
    </>
  );
}

/* ------------------------------------------------------------ charts */

function Charts() {
  const { engine, samples, selected, engineKey } = useStore();
  const series = useMemo(() => engine?.series() ?? [], [engine, selected, engineKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const groups = useMemo(() => {
    const byUnit = new Map<string, typeof series>();
    for (const s of series) byUnit.set(s.unit, [...(byUnit.get(s.unit) ?? []), s]);
    return [...byUnit.entries()];
  }, [series]);
  if (!engine) return null;
  if (!series.length) return <p className="text-xs text-slate-500">Select an object to chart its motion.</p>;
  const data = samples.map((s) => ({ ...s, t: Number(s.t.toFixed(2)) }));
  return (
    <>
      {groups.map(([unit, ss]) => (
        <Section key={unit} title={`${ss.map((s) => s.label).join(' · ')} ${unit ? `(${unit})` : ''}`}>
          <div className="h-44 rounded-xl bg-white/[0.02] p-1">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={data} margin={{ top: 6, right: 8, bottom: 0, left: -18 }}>
                <CartesianGrid stroke="rgba(148,163,184,0.08)" vertical={false} />
                <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} tick={{ fill: '#64748b', fontSize: 10 }} tickFormatter={(v: number) => `${v.toFixed(0)}s`} stroke="#334155" />
                <YAxis tick={{ fill: '#64748b', fontSize: 10 }} stroke="#334155" width={52} tickFormatter={(v: number) => (Math.abs(v) >= 1000 ? `${(v / 1000).toFixed(1)}k` : Number(v.toFixed(2)).toString())} />
                <Tooltip contentStyle={{ background: '#12131a', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 10, fontSize: 11 }} labelFormatter={(v) => `t = ${v} s`} formatter={(v) => (typeof v === 'number' ? v.toFixed(3) : String(v))} />
                {ss.length > 1 && <Legend wrapperStyle={{ fontSize: 10 }} />}
                {ss.map((s) => <Line key={s.key} dataKey={s.key} name={s.label} stroke={s.color} dot={false} strokeWidth={1.8} isAnimationActive={false} />)}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Section>
      ))}
      <p className="text-[11px] text-slate-500">Motion charts follow the selected object (or the first moving one). Sampled 10× per simulated second; restarting or editing clears the history.</p>
    </>
  );
}

/* ------------------------------------------------------------ experimental code mode */

const CODE_COLORS = ['#22d3ee', '#a78bfa', '#fbbf24', '#34d399', '#fb7185', '#60a5fa'];

function CodePanel() {
  const { codeSim, codeParams, setCodeParam, samples } = useStore();
  const keys = useMemo(() => {
    const set = new Set<string>();
    for (const s of samples.slice(-5)) for (const k of Object.keys(s)) if (k !== 't') set.add(k);
    return [...set].slice(0, 6);
  }, [samples]);
  if (!codeSim) return null;
  const data = samples.map((s) => ({ ...s, t: Number(s.t.toFixed(2)) }));
  return (
    <aside className="panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <div className="mb-4 rounded-xl border border-amber-400/25 bg-amber-400/[0.06] p-3 text-xs text-amber-100/90">
          <p className="mb-1 font-semibold text-amber-200">Experimental: AI-written code</p>
          The AI wrote this simulation as code because no built-in model could describe it. It runs in an isolated sandbox with no network access and no access to this app, and is stopped if it misbehaves. It is <strong>not</strong> checked like the other simulations, so its science may be wrong, and it can't be saved or shared.
        </div>
        {codeSim.controls.length > 0 && (
          <Section title="Controls">
            {codeSim.controls.map((c) => (
              <Slider key={c.key} label={c.label ?? c.key} value={codeParams[c.key] ?? c.value} min={c.min} max={c.max} step={c.step ?? Math.max((c.max - c.min) / 200, 1e-6)} unit={c.unit} onChange={(v) => setCodeParam(c.key, v)} />
            ))}
          </Section>
        )}
        <Section title="About this simulation" icon={<BookOpen size={12} />}>
          {codeSim.description && <p className="mb-2 text-sm text-slate-300">{codeSim.description}</p>}
          {codeSim.explanation && <p className="text-sm text-slate-400">{codeSim.explanation}</p>}
        </Section>
        {codeSim.assumptions.length > 0 && (
          <Section title="Assumptions">
            <ul className="list-disc space-y-1 pl-4 text-xs text-slate-400">{codeSim.assumptions.map((a, i) => <li key={i}>{a}</li>)}</ul>
          </Section>
        )}
        {keys.length > 0 && (
          <Section title="Live values">
            {keys.map((k, i) => (
              <div key={k} className="mb-2">
                <p className="mb-1 text-[11px] text-slate-400">{k}: <span className="font-mono text-slate-200">{Number(samples[samples.length - 1]?.[k] ?? 0).toFixed(2)}</span></p>
                <div className="h-24 rounded-xl bg-white/[0.02] p-1">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data} margin={{ top: 4, right: 6, bottom: 0, left: -18 }}>
                      <CartesianGrid stroke="rgba(148,163,184,0.08)" vertical={false} />
                      <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} tick={{ fill: '#64748b', fontSize: 9 }} tickFormatter={(v: number) => `${v.toFixed(0)}s`} stroke="#334155" />
                      <YAxis tick={{ fill: '#64748b', fontSize: 9 }} stroke="#334155" width={48} />
                      <Line dataKey={k} stroke={CODE_COLORS[i % CODE_COLORS.length]} dot={false} strokeWidth={1.6} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            ))}
          </Section>
        )}
        <details className="mt-2 text-xs text-slate-500">
          <summary className="cursor-pointer select-none hover:text-slate-300">Show the code the AI wrote ({codeSim.code.length.toLocaleString()} characters)</summary>
          <pre className="mt-2 max-h-80 overflow-auto rounded-lg bg-black/40 p-3 font-mono text-[11px] leading-relaxed text-slate-300">{codeSim.code}</pre>
        </details>
      </div>
    </aside>
  );
}
