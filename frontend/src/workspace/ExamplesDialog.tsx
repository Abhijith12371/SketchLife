import Modal from '../components/Modal';
import { CATEGORY_LABEL, EXAMPLES, type Example } from '../lib/examples';
import SketchThumb from '../components/SketchThumb';

export default function ExamplesDialog({ onClose, onPick }: { onClose(): void; onPick(ex: Example): void }) {
  return (
    <Modal title="Example sketches" onClose={onClose} width="max-w-4xl">
      <p className="-mt-2 mb-4 text-sm text-slate-400">
        Each example loads its drawing on the canvas together with a curated configuration, and works without an API key. Press <b className="text-slate-200">Bring to Life</b> afterwards to have the drawing analyzed for real.
      </p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {EXAMPLES.map((ex) => (
          <button key={ex.id} onClick={() => onPick(ex)} className="group overflow-hidden rounded-xl border border-white/[0.07] bg-white/[0.02] text-left transition hover:border-violet-400/40 hover:bg-violet-500/[0.06]">
            <div className="aspect-[4/3] bg-[#f7f5ef]"><SketchThumb sketch={ex.sketch} /></div>
            <div className="p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium text-white">{ex.title}</span>
                <span className="text-[10px] text-violet-300">{CATEGORY_LABEL[ex.category]}</span>
              </div>
              <p className="mt-1 text-xs text-slate-400">{ex.description}</p>
              <p className="mt-1.5 text-[11px] text-slate-500"><span className="text-slate-400">Expect:</span> {ex.expectedBehavior}</p>
            </div>
          </button>
        ))}
      </div>
    </Modal>
  );
}
