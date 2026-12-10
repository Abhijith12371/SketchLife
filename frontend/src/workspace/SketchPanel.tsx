import {
  Camera, Circle, MessageSquareText, Eraser, Grid3x3, ImageUp, Minus, MousePointer2, MoveUpRight, Pencil, Redo2, Sparkles, Square,
  Trash2, Triangle, Type, Undo2, ZoomIn, ZoomOut,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { SketchController, type Tool } from '../lib/sketch/controller';
import { sketchRef, useStore } from '../store';
import CameraDialog from './CameraDialog';
import { TEXT_EXAMPLES } from '../lib/text/describe';

const TOOLS: { id: Tool; icon: ReactNode; label: string; key: string }[] = [
  { id: 'select', icon: <MousePointer2 size={18} />, label: 'Select & move (V)', key: 'v' },
  { id: 'pencil', icon: <Pencil size={18} />, label: 'Pencil (P)', key: 'p' },
  { id: 'eraser', icon: <Eraser size={18} />, label: 'Eraser (E)', key: 'e' },
  { id: 'line', icon: <Minus size={18} className="-rotate-45" />, label: 'Line (L)', key: 'l' },
  { id: 'arrow', icon: <MoveUpRight size={18} />, label: 'Arrow (A)', key: 'a' },
  { id: 'circle', icon: <Circle size={18} />, label: 'Circle (C)', key: 'c' },
  { id: 'rect', icon: <Square size={18} />, label: 'Rectangle (R)', key: 'r' },
  { id: 'triangle', icon: <Triangle size={18} />, label: 'Triangle (G)', key: 'g' },
  { id: 'text', icon: <Type size={18} />, label: 'Text label (T)', key: 't' },
];

const COLORS = ['#1f2937', '#7c3aed', '#2563eb', '#059669', '#dc2626', '#d97706'];
const WIDTHS = [2, 3, 5, 8];
const MAX_UPLOAD = 10 * 1024 * 1024;

/** Downscale large photos before they go on the canvas (and to the API). */
export function fileToDataUrl(file: File, max = 1600): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!/^image\/(png|jpe?g|webp|gif|bmp)$/.test(file.type)) return reject(new Error('Please choose a PNG, JPEG, WebP, GIF or BMP image.'));
    if (file.size > MAX_UPLOAD) return reject(new Error('Images must be smaller than 10 MB.'));
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.9));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That file could not be read as an image.'));
    };
    img.src = url;
  });
}

