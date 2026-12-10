import { ArrowRight, Atom, Brain, Cog, Leaf, Orbit, PenLine, ShieldCheck, SlidersHorizontal, Sparkles, Zap } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import Logo from '../components/Logo';
import ExampleGallery from './ExampleGallery';
import HeroStage from './HeroStage';

const PROMPT_CHIPS = [
  'A 2 kg pendulum on the Moon',
  'Earth and Mars orbiting the Sun',
  'Two bulbs in parallel with a 6 V battery',
] as const;

const STEPS = [
  {
    num: '01',
    icon: PenLine,
    title: 'Sketch or describe',
    text: 'Draw on the canvas, snap a notebook photo, or type a plain-English description with units.',
  },
  {
    num: '02',
    icon: Brain,
    title: 'Understand',
    text: 'Gemini reads objects, labels like "2 kg" or "6V", and how they connect.',
  },
  {
    num: '03',
    icon: ShieldCheck,
    title: 'Validate',
    text: 'The output is checked against a strict schema and dry-run for stability before rendering.',
  },
  {
    num: '04',
    icon: SlidersHorizontal,
    title: 'Explore',
    text: 'Drag objects live, adjust gravity or mass, chart energy, and test "what if?" changes.',
  },
] as const;

const CATEGORIES = [
  { icon: Atom, title: 'Physics', items: ['Pendulums & springs', 'Projectiles', 'Ramps & friction', 'Collisions'] },
  { icon: Orbit, title: 'Space', items: ['Stars, planets & moons', 'Kepler orbits', 'Gravity strength', 'Mergers'] },
  { icon: Zap, title: 'Circuits', items: ['Series & parallel', 'Bulb brightness', 'Switches', "Ohm's law"] },
  { icon: Cog, title: 'Mechanical', items: ['Gear trains', 'Belts & pulleys', 'Speed ratios', 'Jam detection'] },
  { icon: Leaf, title: 'Ecosystems', items: ['Food chains', 'Predator–prey', 'Carrying capacity', 'Extinctions'] },
  { icon: Sparkles, title: 'Custom systems', items: ['Rockets & braking', 'Newton cooling', 'SIR epidemics', 'Formula models'] },
] as const;

