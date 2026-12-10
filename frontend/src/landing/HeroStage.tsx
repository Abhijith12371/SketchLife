import { useEffect, useRef, useState } from 'react';
import { Play, Pause, RotateCcw, ArrowUpRight, MoveHorizontal } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import SketchThumb from '../components/SketchThumb';
import { exampleById } from '../lib/examples';
import { createEngine } from '../lib/sim';
import type { SimEngine } from '../lib/sim/engine';

const HERO_DEMOS = [
  { id: 'pendulum', hint: 'Drag the bob' },
  { id: 'solar-system', hint: 'Drag a planet' },
  { id: 'series-circuit', hint: 'Click the switch' },
  { id: 'gear-train', hint: 'Meshed gear ratios' },
] as const;

type HeroDemoId = (typeof HERO_DEMOS)[number]['id'];

function InteractiveMiniSim({
  exampleId,
  paused,
  resetSignal,
}: {
  exampleId: string;
  paused: boolean;
  resetSignal: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<SimEngine | null>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    const ex = exampleById(exampleId);
    const canvas = canvasRef.current;
    if (!ex || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const engine = createEngine(ex.config);
    if (!engine) return;
    engine.running = true;
    engineRef.current = engine;

    let raf = 0;
    let last = performance.now();
    let visible = true;
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
    });
    io.observe(canvas);

    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!visible) return;
      if (!pausedRef.current) engine.step(dt);

      const dpr = window.devicePixelRatio || 1;
      const r = canvas.getBoundingClientRect();
      const W = Math.round(r.width * dpr);
      const H = Math.round(r.height * dpr);
      if (W > 0 && H > 0 && (canvas.width !== W || canvas.height !== H)) {
        canvas.width = W;
        canvas.height = H;
      }
      if (W === 0 || H === 0) return;

      const k = Math.min(r.width / engine.world.width, r.height / engine.world.height);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#0b0c11';
      ctx.fillRect(0, 0, W, H);
      ctx.setTransform(
        k * dpr,
        0,
        0,
        k * dpr,
        ((r.width - engine.world.width * k) / 2) * dpr,
        ((r.height - engine.world.height * k) / 2) * dpr,
      );
      engine.draw(ctx);
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      engine.dispose();
      engineRef.current = null;
    };
  }, [exampleId, resetSignal]);

  const toWorld = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const engine = engineRef.current;
    if (!canvas || !engine) return { x: 0, y: 0 };
    const r = canvas.getBoundingClientRect();
    const k = Math.min(r.width / engine.world.width, r.height / engine.world.height);
    const ox = (r.width - engine.world.width * k) / 2;
    const oy = (r.height - engine.world.height * k) / 2;
    return {
      x: (e.clientX - r.left - ox) / k,
      y: (e.clientY - r.top - oy) / k,
    };
  };

  return (
    <canvas
      ref={canvasRef}
      className="h-full w-full cursor-grab active:cursor-grabbing touch-none"
      onPointerDown={(e) => {
        const engine = engineRef.current;
        if (!engine) return;
        const hit = engine.pointerDown(toWorld(e));
        if (hit) e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => engineRef.current?.pointerMove(toWorld(e))}
      onPointerUp={() => engineRef.current?.pointerUp({ x: 0, y: 0 })}
      onPointerCancel={() => engineRef.current?.pointerUp({ x: 0, y: 0 })}
    />
  );
}

