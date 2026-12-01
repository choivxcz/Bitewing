import { motion } from "motion/react";
import { useId, type ReactNode } from "react";

interface Option<T extends string> { value: T; label: ReactNode }

/** iOS-style segmented control; the white thumb slides to the chosen option. */
export function Segmented<T extends string>({ options, value, onChange, label }: {
  options: Option<T>[]; value: T; onChange: (v: T) => void; label: string;
}) {
  const id = useId();
  return (
    <div className="segmented" role="tablist" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} role="tab" type="button" aria-selected={o.value === value} onClick={() => onChange(o.value)}>
          {o.value === value && (
            <motion.span layoutId={`thumb-${id}`} className="thumb" style={{ inset: 0 }} transition={{ type: "spring", stiffness: 500, damping: 38 }} />
          )}
          <span style={{ position: "relative", display: "inline-flex", gap: 6, alignItems: "center" }}>{o.label}</span>
        </button>
      ))}
    </div>
  );
}
