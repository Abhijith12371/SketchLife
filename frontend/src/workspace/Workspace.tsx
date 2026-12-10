import { AnimatePresence, motion } from 'framer-motion';
import { BookOpen, Check, Download, FolderOpen, Info, Save, Share2, TriangleAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Logo from '../components/Logo';
import { exampleById, type Example } from '../lib/examples';
import { decodeShare, encodeShare, saveCreation } from '../lib/storage';
import { sketchRef, useStore } from '../store';
import ExamplesDialog from './ExamplesDialog';
import ProcessingOverlay from './ProcessingOverlay';
import SavedDialog from './SavedDialog';
import Sidebar from './Sidebar';
import SimViewport from './SimViewport';
import CodeSandbox from './CodeSandbox';
import ApiKeyDialog from './ApiKeyDialog';
import SketchPanel from './SketchPanel';

type MobileView = 'sketch' | 'sim' | 'panel';

function whenSketchReady(fn: () => void) {
  if (sketchRef.current) return fn();
  const h = () => { window.removeEventListener('sketch-ready', h); fn(); };
  window.addEventListener('sketch-ready', h);
}

export function loadExample(ex: Example) {
  whenSketchReady(() => {
    const st = useStore.getState();
    sketchRef.current!.loadPrimitives(ex.sketch);
    st.setPrompt(ex.prompt);
    st.loadConfig(structuredClone(ex.config), { log: `Opened the “${ex.title}” example (curated configuration). Press Bring to Life to re-analyze the drawing.` });
    st.markSketchDirty(false);
  });
}

export default function Workspace() {
  const { init, health, toast, config, notify, codeSim, keyDialog, setKeyDialog, userKeyMasked } = useStore();
  const [params, setParams] = useSearchParams();
  const [examples, setExamples] = useState(false);
  const [saved, setSaved] = useState(false);
  const [view, setView] = useState<MobileView>('sketch');

  useEffect(() => { void init(); }, [init]);

  // deep links: ?example=<id>, ?s=<shared config> or ?describe=<text>
  useEffect(() => {
    const exId = params.get('example');
    const share = params.get('s');
    const text = params.get('describe');
    if (text) {
      setParams({}, { replace: true });
      whenSketchReady(async () => {
        const st = useStore.getState();
        if (!st.health) await st.init(); // know whether Gemini is available first
        void useStore.getState().describe(text.slice(0, 600));
      });
    } else if (exId) {
      const ex = exampleById(exId);
      if (ex) { loadExample(ex); setView('sim'); }
      setParams({}, { replace: true });
    } else if (share) {
      void decodeShare(share).then((p) => {
        if (!p) return notify('error', 'This share link is invalid or damaged.');
        whenSketchReady(() => {
          sketchRef.current!.loadPrimitives(p.sketch);
          useStore.getState().loadConfig(p.config, { log: 'Opened a shared simulation' });
          useStore.getState().markSketchDirty(false);
          setView('sim');
        });
      });
    }
  }, [params.get('example'), params.get('s'), params.get('describe')]); // eslint-disable-line react-hooks/exhaustive-deps

  // switch to the simulation view on phones after a build
  useEffect(() => { if (config) setView((v) => (v === 'sketch' ? 'sim' : v)); }, [config?.title]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (codeSim) setView((v) => (v === 'sketch' ? 'sim' : v)); }, [codeSim]);

  const save = async () => {
    const sk = sketchRef.current;
    if (!sk || !config) return;
    try {
      saveCreation({ title: config.title, thumbnail: await thumbnail(sk.exportPNG()), sketch: sk.toJSON(), config });
      notify('success', `Saved “${config.title}” in this browser.`);
    } catch (e) {
      notify('error', (e as Error).message);
    }
  };

  const share = async () => {
    const sk = sketchRef.current;
    if (!sk || !config) return;
    const token = await encodeShare({ config, sketch: sk.primitives().filter((p) => p.kind !== 'image') });
    const url = `${location.origin}${location.pathname}#/app?s=${token}`;
    try {
      await navigator.clipboard.writeText(url);
      notify('success', 'Share link copied to the clipboard.');
    } catch {
      window.prompt('Copy this link:', url);
    }
  };

  const exportFiles = () => {
    const sk = sketchRef.current;
    if (!sk || !config) return;
    download(`${slug(config.title)}.sketch2life.json`, URL.createObjectURL(new Blob([JSON.stringify(config, null, 2)], { type: 'application/json' })));
    download(`${slug(config.title)}-sketch.png`, sk.exportPNG());
    notify('success', 'Exported the simulation config (JSON) and the sketch (PNG).');
  };

  return (
    <div className="flex h-dvh flex-col bg-ink-900">
      {/* top nav */}
      <header className="flex h-14 shrink-0 items-center gap-1 sm:gap-2 border-b border-white/[0.06] bg-ink-900/80 px-3 backdrop-blur sm:px-4">
        <Logo />
        <ModeBadge aiAvailable={!!health?.aiAvailable} model={health?.model ?? null} checked={!!health} ownKey={!!userKeyMasked} onClick={() => setKeyDialog(true)} />
        <div className="flex-1" />
        <button className="btn-ghost px-2.5 sm:px-3.5" onClick={() => setExamples(true)} aria-label="Examples"><BookOpen size={16} /><span className="hidden sm:inline">Examples</span></button>
        <button className="btn-ghost px-2.5 sm:px-3.5" onClick={() => setSaved(true)} aria-label="My creations"><FolderOpen size={16} /><span className="hidden md:inline">My creations</span></button>
        <span className="mx-1 hidden h-5 w-px bg-white/10 sm:block" />
        <button className="icon-btn" title="Save in this browser" disabled={!config} onClick={() => void save()}><Save size={17} /></button>
        <button className="icon-btn" title="Export config + sketch" disabled={!config} onClick={exportFiles}><Download size={17} /></button>
        <button className="btn-outline ml-1 px-3" disabled={!config} onClick={() => void share()} aria-label="Share link"><Share2 size={15} /><span className="hidden sm:inline">Share</span></button>
      </header>

      {/* phone view switcher */}
      <div className="flex shrink-0 gap-1 border-b border-white/[0.06] p-1.5 lg:hidden">
        {(['sketch', 'sim', 'panel'] as const).map((v) => (
          <button key={v} onClick={() => setView(v)} className={`flex-1 rounded-lg py-1.5 text-xs font-medium ${view === v ? 'bg-white/[0.08] text-white' : 'text-slate-400'}`}>
            {v === 'sketch' ? 'Sketch' : v === 'sim' ? 'Simulation' : 'Details'}
          </button>
        ))}
      </div>

      <main className="grid min-h-0 flex-1 gap-3 p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_340px]">
        <div className={`min-h-0 ${view === 'sketch' ? 'flex' : 'hidden'} flex-col lg:flex`}><SketchPanel /></div>
        <div className={`min-h-0 ${view === 'sim' ? 'flex' : 'hidden'} flex-col lg:flex`}>{codeSim ? <CodeSandbox /> : <SimViewport />}</div>
        <div className={`min-h-0 ${view === 'panel' ? 'flex' : 'hidden'} flex-col lg:flex`}><Sidebar /></div>
      </main>

      <ProcessingOverlay />
      {examples && <ExamplesDialog onClose={() => setExamples(false)} onPick={(ex) => { setExamples(false); loadExample(ex); setView('sim'); }} />}
      {saved && <SavedDialog onClose={() => setSaved(false)} />}
      {keyDialog && <ApiKeyDialog />}
      <Toast toast={toast} />
    </div>
  );
}