export default function HeroStage() {
  const [pos, setPos] = useState(42);
  const [demo, setDemo] = useState<HeroDemoId>('pendulum');
  const [paused, setPaused] = useState(false);
  const [resetSignal, setResetSignal] = useState(0);
  const [draggingDivider, setDraggingDivider] = useState(false);
  const nav = useNavigate();

  const currentMeta = HERO_DEMOS.find((d) => d.id === demo)!;
  const ex = exampleById(demo)!;

  const moveDivider = (clientX: number, rect: DOMRect) => {
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setPos(Math.min(96, Math.max(4, pct)));
  };

  return (
    <div className="space-y-3">
      {/* Main interactive stage */}
      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl border border-white/12 bg-ink-950 shadow-2xl shadow-black/50">
        {/* Live simulation */}
        <div className="absolute inset-0">
          <InteractiveMiniSim exampleId={demo} paused={paused} resetSignal={resetSignal} />
        </div>

        {/* Paper sketch overlay with subtle engineering grid */}
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            clipPath: `inset(0 ${100 - pos}% 0 0)`,
            backgroundColor: '#f7f5ef',
            backgroundImage:
              'radial-gradient(rgba(15, 23, 42, 0.1) 1px, transparent 1px)',
            backgroundSize: '18px 18px',
          }}
        >
          <SketchThumb sketch={ex.sketch} />
        </div>

        {/* Draggable divider */}
        <div
          role="slider"
          tabIndex={0}
          aria-label="Drag to compare sketch and simulation"
          aria-valuemin={4}
          aria-valuemax={96}
          aria-valuenow={Math.round(pos)}
          onPointerDown={(e) => {
            e.stopPropagation();
            e.currentTarget.setPointerCapture(e.pointerId);
            setDraggingDivider(true);
            const parent = e.currentTarget.parentElement;
            if (parent) moveDivider(e.clientX, parent.getBoundingClientRect());
          }}
          onPointerMove={(e) => {
            if (!draggingDivider) return;
            const parent = e.currentTarget.parentElement;
            if (parent) moveDivider(e.clientX, parent.getBoundingClientRect());
          }}
          onPointerUp={() => setDraggingDivider(false)}
          onPointerCancel={() => setDraggingDivider(false)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') setPos((p) => Math.max(4, p - 4));
            if (e.key === 'ArrowRight') setPos((p) => Math.min(96, p + 4));
          }}
          className="group absolute inset-y-0 z-10 w-7 -translate-x-1/2 cursor-ew-resize touch-none select-none focus:outline-none"
          style={{ left: `${pos}%` }}
        >
          <div className="mx-auto h-full w-px bg-white/90 shadow-[0_0_8px_rgba(0,0,0,0.4)]" />
          <div className="absolute top-1/2 left-1/2 flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-black/10 bg-white text-ink-900 shadow-lg transition-transform group-hover:scale-110">
            <MoveHorizontal size={14} />
          </div>
        </div>

        {/* Minimal corner labels */}
        <span className="pointer-events-none absolute left-3 top-3 rounded-md border border-black/10 bg-white/90 px-2 py-0.5 text-[11px] font-medium text-slate-800">
          Sketch
        </span>
        <span className="pointer-events-none absolute right-3 top-3 rounded-md border border-white/10 bg-ink-900/85 px-2 py-0.5 text-[11px] font-medium text-slate-200 backdrop-blur">
          {currentMeta.hint}
        </span>

        {/* Playback controls */}
        <div className="absolute bottom-3 right-3 flex items-center gap-1 rounded-lg border border-white/10 bg-ink-900/85 p-1 backdrop-blur">
          <button
            type="button"
            onClick={() => setPaused((p) => !p)}
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-300 transition hover:bg-white/10 hover:text-white"
            aria-label={paused ? 'Resume simulation' : 'Pause simulation'}
            title={paused ? 'Resume' : 'Pause'}
          >
            {paused ? <Play size={13} /> : <Pause size={13} />}
          </button>
          <button
            type="button"
            onClick={() => setResetSignal((n) => n + 1)}
            className="flex h-7 w-7 items-center justify-center rounded-md text-slate-300 transition hover:bg-white/10 hover:text-white"
            aria-label="Reset simulation"
            title="Reset"
          >
            <RotateCcw size={13} />
          </button>
        </div>
      </div>

      {/* Scene switcher + workspace link */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex flex-wrap gap-1 rounded-xl border border-white/[0.08] bg-ink-950/60 p-1">
          {HERO_DEMOS.map(({ id }) => {
            const active = id === demo;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setDemo(id);
                  setPaused(false);
                }}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  active
                    ? 'bg-white text-ink-950 shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {exampleById(id)!.title}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => nav(`/app?example=${demo}`)}
          className="inline-flex items-center gap-1 text-xs font-medium text-slate-400 transition hover:text-white"
        >
          Open in workspace <ArrowUpRight size={13} />
        </button>
      </div>
    </div>
  );
}
