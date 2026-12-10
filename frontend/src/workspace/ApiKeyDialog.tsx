import { Check, Eye, EyeOff, KeyRound, Loader2, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import Modal from '../components/Modal';
import * as api from '../lib/api';
import { useStore } from '../store';

/** Lets a visitor use their own Gemini API key instead of (or without) the server's. */
export default function ApiKeyDialog() {
  const { setKeyDialog, setUserKey, userKeyMasked, serverHealth, notify } = useStore();
  const [key, setKey] = useState('');
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(api.isKeyRemembered());
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => setKeyDialog(false);
  const serverKey = !!serverHealth?.aiAvailable;
  const offline = serverHealth?.status !== 'ok';

  const save = async () => {
    const k = key.trim();
    if (!k) return;
    setChecking(true);
    setError(null);
    const res = await api.verifyKey(k);
    setChecking(false);
    if (!res.ok) {
      setError(res.error ?? 'That key did not work.');
      return;
    }
    setUserKey(k, remember);
    notify('success', `Your Gemini key works${res.model ? ` with ${res.model}` : ''}. AI features are on.`);
    close();
  };

  const remove = () => {
    setUserKey(null);
    notify('info', serverKey ? 'Removed your key. The server’s key is used again.' : 'Removed your key. Back to demo mode.');
    close();
  };

  return (
    <Modal title={<span className="flex items-center gap-2"><KeyRound size={18} className="text-violet-300" /> Use your own Gemini API key</span>} onClose={close}>
      <div className="space-y-4 text-sm text-slate-300">
        <p>
          {serverKey
            ? 'This server already has an AI key. Add your own to use your own Gemini quota instead.'
            : 'This server has no AI key, so the app runs in demo mode. Add your own free Gemini key to turn on the AI features: reading photos and messy drawings, free-form descriptions, custom simulations and the experimental code mode.'}
        </p>

        {userKeyMasked && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-400/25 bg-emerald-400/[0.06] px-3 py-2">
            <span className="flex items-center gap-2 text-emerald-100"><Check size={15} /> Using your key <code className="font-mono text-xs">{userKeyMasked}</code></span>
            <button className="btn-ghost px-2 py-1 text-xs text-rose-200" onClick={remove}><Trash2 size={13} /> Remove</button>
          </div>
        )}

        <form onSubmit={(e) => { e.preventDefault(); void save(); }} className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-xs text-slate-400">{userKeyMasked ? 'Replace with a different key' : 'Gemini API key'}</span>
            <div className="relative">
              <input
                className="input pr-10 font-mono"
                type={show ? 'text' : 'password'}
                value={key}
                onChange={(e) => { setKey(e.target.value); setError(null); }}
                placeholder="Paste your key"
                autoComplete="off"
                spellCheck={false}
                maxLength={200}
                aria-label="Gemini API key"
              />
              <button type="button" className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white" onClick={() => setShow(!show)} aria-label={show ? 'Hide key' : 'Show key'}>
                {show ? <EyeOff size={15} /> : <Eye size={15} />}
              </button>
            </div>
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-400">
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="accent-violet-500" />
            Remember on this device (otherwise it’s forgotten when you close the tab)
          </label>
          {error && <p className="rounded-lg border border-rose-400/30 bg-rose-400/[0.08] px-3 py-2 text-xs text-rose-200">{error}</p>}
          {offline && <p className="text-xs text-amber-200">The Sketch2Life server isn’t reachable right now, so keys can’t be checked or used.</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <a className="text-xs text-violet-300 underline-offset-2 hover:underline" href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">Get a free key from Google AI Studio ↗</a>
            <div className="flex gap-2">
              <button type="button" className="btn-ghost text-xs" onClick={close}>Cancel</button>
              <button type="submit" className="btn-primary text-xs" disabled={!key.trim() || checking || offline}>
                {checking ? <><Loader2 size={14} className="animate-spin" /> Checking…</> : 'Check & use key'}
              </button>
            </div>
          </div>
        </form>

        <div className="flex gap-2 rounded-xl bg-white/[0.03] p-3 text-xs text-slate-400">
          <ShieldCheck size={16} className="mt-0.5 shrink-0 text-emerald-400" />
          <p>
            Your key is kept in this browser only. It’s sent over HTTPS with your AI requests, used by the server for that request, and never stored or logged there. Google bills or limits usage on your key. Use a key you can delete later, and don’t enter it on a shared computer.
          </p>
        </div>
      </div>
    </Modal>
  );
}
