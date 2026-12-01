import { AnimatePresence, motion } from "motion/react";
import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

function useEscape(open: boolean, onClose: () => void) {
  const restore = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    restore.current = document.activeElement as HTMLElement;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    document.addEventListener("keydown", onKey, true);
    return () => { document.removeEventListener("keydown", onKey, true); restore.current?.focus?.(); };
  }, [open, onClose]);
}

/** A centred card for short tasks, like adding a patient. */
export function Modal({ open, onClose, title, children, width = 460 }: { open: boolean; onClose(): void; title: string; children: ReactNode; width?: number }) {
  useEscape(open, onClose);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.div className="modal sheet" role="dialog" aria-modal="true" aria-label={title} style={{ width }}
            initial={{ opacity: 0, y: 24, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}>
            <header className="modal-head"><h2 className="title-2">{title}</h2>
              <button className="icon-btn" aria-label="Close" onClick={onClose}><X /></button></header>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** A panel that slides in from the right, for the details of one request. */
export function SideSheet({ open, onClose, label, children }: { open: boolean; onClose(): void; label: string; children: ReactNode }) {
  useEscape(open, onClose);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
          <motion.aside className="side-sheet sheet" role="dialog" aria-modal="true" aria-label={label}
            initial={{ x: "104%" }} animate={{ x: 0 }} exit={{ x: "104%" }} transition={{ type: "spring", stiffness: 360, damping: 38 }}>
            {children}
          </motion.aside>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
