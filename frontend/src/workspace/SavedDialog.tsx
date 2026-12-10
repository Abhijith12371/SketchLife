import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import Modal from '../components/Modal';
import { deleteCreation, listCreations } from '../lib/storage';
import { sketchRef, useStore } from '../store';

export default function SavedDialog({ onClose }: { onClose(): void }) {
  const [items, setItems] = useState(listCreations);
  const { loadConfig, markSketchDirty } = useStore();
  return (
    <Modal title="My creations" onClose={onClose} width="max-w-3xl">
      {items.length === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">Nothing saved yet. Bring a drawing to life and press the save icon in the top bar. Creations are stored only in this browser.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3">
          {items.map((c) => (
            <div key={c.id} className="group overflow-hidden rounded-xl border border-white/[0.07] bg-white/[0.02]">
              <button className="block w-full text-left" onClick={async () => {
                await sketchRef.current?.fromJSON(c.sketch);
                loadConfig(c.config, { log: `Opened saved creation “${c.title}”` });
                markSketchDirty(false);
                onClose();
              }}>
                <img src={c.thumbnail} alt="" className="aspect-[4/3] w-full bg-[#f7f5ef] object-cover" />
                <div className="p-3">
                  <div className="truncate text-sm font-medium text-white">{c.title}</div>
                  <div className="text-[11px] text-slate-500">{c.config.simulationType} · {new Date(c.createdAt).toLocaleString()}</div>
                </div>
              </button>
              <div className="flex justify-end border-t border-white/[0.05] px-2 py-1">
                <button className="icon-btn h-7 w-7 hover:text-rose-300" title="Delete" onClick={() => { if (confirm(`Delete “${c.title}”? This cannot be undone.`)) { deleteCreation(c.id); setItems(listCreations()); } }}><Trash2 size={14} /></button>
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}
