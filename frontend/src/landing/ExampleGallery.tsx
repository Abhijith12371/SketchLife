import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import MiniSim from '../components/MiniSim';
import SketchThumb from '../components/SketchThumb';
import { CATEGORY_LABEL, EXAMPLES, type Example } from '../lib/examples';

type FilterKey = 'all' | Example['category'];

const FILTERS: { key: FilterKey; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'physics', label: 'Physics' },
  { key: 'orbital', label: 'Space' },
  { key: 'circuit', label: 'Circuits' },
  { key: 'mechanical', label: 'Mechanical' },
  { key: 'ecosystem', label: 'Ecosystems' },
  { key: 'custom', label: 'Custom' },
];

export default function ExampleGallery() {
  const [filter, setFilter] = useState<FilterKey>('all');
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const filtered = filter === 'all' ? EXAMPLES : EXAMPLES.filter((e) => e.category === filter);
  const visible = filter === 'all' && !showAll ? filtered.slice(0, 6) : filtered;

  return (
    <section id="gallery" className="mx-auto max-w-6xl px-5 py-20">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-white sm:text-3xl">Examples</h2>
          <p className="mt-2 max-w-lg text-sm text-slate-400">
            Every example runs live in your browser. Click any card to open and edit it in the workspace.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => {
            const active = filter === f.key;
            return (
              <button
                key={f.key}
                type="button"
                onClick={() => {
                  setFilter(f.key);
                  setShowAll(false);
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-white text-ink-950'
                    : 'border border-white/10 text-slate-400 hover:border-white/20 hover:text-white'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {visible.map((ex) => {
          const previewSketch = hoveredId === ex.id;
          return (
            <Link
              key={ex.id}
              to={`/app?example=${ex.id}`}
              className="group flex flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-ink-850/70 transition-colors hover:border-white/25"
            >
              <div className="relative aspect-[4/3] overflow-hidden bg-ink-950">
                <MiniSim config={ex.config} />

                <div
                  className={`pointer-events-none absolute inset-0 bg-[#f7f5ef] transition-opacity duration-200 ${
                    previewSketch ? 'opacity-100' : 'opacity-0'
                  }`}
                >
                  <SketchThumb sketch={ex.sketch} />
                </div>

                <div
                  onMouseEnter={() => setHoveredId(ex.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  className="absolute bottom-2.5 right-2.5 h-14 w-[72px] overflow-hidden rounded-md border border-black/15 bg-[#f7f5ef] shadow-sm transition-transform duration-150 hover:scale-105"
                  title="Hover to preview original sketch"
                >
                  <SketchThumb sketch={ex.sketch} />
                </div>
              </div>

              <div className="flex flex-1 flex-col justify-between p-4">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="font-medium text-white">{ex.title}</h3>
                    <span className="text-[11px] text-slate-500">{CATEGORY_LABEL[ex.category]}</span>
                  </div>
                  <p className="mt-1 text-sm text-slate-400">{ex.description}</p>
                </div>
                <div className="mt-3 flex items-center justify-between text-xs text-slate-500 group-hover:text-slate-300">
                  <span>Open simulation</span>
                  <ArrowUpRight size={14} />
                </div>
              </div>
            </Link>
          );
        })}
      </div>

      {filter === 'all' && filtered.length > 6 && (
        <div className="mt-8 text-center">
          <button
            type="button"
            onClick={() => setShowAll((s) => !s)}
            className="rounded-xl border border-white/10 px-5 py-2 text-xs font-medium text-slate-300 transition hover:border-white/25 hover:text-white"
          >
            {showAll ? 'Show fewer' : `Show all ${filtered.length} examples`}
          </button>
        </div>
      )}
    </section>
  );
}
