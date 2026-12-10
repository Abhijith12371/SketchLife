import { Check, CircleHelp, FlaskConical, Loader2, Sparkles, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import Modal from '../components/Modal';
import { EXAMPLES } from '../lib/examples';
import { CODE_STAGES, STAGES, TEXT_STAGES, useStore } from '../store';
import { loadExample } from './Workspace';

export default function ProcessingOverlay() {
  const { processing, clarification, answerClarification, dismissProcessing, unsupported, closeUnsupported, bringToLife, describe, inputMode, health, generateCode, setKeyDialog } = useStore();
  const [answer, setAnswer] = useState('');

  if (unsupported) {
    return (
      <Modal title={inputMode === 'describe' ? "That isn't supported yet" : "This drawing isn't supported yet"} onClose={closeUnsupported} width="max-w-lg">
        <p className="text-sm text-slate-300">{unsupported.reason}</p>
        {unsupported.analysis && unsupported.analysis.objects.length > 0 && (
          <div className="mt-4">
            <p className="label mb-1.5">What we recognized</p>
            <div className="flex flex-wrap gap-1.5">{unsupported.analysis.objects.slice(0, 16).map((o) => <span key={o.id} className="chip">{o.label}</span>)}</div>
          </div>
        )}
        <div className="mt-4 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3 text-xs text-slate-400">
          <p className="mb-1 font-medium text-slate-300">Sketch2Life currently simulates:</p>
          Falling, bouncing, pendulums, springs, projectiles, ramps and collisions · planets and moons in orbit · series and parallel circuits with batteries, bulbs, resistors and switches · gear trains, belts and pulleys · predator–prey food chains · and, with the AI, almost any other system that changes over time as a formula-based model (vehicles, rockets, heating and cooling, epidemics, levers…).
        </div>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            className="btn-outline border-amber-400/40 text-xs text-amber-100 hover:bg-amber-400/10 disabled:opacity-50"
            title={health?.aiAvailable ? 'The AI writes this simulation as code; it runs in an isolated sandbox.' : 'Needs a Gemini API key: add your own.'}
            onClick={() => (health?.aiAvailable ? void generateCode() : setKeyDialog(true))}
          >
            <FlaskConical size={14} /> {health?.aiAvailable ? 'Let the AI write it as code (experimental)' : 'Add your AI key for more options'}
          </button>
          {EXAMPLES.slice(0, 3).map((ex) => <button key={ex.id} className="btn-ghost text-xs" onClick={() => { closeUnsupported(); loadExample(ex); }}>Try “{ex.title}”</button>)}
          <button className="btn-primary" onClick={closeUnsupported}>{inputMode === 'describe' ? 'Edit description' : 'Back to drawing'}</button>
        </div>
      </Modal>
    );
  }

  if (!processing) return null;
  const stages = processing.source === 'code' ? CODE_STAGES : processing.source === 'text' ? TEXT_STAGES : STAGES;
  const done = (i: number) => i < processing.stage || (i === processing.stage && i === stages.length - 1 && !processing.error);

  return (
    <Modal dismissable={false} width="max-w-md">
      <div className="mb-5 flex items-center gap-3">
        <div className="relative flex h-11 w-11 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-600 to-cyan-500 shadow-[0_0_30px_-4px_rgba(139,92,246,0.8)]">
          <Sparkles size={20} className="text-white" />
          {!processing.error && !clarification && <span className="absolute inset-0 animate-ping rounded-2xl bg-violet-500/30" />}
        </div>
        <div>
          <h2 className="text-base font-semibold text-white">{processing.source === 'code' ? 'AI is writing your simulation' : processing.source === 'text' ? 'Bringing your idea to life' : 'Bringing your sketch to life'}</h2>
          <p className="text-xs text-slate-500">{processing.mode === 'gemini' ? 'Analyzing with Gemini' : `Demo mode · offline ${processing.source === 'text' ? 'text parser' : 'geometric analyzer'}`}</p>
        </div>
      </div>

      <ol className="space-y-2.5">
        {stages.map((s, i) => {
          const active = i === processing.stage && !done(i);
          const failed = active && processing.error;
          return (
            <li key={s} className={`flex items-start gap-3 transition-opacity ${i > processing.stage ? 'opacity-35' : ''}`}>
              <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${failed ? 'bg-rose-500/20 text-rose-300' : done(i) ? 'bg-emerald-500/20 text-emerald-300' : active ? 'bg-violet-500/20 text-violet-200' : 'bg-white/5 text-slate-600'}`}>
                {failed ? <TriangleAlert size={12} /> : done(i) ? <Check size={12} /> : active ? (clarification ? <CircleHelp size={12} /> : <Loader2 size={12} className="animate-spin" />) : <span className="h-1.5 w-1.5 rounded-full bg-current" />}
              </span>
              <div className="min-w-0">
                <p className={`text-sm ${active ? 'text-white' : 'text-slate-300'}`}>{s}</p>
                {processing.details[i] && <p className="text-xs text-slate-500">{processing.details[i]}</p>}
              </div>
            </li>
          );
        })}
      </ol>

      {clarification && (
        <form className="mt-5 rounded-xl border border-violet-400/25 bg-violet-500/5 p-3" onSubmit={(e) => { e.preventDefault(); void answerClarification(answer); setAnswer(''); }}>
          <p className="mb-2 flex items-start gap-2 text-sm text-violet-100"><CircleHelp size={16} className="mt-0.5 shrink-0" />{clarification.question}</p>
          <input autoFocus className="input" value={answer} maxLength={300} onChange={(e) => setAnswer(e.target.value)} placeholder="Your answer…" />
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" className="btn-ghost text-xs" onClick={() => void answerClarification(null)}>Continue with best guess</button>
            <button className="btn-primary text-xs" disabled={!answer.trim()}>Answer</button>
          </div>
        </form>
      )}

      {processing.error && (
        <div className="mt-5 rounded-xl border border-rose-400/25 bg-rose-500/5 p-3">
          <p className="text-sm text-rose-100">{processing.error}</p>
          <div className="mt-3 flex justify-end gap-2">
            <button className="btn-ghost text-xs" onClick={dismissProcessing}>Close</button>
            <button className="btn-outline text-xs" onClick={() => { const src = processing.source; dismissProcessing(); void (src === 'code' ? generateCode() : src === 'text' ? describe() : bringToLife()); }}>Try again</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
