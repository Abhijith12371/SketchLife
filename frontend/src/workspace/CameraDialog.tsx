import { Camera, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import Modal from '../components/Modal';

export default function CameraDialog({ onClose, onCapture, onFile }: { onClose(): void; onCapture(dataUrl: string): void; onFile(f: File): void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('This browser cannot open the camera here. Use the button below to take or choose a photo instead.');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1600 } }, audio: false });
        if (cancelled) return stream.getTracks().forEach((t) => t.stop());
        const v = videoRef.current!;
        v.srcObject = stream;
        await v.play();
        setReady(true);
      } catch (e) {
        setError((e as Error).name === 'NotAllowedError' ? 'Camera permission was denied. You can still take or choose a photo below.' : 'No camera is available. You can choose a photo below.');
      }
    })();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const capture = () => {
    const v = videoRef.current!;
    const k = Math.min(1, 1600 / Math.max(v.videoWidth, v.videoHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(v.videoWidth * k);
    c.height = Math.round(v.videoHeight * k);
    c.getContext('2d')!.drawImage(v, 0, 0, c.width, c.height);
    onCapture(c.toDataURL('image/jpeg', 0.9));
  };

  return (
    <Modal onClose={onClose} title="Capture a drawing" width="max-w-xl">
      <div className="relative aspect-video overflow-hidden rounded-xl bg-black">
        <video ref={videoRef} playsInline muted className="h-full w-full object-contain" />
        {!ready && !error && <p className="absolute inset-0 flex items-center justify-center text-sm text-slate-400">Opening camera…</p>}
        {error && <p className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-slate-300">{error}</p>}
      </div>
      <p className="mt-3 text-xs text-slate-500">Tip: photograph the paper flat, in good light, filling the frame. The photo is placed on the canvas; you can draw over it.</p>
      <div className="mt-4 flex justify-end gap-2">
        <label className="btn-outline cursor-pointer">
          Take / choose photo
          <input type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
        </label>
        <button className="btn-ghost" onClick={onClose}><X size={16} /> Cancel</button>
        <button className="btn-primary" disabled={!ready} onClick={capture}><Camera size={16} /> Capture</button>
      </div>
    </Modal>
  );
}