function ModeBadge({ aiAvailable, model, checked, ownKey, onClick }: { aiAvailable: boolean; model: string | null; checked: boolean; ownKey: boolean; onClick(): void }) {
  if (!checked) return null;
  return aiAvailable ? (
    <button type="button" onClick={onClick} className="chip ml-1 shrink-0 cursor-pointer whitespace-nowrap border-emerald-400/30 text-emerald-200 hover:bg-emerald-400/10" title={ownKey ? 'Using your own Gemini key. Click to change or remove it.' : 'Sketches are analyzed by Google Gemini on the server. Click to use your own key instead.'}>
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#34d399]" />AI<span className="hidden md:inline"> · {model}{ownKey ? ' · your key' : ''}</span>
    </button>
  ) : (
    <button type="button" onClick={onClick} className="chip ml-1 shrink-0 cursor-pointer whitespace-nowrap border-amber-400/30 text-amber-200 hover:bg-amber-400/10" title="No AI key on the server (or the server is not running). Click to add your own Gemini key.">
      <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />Demo<span className="hidden md:inline"> mode · add your AI key</span>
    </button>
  );
}

function Toast({ toast }: { toast: ReturnType<typeof useStore.getState>['toast'] }) {
  const [shown, setShown] = useState<typeof toast>(null);
  useEffect(() => {
    if (!toast) return;
    setShown(toast);
    const t = setTimeout(() => setShown(null), toast.kind === 'error' || toast.text.length > 90 ? 7000 : 3500);
    return () => clearTimeout(t);
  }, [toast]);
  const icon = shown?.kind === 'success' ? <Check size={16} className="text-emerald-300" /> : shown?.kind === 'info' ? <Info size={16} className="text-cyan-300" /> : <TriangleAlert size={16} className={shown?.kind === 'error' ? 'text-rose-300' : 'text-amber-300'} />;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5 z-[60] flex justify-center px-4">
      <AnimatePresence>
        {shown && (
          <motion.div key={shown.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 12 }}
            className="pointer-events-auto flex max-w-lg items-start gap-2.5 rounded-xl border border-white/10 bg-ink-800/95 px-4 py-3 text-sm text-slate-200 shadow-2xl backdrop-blur" role="status">
            <span className="mt-0.5">{icon}</span>
            <span>{shown.text}</span>
            <button className="ml-1 text-slate-500 hover:text-white" onClick={() => setShown(null)} aria-label="Dismiss"><X size={14} /></button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function download(name: string, url: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  if (url.startsWith('blob:')) setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function slug(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'simulation';
}

async function thumbnail(png: string): Promise<string> {
  // a small JPEG keeps localStorage usage low
  const img = new Image();
  img.src = png;
  try { await img.decode(); } catch { return png; }
  const c = document.createElement('canvas');
  c.width = 240;
  c.height = 180;
  const ctx = c.getContext('2d')!;
  try { ctx.drawImage(img, 0, 0, 240, 180); } catch { return png; }
  return c.toDataURL('image/jpeg', 0.7);
}