export default function Landing() {
  return (
    <div className="min-h-dvh bg-ink-900 text-slate-200">
      {/* Header */}
      <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-ink-900/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-5">
          <Logo />
          <nav className="hidden items-center gap-7 text-sm text-slate-400 md:flex">
            <a href="#how" className="transition hover:text-white">How it works</a>
            <a href="#categories" className="transition hover:text-white">Simulations</a>
            <a href="#gallery" className="transition hover:text-white">Examples</a>
          </nav>
          <Link
            to="/app"
            className="inline-flex items-center gap-1.5 rounded-xl bg-white px-4 py-2 text-sm font-medium text-ink-950 transition hover:bg-slate-200"
          >
            Open workspace <ArrowRight size={15} />
          </Link>
        </div>
      </header>

      {/* Hero */}
      <section className="relative overflow-hidden">
        <div
          className="bg-grid pointer-events-none absolute inset-0 opacity-60"
          style={{ maskImage: 'radial-gradient(ellipse 80% 70% at 50% 40%, black 30%, transparent 100%)' }}
        />

        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-5 pb-20 pt-14 lg:grid-cols-[0.95fr_1.15fr] lg:pb-24 lg:pt-20">
          <div>
            <p className="font-mono text-xs uppercase tracking-widest text-slate-400">
              Sketch · Describe · Simulate
            </p>

            <h1 className="mt-4 text-4xl font-semibold leading-[1.08] tracking-[-0.025em] text-white sm:text-5xl lg:text-[3.35rem]">
              Draw it. Imagine it.
              <br />
              <span className="relative inline-block text-slate-200">
                Bring it to life.
                <svg
                  aria-hidden="true"
                  viewBox="0 0 240 14"
                  fill="none"
                  className="pointer-events-none absolute -bottom-1.5 left-0 h-3 w-full text-violet-400/75"
                  preserveAspectRatio="none"
                >
                  <path
                    d="M3 10.5C68 3.5 162 2.5 237 9"
                    stroke="currentColor"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                  />
                </svg>
              </span>
            </h1>

            <p className="mt-6 max-w-lg text-base leading-relaxed text-slate-400 sm:text-[17px]">
              Sketch a pendulum, a solar system, or a circuit — or describe one in plain words. Sketch2Life reads your drawing and turns it into an interactive simulation you can drag, tweak, and learn from.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <Link
                to="/app"
                className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-2.5 text-sm font-medium text-ink-950 transition hover:bg-slate-200"
              >
                Open canvas <ArrowRight size={16} />
              </Link>
              <Link
                to="/app?example=pendulum"
                className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-ink-850/60 px-5 py-2.5 text-sm font-medium text-slate-200 transition hover:border-white/30 hover:text-white"
              >
                Try an example
              </Link>
            </div>

            <DescribeBox />

            <p className="mt-4 text-xs text-slate-500">
              Works offline in demo mode · No sign-up required
            </p>
          </div>

          <HeroStage />
        </div>
      </section>

      {/* How it works */}
      <section id="how" className="border-t border-white/[0.06] bg-ink-950/40">
        <div className="mx-auto max-w-6xl px-5 py-20">
          <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">How it works</h2>
          <p className="mt-2 max-w-xl text-sm text-slate-400">
            The AI produces a structured configuration, not arbitrary code. It is validated before a real simulation engine runs it.
          </p>

          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s) => {
              const Icon = s.icon;
              return (
                <div key={s.num} className="rounded-xl border border-white/[0.08] bg-ink-850/60 p-5">
                  <div className="flex items-center justify-between">
                    <Icon size={18} className="text-slate-300" />
                    <span className="font-mono text-xs text-slate-500">{s.num}</span>
                  </div>
                  <h3 className="mt-4 font-medium text-white">{s.title}</h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-slate-400">{s.text}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* What it simulates */}
      <section id="categories" className="mx-auto max-w-6xl px-5 py-20">
        <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">What you can simulate</h2>
        <p className="mt-2 max-w-xl text-sm text-slate-400">
          Five specialized engines plus a custom formula solver, running directly in your browser.
        </p>

        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {CATEGORIES.map((c) => {
            const Icon = c.icon;
            return (
              <div key={c.title} className="rounded-xl border border-white/[0.08] bg-ink-850/60 p-5">
                <div className="flex items-center gap-2.5">
                  <Icon size={18} className="text-slate-300" />
                  <h3 className="font-medium text-white">{c.title}</h3>
                </div>
                <ul className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm text-slate-400">
                  {c.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </section>

      {/* Examples */}
      <div className="border-t border-white/[0.06] bg-ink-950/40">
        <ExampleGallery />
      </div>

      {/* CTA */}
      <section className="border-t border-white/[0.06] px-5 py-20 text-center">
        <div className="mx-auto max-w-xl">
          <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Your notebook doodles deserve physics.
          </h2>
          <p className="mt-2.5 text-sm text-slate-400">
            Open the canvas, draw something, and press Bring to Life.
          </p>
          <Link
            to="/app"
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-white px-6 py-2.5 text-sm font-medium text-ink-950 transition hover:bg-slate-200"
          >
            Open workspace <ArrowRight size={16} />
          </Link>
        </div>
      </section>

      <footer className="border-t border-white/[0.06] py-8 text-center text-xs text-slate-500">
        Sketch2Life · built with React, Matter.js, Fabric.js, FastAPI and Google Gemini · simulations are simplified educational models
      </footer>
    </div>
  );
}

/** Text → simulation straight from the landing page. */
function DescribeBox() {
  const nav = useNavigate();
  const [text, setText] = useState('');

  const go = (t: string) => {
    const v = t.trim();
    if (v.length >= 3) nav(`/app?describe=${encodeURIComponent(v.slice(0, 600))}`);
  };

  return (
    <form className="mt-7 max-w-lg" onSubmit={(e) => { e.preventDefault(); go(text); }}>
      <label htmlFor="describe-hero" className="mb-1.5 block text-xs text-slate-400">
        Or describe a scene in words
      </label>
      <div className="flex items-center gap-1.5 rounded-xl border border-white/12 bg-ink-950/80 p-1.5 transition focus-within:border-white/30">
        <input
          id="describe-hero"
          className="w-full bg-transparent px-2.5 py-1.5 text-sm text-slate-100 placeholder:text-slate-500 outline-none"
          value={text}
          maxLength={600}
          onChange={(e) => setText(e.target.value)}
          placeholder="A ball thrown at 20 m/s on Mars"
        />
        <button
          type="submit"
          disabled={text.trim().length < 3}
          className="shrink-0 rounded-lg bg-white/10 px-3.5 py-1.5 text-xs font-medium text-white transition hover:bg-white/20 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Create
        </button>
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {PROMPT_CHIPS.map((t) => (
          <button
            key={t}
            type="button"
            className="rounded-lg border border-white/10 bg-white/[0.02] px-2.5 py-1 text-xs text-slate-400 transition hover:border-white/25 hover:text-slate-200"
            onClick={() => go(t)}
          >
            {t}
          </button>
        ))}
      </div>
    </form>
  );
}
