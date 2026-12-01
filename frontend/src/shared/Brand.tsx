import type { PhotoFinding } from "../lib/api";
import { PHOTO_COLORS } from "../lib/dental";

export function ToothMark({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M7.4 3.2c1.6 0 2.4.8 4.6.8s3-.8 4.6-.8c2.6 0 4.4 2 4.4 5 0 3.6-1.6 5.1-2.2 8.4-.5 2.8-1.1 4.4-2.4 4.4-1.6 0-1.6-5.2-4.4-5.2s-2.8 5.2-4.4 5.2c-1.3 0-1.9-1.6-2.4-4.4C4.6 13.3 3 11.8 3 8.2c0-3 1.8-5 4.4-5z" />
    </svg>
  );
}

/** Outlines the photo model drew, on top of the photo. */
export function PhotoCheck({ src, findings, alt }: { src: string; findings: PhotoFinding[]; alt: string }) {
  const kinds = [...new Set(findings.map((f) => f.plain))];
  return (
    <div style={{ display: "grid", gap: 10 }}>
      <div className="photo-check">
        <img src={src} alt={alt} />
        <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true">
          {findings.filter((f) => f.polygon).map((f, i) => (
            <polygon key={i} points={f.polygon!.map((p) => p.join(",")).join(" ")} fill="none"
              style={{ stroke: PHOTO_COLORS[f.plain] ?? "#fff" }} strokeWidth={2.5} vectorEffect="non-scaling-stroke" />
          ))}
        </svg>
      </div>
      {kinds.length > 0 && (
        <ul className="legend">
          {kinds.map((k) => <li key={k}><span className="dot" style={{ ["--hue" as string]: PHOTO_COLORS[k] ?? "#999" }} />{k}</li>)}
        </ul>
      )}
    </div>
  );
}
