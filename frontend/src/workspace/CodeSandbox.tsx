import { FlaskConical, Pause, Play, RotateCcw, ShieldCheck, TriangleAlert, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { parseSandboxMessage, SANDBOX_HTML } from '../lib/sandbox';
import { useStore } from '../store';

const SPEEDS = [0.25, 0.5, 1, 2, 4];
const WORLD = { width: 800, height: 600 };

/** Viewport for the experimental AI-written code mode (see lib/sandbox.ts). */
export default function CodeSandbox() {
  const { codeSim, codeParams, codeRun, playing, setPlaying, speed, setSpeed, pushSample, failCode, closeCode } = useStore();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [status, setStatus] = useState<'starting' | 'running' | 'stopped'>('starting');
  const [error, setError] = useState<string | null>(null);
  const [time, setTime] = useState(0);
  const [restarts, setRestarts] = useState(0);
  const latest = useRef({ codeParams, playing, speed });
  latest.current = { codeParams, playing, speed };

  const post = (m: Record<string, unknown>) => frameRef.current?.contentWindow?.postMessage(m, '*');

  // messages from our frame only
  useEffect(() => {
    setStatus('starting');
    setError(null);
    setTime(0);
    const onMessage = (ev: MessageEvent) => {
      if (!frameRef.current || ev.source !== frameRef.current.contentWindow) return;
      const m = parseSandboxMessage(ev.data);
      if (!m || !codeSim) return;
      if (m.type === 'loaded') {
        const { codeParams: params, playing: p, speed: s } = latest.current;
        post({ type: 'init', code: codeSim.code, params, width: WORLD.width, height: WORLD.height });
        post({ type: 'play', playing: p });
        post({ type: 'speed', speed: s });
      } else if (m.type === 'ready') setStatus('running');
      else if (m.type === 'readouts') {
        setTime(m.t);
        if (Object.keys(m.values).length) pushSample({ t: m.t, ...m.values });
      } else if (m.type === 'error') {
        setStatus('stopped');
        setError(m.message);
        failCode(m.message);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [codeSim, codeRun, restarts, pushSample, failCode]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { post({ type: 'params', params: codeParams }); }, [codeParams]);
  useEffect(() => { post({ type: 'play', playing }); }, [playing]);
  useEffect(() => { post({ type: 'speed', speed }); }, [speed]);

  if (!codeSim) return null;

  const restart = () => {
    useStore.setState({ samples: [] });
    if (status === 'stopped') setRestarts((n) => n + 1); // reload the frame after a crash
    else post({ type: 'restart' });
    setTime(0);
  };

  return (
    <section className="panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-ink-950">
      <header className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-full bg-amber-400 shadow-[0_0_8px_#fbbf24]" />
          <h2 className="truncate text-sm font-semibold text-slate-200">{codeSim.title}</h2>
          <span className="chip shrink-0 border-amber-400/30 text-amber-200" title="Written as code by the AI and run in an isolated sandbox. Not checked like the data-based simulations.">
            <FlaskConical size={12} /> Experimental · AI-written code
          </span>
        </div>
        <span className="font-mono text-xs text-slate-500">t = {time.toFixed(1)} s</span>
      </header>

      <div className="relative min-h-0 flex-1">
        <iframe
          key={`${codeRun}-${restarts}`}
          ref={frameRef}
          title="Sandboxed AI-written simulation"
          sandbox="allow-scripts"
          referrerPolicy="no-referrer"
          allow=""
          srcDoc={SANDBOX_HTML}
          className="absolute inset-0 h-full w-full border-0"
        />
        {status === 'starting' && !error && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-slate-500">Starting the sandbox…</div>
        )}
        {error && (
          <div className="absolute inset-0 flex items-center justify-center bg-ink-950/85 p-6">
            <div className="max-w-md rounded-xl border border-rose-400/30 bg-ink-900 p-4 text-sm">
              <p className="mb-2 flex items-center gap-2 font-semibold text-rose-200"><TriangleAlert size={16} /> The sandbox stopped this simulation</p>
              <p className="text-slate-300">{error}</p>
              <p className="mt-2 text-xs text-slate-500">AI-written code can be wrong. Nothing outside the sandbox was affected.</p>
              <div className="mt-3 flex gap-2">
                <button className="btn-outline text-xs" onClick={restart}>Run again</button>
                <button className="btn-ghost text-xs" onClick={closeCode}>Close</button>
              </div>
            </div>
          </div>
        )}
      </div>

      <footer className="flex flex-wrap items-center gap-1.5 border-t border-white/[0.06] p-2">
        <button className="icon-btn" title={playing ? 'Pause' : 'Play'} onClick={() => setPlaying(!playing)} disabled={status === 'stopped'}>
          {playing ? <Pause size={17} /> : <Play size={17} />}
        </button>
        <button className="icon-btn" title="Restart from the start" onClick={restart}><RotateCcw size={17} /></button>
        <div className="ml-1 flex gap-0.5">
          {SPEEDS.map((s) => (
            <button key={s} className={`rounded-md px-2 py-1 font-mono text-[11px] ${speed === s ? 'bg-violet-500/25 text-violet-100' : 'text-slate-400 hover:text-slate-200'}`} onClick={() => setSpeed(s)}>{s}×</button>
          ))}
        </div>
        <span className="ml-auto hidden items-center gap-1.5 text-[11px] text-slate-500 sm:flex"><ShieldCheck size={13} className="text-emerald-400" /> Isolated sandbox · no network · watchdog</span>
        <button className="btn-ghost px-2 text-xs" onClick={closeCode} title="Close the experimental simulation"><X size={14} /> Close</button>
      </footer>
    </section>
  );
}
