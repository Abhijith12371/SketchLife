import { useEffect, useRef } from 'react';
import type { SimulationConfig } from '../lib/schema';
import { createEngine } from '../lib/sim';

/** A small, self-running simulation (landing page previews). */
export default function MiniSim({ config, className = '', paused = false }: { config: SimulationConfig; className?: string; paused?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pausedRef = useRef(paused);
  pausedRef.current = paused;

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext('2d')!;
    const engine = createEngine(config);
    if (!engine) return;
    engine.running = true;
    let raf = 0;
    let last = performance.now();
    let visible = true;
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; });
    io.observe(canvas);
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!visible) return;
      if (!pausedRef.current) engine.step(dt);
      const dpr = window.devicePixelRatio || 1;
      const r = canvas.getBoundingClientRect();
      const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      const k = Math.min(r.width / engine.world.width, r.height / engine.world.height);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#0b0c11';
      ctx.fillRect(0, 0, W, H);
      ctx.setTransform(k * dpr, 0, 0, k * dpr, ((r.width - engine.world.width * k) / 2) * dpr, ((r.height - engine.world.height * k) / 2) * dpr);
      engine.draw(ctx);
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); io.disconnect(); engine.dispose(); };
  }, [config]);

  return <canvas ref={ref} className={`h-full w-full ${className}`} />;
}
