import { Loader2, Maximize2, Minimize2, Pause, Play, RotateCcw, Send, Sparkles, TriangleAlert, Undo2, Wand2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { PALETTE } from '../lib/sim/engine';
import { useStore } from '../store';

const SPEEDS = [0.25, 0.5, 1, 2, 4];

const SUGGESTIONS: Record<string, string[]> = {
  physics: ['Make gravity twice as strong', 'Make the ball heavier', 'Reduce friction', 'Set gravity to the Moon'],
  orbital: ['Add another planet', 'Make gravity twice as strong', 'Add a moon to Mars', 'Make orbits faster'],
  circuit: ['Connect another light bulb', 'Add a resistor', 'Set the battery to 12 V', 'Open the switch'],
  mechanical: ['Make the motor faster', 'Add another gear', 'Reverse the motor'],
  ecosystem: ['Simulate a drought', 'Double the rabbits', 'Remove the fox'],
};

function useFit(canvas: HTMLCanvasElement | null, world: { width: number; height: number } | undefined) {
  const r = canvas?.getBoundingClientRect();
  if (!r || !world) return { k: 1, ox: 0, oy: 0 };
  const k = Math.min(r.width / world.width, r.height / world.height);
  return { k, ox: (r.width - world.width * k) / 2, oy: (r.height - world.height * k) / 2 };
}

export default function SimViewport() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [time, setTime] = useState(0);
  const [instruction, setInstruction] = useState('');
  const [cursor, setCursor] = useState('default');
  const { engine, engineKey, playing, setPlaying, speed, setSpeed, restart, resetToOriginal, config, original, modify, busy, select, health, origin } = useStore();

  // render + simulation loop
  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    let raf = 0;
    let last = performance.now();
    let lastSample = -1;
    let lastUi = 0;
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const st = useStore.getState();
      const eng = st.engine;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;

      const dpr = window.devicePixelRatio || 1;
      const r = canvas.getBoundingClientRect();
      const W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#08090d';
      ctx.fillRect(0, 0, W, H);
      if (!eng) return;

      if (st.playing) {
        eng.running = true;
        try {
          eng.step(dt * st.speed);
        } catch (e) {
          console.error(e);
          st.setPlaying(false);
          st.notify('error', 'The simulation hit a numerical problem and was paused. Try Restart or adjust the parameters.');
        }
        if (eng.time - lastSample >= 0.1 || eng.time < lastSample) {
          lastSample = eng.time;
          st.pushSample(eng.sample());
        }
      } else {
        eng.running = false;
      }
      const { k, ox, oy } = useFit(canvas, eng.world);
      ctx.setTransform(k * dpr, 0, 0, k * dpr, ox * dpr, oy * dpr);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, eng.world.width, eng.world.height);
      ctx.clip();
      eng.draw(ctx);
      ctx.restore();
      ctx.strokeStyle = PALETTE.gridStrong;
      ctx.lineWidth = 1 / k;
      ctx.strokeRect(0, 0, eng.world.width, eng.world.height);

      if (now - lastUi > 250) {
        lastUi = now;
        setTime(eng.time);
        setWarnings(eng.warnings());
      }
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  useEffect(() => {
    const onFs = () => setFullscreen(document.fullscreenElement === wrapRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"], canvas.upper-canvas')) return;
      if (e.code === 'Space' && useStore.getState().engine) {
        e.preventDefault();
        useStore.getState().setPlaying(!useStore.getState().playing);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const toWorld = (e: React.PointerEvent) => {
    const canvas = canvasRef.current!;
    const r = canvas.getBoundingClientRect();
    const { k, ox, oy } = useFit(canvas, engine?.world);
    return { x: (e.clientX - r.left - ox) / k, y: (e.clientY - r.top - oy) / k };
  };

  const toggleFs = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void wrapRef.current?.requestFullscreen?.();
  };

  const submit = (text: string) => {
    if (!text.trim()) return;
    void modify(text).then(() => setInstruction(''));
  };

  const sourceBadge = config?.source === 'gemini' ? 'Gemini' : config?.source === 'offline' ? (origin === 'text' ? 'Offline text parser' : 'Offline analyzer') : config?.source === 'example' ? 'Curated example' : config?.source === 'shared' ? 'Shared link' : null;

  return (
    <section ref={wrapRef} className="panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-ink-950">
      <header className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="h-2 w-2 shrink-0 rounded-full bg-cyan-400 shadow-[0_0_8px_#22d3ee]" />
          <h2 className="truncate text-sm font-semibold text-slate-200">{config?.title ?? 'Simulation'}</h2>
          {sourceBadge && <span className="chip hidden shrink-0 sm:inline-flex">{sourceBadge}</span>}
          {config && config.fidelity !== 'precise' && <span className="chip hidden shrink-0 border-cyan-400/20 text-cyan-200 md:inline-flex" title="This is a simplified model for learning, not an engineering-grade simulation.">{config.fidelity === 'educational' ? 'Educational model' : 'Approximate model'}</span>}
        </div>
        <span className="font-mono text-xs text-slate-500">t = {time.toFixed(1)} s</span>
      </header>

      <div className="relative min-h-0 flex-1">
        <canvas
          key="sim"
          ref={canvasRef}
          className="absolute inset-0 h-full w-full touch-none"
          style={{ cursor }}
          aria-label="Simulation viewport"
          onPointerDown={(e) => {
            if (!engine) return;
            try { (e.target as HTMLElement).setPointerCapture(e.pointerId); } catch { /* synthetic events */ }
            const id = engine.pointerDown(toWorld(e));
            select(id);
            if (id) setCursor('grabbing');
          }}
          onPointerMove={(e) => {
            if (!engine) return;
            const p = toWorld(e);
            engine.pointerMove(p);
            if (cursor !== 'grabbing') setCursor(engine.hitTest(p) ? 'grab' : 'default');
          }}
          onPointerUp={(e) => {
            engine?.pointerUp(toWorld(e));
            setCursor('default');
          }}
          onPointerCancel={(e) => { engine?.pointerUp(toWorld(e)); setCursor('default'); }}
        />
        {!engine && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 p-8 text-center">
            <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600/30 to-cyan-500/20 ring-1 ring-white/10">
              <Sparkles className="text-violet-300" />
            </div>
            <p className="text-base font-medium text-slate-300">Your simulation will appear here</p>
            <p className="max-w-sm text-sm text-slate-500">Draw on the left and press <b className="text-slate-300">Bring to Life</b>, or open an example from the top bar.</p>
          </div>
        )}
        {warnings.length > 0 && (
          <div className="absolute left-3 top-3 flex max-w-[70%] flex-col gap-1.5">
            {warnings.slice(0, 3).map((w) => (
              <div key={w} className="flex items-start gap-2 rounded-lg border border-amber-400/30 bg-amber-950/70 px-2.5 py-1.5 text-xs text-amber-100 backdrop-blur">
                <TriangleAlert size={14} className="mt-0.5 shrink-0" /> {w}
              </div>
            ))}
          </div>
        )}
        {engine && <p className="pointer-events-none absolute bottom-2 right-3 text-[11px] text-slate-600">Drag objects · click to inspect · Space to pause</p>}
      </div>

      {/* playback */}
      <div className="flex flex-wrap items-center gap-1 border-t border-white/[0.06] px-2 py-1.5">
        <button className="icon-btn" title={playing ? 'Pause (Space)' : 'Play (Space)'} disabled={!engine} onClick={() => setPlaying(!playing)}>
          {playing ? <Pause size={18} /> : <Play size={18} />}
        </button>
        <button className="icon-btn" title="Restart from the start" disabled={!engine} onClick={restart}><RotateCcw size={17} /></button>
        <button className="icon-btn" title="Undo all edits (back to the generated configuration)" disabled={!original || original === config} onClick={resetToOriginal}><Undo2 size={17} /></button>
        <div className="ml-1 flex items-center rounded-lg bg-white/[0.04] p-0.5" role="group" aria-label="Playback speed">
          {SPEEDS.map((s) => (
            <button key={s} className={`rounded-md px-2 py-1 font-mono text-[11px] ${speed === s ? 'bg-violet-500/30 text-white' : 'text-slate-400 hover:text-white'}`} onClick={() => setSpeed(s)}>
              {s}×
            </button>
          ))}
        </div>
        <div className="flex-1" />
        <button className="icon-btn" title={fullscreen ? 'Exit fullscreen' : 'Fullscreen'} onClick={toggleFs}>{fullscreen ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button>
      </div>

      {/* modify with AI */}
      {config && (
        <div className="border-t border-white/[0.06] p-2.5">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); submit(instruction); }}>
            <div className="relative flex-1">
              <Wand2 size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-violet-300" />
              <input className="input pl-9" value={instruction} maxLength={300} onChange={(e) => setInstruction(e.target.value)} placeholder={health?.aiAvailable ? 'Modify with AI — “add a second pendulum”, “make it bouncier”…' : 'Modify (demo mode) — try a suggestion below'} aria-label="Modify the simulation" />
            </div>
            <button className="btn-outline shrink-0" disabled={busy || !instruction.trim()}>{busy ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />} Apply</button>
          </form>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {(SUGGESTIONS[config.simulationType] ?? []).map((s) => (
              <button key={s} className="chip hover:border-violet-400/40 hover:text-white" disabled={busy} onClick={() => submit(s)}>{s}</button>
            ))}
          </div>
        </div>
      )}
      <span className="hidden">{engineKey}</span>
    </section>
  );
}