export default function SketchPanel() {
  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [tool, setTool] = useState<Tool>('pencil');
  const [color, setColor] = useState(COLORS[0]);
  const [width, setWidth] = useState(3);
  const [grid, setGrid] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [hist, setHist] = useState({ undo: false, redo: false });
  const [empty, setEmpty] = useState(true);
  const [camera, setCamera] = useState(false);
  const { prompt, setPrompt, bringToLife, busy, notify, markSketchDirty, sketchDirty, config, health, inputMode, setInputMode, description, setDescription, describe, generateCode, setKeyDialog } = useStore();

  useEffect(() => {
    const ctl = new SketchController(canvasRef.current!, hostRef.current!, {
      onChange: () => {
        setEmpty(ctl.isEmpty());
        markSketchDirty(true);
      },
      onHistory: (u, r) => setHist({ undo: u, redo: r }),
      onZoom: setZoom,
    });
    sketchRef.current = ctl;
    window.dispatchEvent(new Event('sketch-ready'));
    return () => {
      sketchRef.current = null;
      ctl.dispose();
    };
  }, [markSketchDirty]);

  const pick = (t: Tool) => {
    setTool(t);
    sketchRef.current?.setTool(t);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.closest('input, textarea, [contenteditable="true"]')) return;
      const ctl = sketchRef.current;
      if (!ctl || (ctl.canvas.getActiveObject() as { isEditing?: boolean } | undefined)?.isEditing) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        void (e.shiftKey ? ctl.redo() : ctl.undo());
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        void ctl.redo();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        ctl.deleteSelection();
      } else if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const t = TOOLS.find((x) => x.key === e.key.toLowerCase());
        if (t) pick(t.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const addImage = async (dataUrl: string) => {
    await sketchRef.current?.addImage(dataUrl);
    if (!health?.aiAvailable) notify('info', 'Photo added. Reading photos needs the Gemini analyzer; in demo mode, trace over it with the pen so the offline analyzer can read your strokes.');
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    try {
      await addImage(await fileToDataUrl(f));
    } catch (e) {
      notify('error', (e as Error).message);
    }
  };

  return (
    <section className="panel flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="flex items-center justify-between gap-2 border-b border-white/[0.06] px-3 py-2">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-violet-400 shadow-[0_0_8px_#a78bfa]" />
          <h2 className="text-sm font-semibold text-slate-200">Sketch</h2>
          {sketchDirty && config && <span className="chip border-amber-400/30 text-amber-200">edited since last run</span>}
        </div>
        <div className="flex items-center gap-0.5">
          <button className="icon-btn" title="Undo (Ctrl+Z)" disabled={!hist.undo} onClick={() => void sketchRef.current?.undo()}><Undo2 size={17} /></button>
          <button className="icon-btn" title="Redo (Ctrl+Shift+Z)" disabled={!hist.redo} onClick={() => void sketchRef.current?.redo()}><Redo2 size={17} /></button>
          <span className="mx-1 h-5 w-px bg-white/10" />
          <button className="icon-btn" title="Zoom out" onClick={() => sketchRef.current?.applyZoom(zoom / 1.25)}><ZoomOut size={17} /></button>
          <button className="w-11 text-center font-mono text-xs text-slate-400 hover:text-white" title="Reset zoom" onClick={() => sketchRef.current?.applyZoom(1)}>{Math.round(zoom * 100)}%</button>
          <button className="icon-btn" title="Zoom in (Ctrl+scroll)" onClick={() => sketchRef.current?.applyZoom(zoom * 1.25)}><ZoomIn size={17} /></button>
          <button className={`icon-btn ${grid ? 'icon-btn-active' : ''}`} title="Toggle grid" onClick={() => { setGrid(!grid); if (sketchRef.current) sketchRef.current.grid = !grid; }}><Grid3x3 size={17} /></button>
          <span className="mx-1 h-5 w-px bg-white/10" />
          <button className="icon-btn hover:text-rose-300" title="Clear canvas" disabled={empty} onClick={() => sketchRef.current?.clear()}><Trash2 size={17} /></button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {/* left toolbar */}
        <div className="flex w-12 shrink-0 flex-col items-center gap-1 overflow-y-auto border-r border-white/[0.06] py-2">
          {TOOLS.map((t) => (
            <button key={t.id} title={t.label} aria-label={t.label} aria-pressed={tool === t.id} className={`icon-btn ${tool === t.id ? 'icon-btn-active' : ''}`} onClick={() => pick(t.id)}>
              {t.icon}
            </button>
          ))}
          <span className="my-1 h-px w-6 bg-white/10" />
          {COLORS.map((c) => (
            <button key={c} title={`Ink ${c}`} aria-label={`Ink colour ${c}`} onClick={() => { setColor(c); sketchRef.current?.setColor(c); }}
              className={`h-5 w-5 shrink-0 rounded-full border-2 transition ${color === c ? 'scale-110 border-white' : 'border-transparent hover:scale-110'}`} style={{ background: c }} />
          ))}
          <label title="Custom colour" className="relative h-5 w-5 shrink-0 cursor-pointer overflow-hidden rounded-full border border-white/20 bg-[conic-gradient(red,yellow,lime,cyan,blue,magenta,red)]">
            <input type="color" className="absolute inset-0 opacity-0" value={color} onChange={(e) => { setColor(e.target.value); sketchRef.current?.setColor(e.target.value); }} />
          </label>
          <span className="my-1 h-px w-6 bg-white/10" />
          {WIDTHS.map((w) => (
            <button key={w} title={`Stroke ${w}px`} aria-label={`Stroke width ${w}`} className={`icon-btn h-7 ${width === w ? 'icon-btn-active' : ''}`} onClick={() => { setWidth(w); sketchRef.current?.setWidth(w); }}>
              <span className="rounded-full bg-current" style={{ width: w + 3, height: w + 3 }} />
            </button>
          ))}
          <span className="my-1 h-px w-6 bg-white/10" />
          <button className="icon-btn" title="Upload an image" onClick={() => fileRef.current?.click()}><ImageUp size={18} /></button>
          <button className="icon-btn" title="Take a photo" onClick={() => setCamera(true)}><Camera size={18} /></button>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/bmp" className="hidden" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ''; }} />
        </div>

        {/* canvas */}
        <div
          ref={hostRef}
          className="bg-grid relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden bg-ink-950"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { e.preventDefault(); void onFile(e.dataTransfer.files[0]); }}
        >
          <div className="overflow-hidden rounded-lg shadow-[0_0_0_1px_rgba(255,255,255,0.06),0_20px_60px_-20px_rgba(0,0,0,0.8)]">
            <canvas ref={canvasRef} aria-label="Drawing canvas" />
          </div>
          {empty && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 text-center">
              <p className="font-hand text-3xl text-slate-500/80">{inputMode === 'describe' ? 'Describe a scene below…' : 'Draw a pendulum, planets, a circuit…'}</p>
              <p className="text-xs text-slate-500">{inputMode === 'describe' ? 'Its sketch will appear here, ready to edit' : 'Label things in text (“2 kg”, “sun”, “6V”) for better results · or load an example'}</p>
            </div>
          )}
        </div>
      </div>

      {/* input bar: draw (optional hint) or describe (text → simulation) */}
      <div className="border-t border-white/[0.06] p-2.5">
        <div className="mb-2 flex items-center gap-2">
          <div role="tablist" aria-label="Input mode" className="flex rounded-lg border border-white/10 bg-white/[0.03] p-0.5 text-xs">
            {([['draw', <Pencil key="i" size={13} />, 'Draw'], ['describe', <MessageSquareText key="i" size={13} />, 'Describe']] as const).map(([id, icon, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={inputMode === id}
                className={`flex items-center gap-1.5 rounded-md px-2.5 py-1 font-medium transition ${inputMode === id ? 'bg-violet-500/25 text-violet-100' : 'text-slate-400 hover:text-slate-200'}`}
                onClick={() => setInputMode(id)}
              >
                {icon} {label}
              </button>
            ))}
          </div>
          <span className="truncate text-[11px] text-slate-500">
            {inputMode === 'draw' ? 'Sketch on the paper, then bring it to life' : 'Type a scene in plain words — numbers and units are read'}
          </span>
        </div>

        {inputMode === 'draw' ? (
          <form className="flex items-center gap-2" onSubmit={(e) => { e.preventDefault(); void bringToLife(); }}>
            <input
              className="input"
              value={prompt}
              maxLength={500}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Optional: describe what should happen (e.g. “the ball is thrown at 15 m/s”)"
              aria-label="Describe what should happen"
            />
            <button type="submit" className="btn-primary shrink-0 px-4" disabled={busy}>
              <Sparkles size={16} /> Bring to Life
            </button>
          </form>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); void describe(); }}>
            <div className="mb-2 flex gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:thin]">
              {TEXT_EXAMPLES.map((ex) => (
                <button key={ex.label} type="button" className="chip shrink-0 hover:border-violet-400/50 hover:text-violet-100" title={ex.text} onClick={() => setDescription(ex.text)}>
                  {ex.label}
                </button>
              ))}
            </div>
            <div className="flex items-end gap-2">
              <textarea
                className="input min-h-[2.6rem] resize-none py-2"
                rows={2}
                value={description}
                maxLength={600}
                onChange={(e) => setDescription(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void describe(); } }}
                placeholder="e.g. “A 2 kg pendulum 1.5 m long on the Moon” or “three bulbs in parallel with a 9 V battery”"
                aria-label="Describe the simulation"
              />
              <button type="submit" className="btn-primary shrink-0 px-4" disabled={busy || description.trim().length < 3}>
                <Sparkles size={16} /> Create
              </button>
            </div>
            {health?.aiAvailable && (
              <button type="button" className="mt-1.5 text-[11px] text-amber-300/80 underline-offset-2 hover:text-amber-200 hover:underline disabled:opacity-50" disabled={busy || description.trim().length < 3} onClick={() => void generateCode(description)}>
                Or let the AI write it as code (experimental, sandboxed)
              </button>
            )}
            {health && !health.aiAvailable && (
              <button type="button" className="mt-1.5 text-[11px] text-violet-300/90 underline-offset-2 hover:text-violet-200 hover:underline" onClick={() => setKeyDialog(true)}>
                Demo mode understands common scenes. Add your own Gemini key to describe anything →
              </button>
            )}
          </form>
        )}
      </div>

      {camera && <CameraDialog onClose={() => setCamera(false)} onCapture={(url) => { setCamera(false); void addImage(url); }} onFile={(f) => { setCamera(false); void onFile(f); }} />}
    </section>
  );
}
