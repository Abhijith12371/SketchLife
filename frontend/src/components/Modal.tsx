import { X } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, type ReactNode } from 'react';

export default function Modal({ title, children, onClose, width = 'max-w-lg', dismissable = true }: { title?: ReactNode; children: ReactNode; onClose?: () => void; width?: string; dismissable?: boolean }) {
  useEffect(() => {
    if (!dismissable || !onClose) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [onClose, dismissable]);

  return (
    <AnimatePresence>
      <motion.div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        onMouseDown={(e) => dismissable && e.target === e.currentTarget && onClose?.()}
      >
        <motion.div
          role="dialog"
          aria-modal="true"
          className={`panel max-h-[90vh] w-full ${width} overflow-y-auto border-white/10 bg-ink-850 p-5 shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9),0_0_60px_-30px_rgba(139,92,246,0.6)]`}
          initial={{ opacity: 0, y: 16, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: 'spring', stiffness: 380, damping: 32 }}
        >
          {(title || (onClose && dismissable)) && (
            <div className="mb-4 flex items-start justify-between gap-4">
              <h2 className="text-lg font-semibold text-white">{title}</h2>
              {onClose && dismissable && (
                <button className="icon-btn -mr-2 -mt-1" onClick={onClose} aria-label="Close"><X size={18} /></button>
              )}
            </div>
          )}
          {children}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
