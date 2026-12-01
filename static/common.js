"use strict";

// Builds DOM nodes. Text always goes through text nodes, never innerHTML, so patient-entered text can't inject markup.
function h(tag, attrs = {}, ...children) {
  const svg = ["svg", "g", "path", "rect", "text", "line", "polygon", "title"].includes(tag);
  const el = svg ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.setAttribute("class", v);
    else if (k === "style") el.style.cssText = v; // CSSOM, allowed by the CSP (style attributes are not)
    else if (k in el && !svg && typeof v !== "string") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const c of children.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

async function api(path, { method = "GET", json, form } = {}) {
  const opts = { method, headers: { "X-Requested-With": "bitewing" }, credentials: "same-origin" };
  if (json) { opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(json); }
  if (form) opts.body = form;
  const res = await fetch(path, opts);
  const body = res.headers.get("content-type")?.includes("json") ? await res.json() : null;
  if (!res.ok) {
    const detail = body?.detail;
    const msg = typeof detail === "string" ? detail
      : Array.isArray(detail) ? "Check the highlighted details and try again." : `The server returned an error (${res.status}).`;
    throw Object.assign(new Error(msg), { status: res.status });
  }
  return body;
}

const FINDING_COLORS = {
  "Tooth Fracture": "var(--red)",
  "Periapical Lesion": "var(--violet)",
  "Retained Root": "var(--pink)",
  "Dental Caries": "var(--amber)",
  "Impacted Third Molar": "var(--blue)",
  "Endodontically Treated Tooth": "var(--green)",
  "Missing Tooth": "var(--grey)",
};
const FINDING_WORDS = {
  "Tooth Fracture": "Fracture",
  "Periapical Lesion": "Periapical lesion",
  "Retained Root": "Retained root",
  "Dental Caries": "Caries",
  "Impacted Third Molar": "Impacted wisdom tooth",
  "Endodontically Treated Tooth": "Root canal treated",
  "Missing Tooth": "Missing tooth",
};

const PHOTO_COLORS = {
  "Possible cavity": "var(--red)",
  "Existing filling": "var(--blue)",
  "Existing crown": "var(--violet)",
  "Worn enamel": "var(--amber)",
};

function photoOverlay(findings) {
  const svg = h("svg", { viewBox: "0 0 1 1", preserveAspectRatio: "none", "aria-hidden": "true" });
  for (const f of findings) {
    if (!f.polygon) continue;
    svg.append(h("polygon", {
      points: f.polygon.map((p) => p.join(",")).join(" "),
      fill: "none", style: `stroke:${PHOTO_COLORS[f.plain] || "#fff"}`, "stroke-width": "2", "vector-effect": "non-scaling-stroke",
    }));
  }
  return svg;
}

function fmtDate(unix) {
  return new Date(unix * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
function fmtTime(unix) {
  return new Date(unix * 1000).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}
