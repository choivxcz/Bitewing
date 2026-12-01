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

// Stroke icons on a 24px grid, drawn for this app
const ICONS = {
  users: "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z|M2 21c0-3.9 3.1-6.5 7-6.5s7 2.6 7 6.5|M16 3.6a4 4 0 0 1 0 7.3|M22 21c0-3-1.7-5.2-4.3-6.1",
  inbox: "M3 13h5l2 3h4l2-3h5|M5.4 5h13.2L21 13v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6z",
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z|M20.5 20.5 16 16",
  upload: "M12 15V4|M7 8.5 12 4l5 4.5|M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4",
  plus: "M12 5v14|M5 12h14",
  minus: "M5 12h14",
  fit: "M4 9V5a1 1 0 0 1 1-1h4|M20 9V5a1 1 0 0 0-1-1h-4|M4 15v4a1 1 0 0 0 1 1h4|M20 15v4a1 1 0 0 1-1 1h-4",
  sliders: "M4 7h10|M18 7h2|M16 5v4|M4 17h4|M12 17h8|M10 15v4",
  layers: "M12 3 2.5 8 12 13l9.5-5z|M2.5 13 12 18l9.5-5",
  hash: "M9 4 7 20|M17 4l-2 16|M4 9h16|M3 15h16",
  check: "M5 12.5 10 17 19 7",
  x: "M6 6l12 12|M18 6 6 18",
  undo: "M9 14 4 9l5-5|M4 9h10a6 6 0 0 1 0 12h-3",
  phone: "M5 4h3.5l2 5-2.5 1.6a11 11 0 0 0 5.4 5.4L15 13.5l5 2V19a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z",
  keyboard: "M3 7a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z|M7 10h.01|M11 10h.01|M15 10h.01|M8 14h8",
  logout: "M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3|M10 16l4-4-4-4|M14 12H4",
  image: "M4 5h16v14H4z|M8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z|M20 15l-5-5L5 19",
  camera: "M4 8a1 1 0 0 1 1-1h2.5L9 5h6l1.5 2H19a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z|M12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z",
  sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z|M12 2v2|M12 20v2|M4.9 4.9l1.4 1.4|M17.7 17.7l1.4 1.4|M2 12h2|M20 12h2|M4.9 19.1l1.4-1.4|M17.7 6.3l1.4-1.4",
  smile: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z|M8 14s1.5 2 4 2 4-2 4-2|M9 9.5h.01|M15 9.5h.01",
  ruler: "M4 16 16 4l4 4L8 20z|M8 12l2 2|M11 9l2 2|M14 6l2 2",
  ok: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z|M8 12.5l3 3 5-6",
  gum: "M4 10c2-3 4.5-4 8-4s6 1 8 4|M6 10v3a2 2 0 0 0 4 0v-2|M10 11v2a2 2 0 0 0 4 0v-2|M14 11v2a2 2 0 0 0 4 0v-3",
  face: "M12 21c4.5 0 7-3.6 7-9s-2.5-9-7-9-7 3.6-7 9 2.5 9 7 9z|M5.5 14c1.5 1 2.5 1.5 3.5 1.5|M9 10h.01|M15 10h.01",
  arrowLeft: "M15 6l-6 6 6 6",
  copy: "M9 9h11v11H9z|M15 9V4H4v11h5",
  panel: "M4 5h16v14H4z|M9.5 5v14",
  printer: "M7 9V3h10v6|M7 17H4v-7a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v7h-3|M7 14h10v7H7z",
};
const TOOTH_MARK = "M7.4 3.2c1.6 0 2.4.8 4.6.8s3-.8 4.6-.8c2.6 0 4.4 2 4.4 5 0 3.6-1.6 5.1-2.2 8.4-.5 2.8-1.1 4.4-2.4 4.4-1.6 0-1.6-5.2-4.4-5.2s-2.8 5.2-4.4 5.2c-1.3 0-1.9-1.6-2.4-4.4C4.6 13.3 3 11.8 3 8.2c0-3 1.8-5 4.4-5z";

function icon(name, cls = "icon") {
  const svg = h("svg", { class: cls, viewBox: "0 0 24 24", "aria-hidden": "true" });
  for (const d of ICONS[name].split("|")) svg.append(h("path", { d }));
  return svg;
}

function brandMark() {
  const svg = h("svg", { viewBox: "0 0 24 24", "aria-hidden": "true" });
  svg.append(h("path", { d: TOOTH_MARK, fill: "currentColor" }));
  return svg;
}

const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() || "").join("");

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
