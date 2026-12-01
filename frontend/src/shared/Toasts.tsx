import { AnimatePresence, motion } from "motion/react";
import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";

interface Toast { id: number; message: string; tone?: "error"; action?: { label: string; run: () => void } }
type Show = (message: string, opts?: { tone?: "error"; action?: Toast["action"] }) => void;

const ToastContext = createContext<Show>(() => {});
export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(1);
  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const show = useCallback<Show>((message, opts = {}) => {
    const id = next.current++;
    setToasts((t) => [...t.slice(-2), { id, message, ...opts }]);
    setTimeout(() => dismiss(id), opts.action ? 6000 : 3200);
  }, [dismiss]);

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        <AnimatePresence initial={false}>
          {toasts.map((t) => (
            <motion.div key={t.id} layout className={`toast${t.tone === "error" ? " error" : ""}`}
              initial={{ opacity: 0, y: 16, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 8, scale: 0.98 }}
              transition={{ type: "spring", stiffness: 420, damping: 32 }}>
              <span>{t.message}</span>
              {t.action && <button onClick={() => { dismiss(t.id); t.action!.run(); }}>{t.action.label}</button>}
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}
