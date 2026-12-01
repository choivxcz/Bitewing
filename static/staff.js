"use strict";

const root = document.getElementById("root");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const state = {
  user: null, view: "patients",
  patients: [], patient: null, study: null,
  selectedTooth: null, activeFinding: null,
  showTeeth: false, showFindings: true,
  zoom: { s: 1, x: 0, y: 0 },
  look: { brightness: 100, contrast: 100, invert: false },
  fresh: false, // true right after an X-ray is read: boxes animate in once
  queue: [], queueFilter: "all", lastNewCount: null,
};
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// ---------------------------------------------------------------- toasts and tooltip

const toasts = h("div", { class: "toasts", role: "status", "aria-live": "polite" });
const tip = h("div", { class: "tip", role: "tooltip", hidden: true });
document.body.append(toasts, tip);

function toast(message, { action, tone } = {}) {
  const el = h("div", { class: `toast${tone ? ` ${tone}` : ""}` }, h("span", {}, message));
  const dismiss = () => { el.classList.add("out"); setTimeout(() => el.remove(), reduceMotion ? 0 : 180); };
  if (action) el.append(h("button", { class: "toast-action", onclick: () => { dismiss(); action.fn(); } }, action.label));
  toasts.append(el);
  while (toasts.children.length > 3) toasts.firstChild.remove();
  setTimeout(dismiss, action ? 6000 : 3500);
}

function showTip(lines, x, y) {
  tip.replaceChildren(...lines.map((l, i) => h(i ? "div" : "strong", {}, l)));
  tip.hidden = false;
  tip.style.left = `${Math.min(x + 14, innerWidth - tip.offsetWidth - 8)}px`;
  tip.style.top = `${y + 18}px`;
}
const hideTip = () => { tip.hidden = true; };

// ---------------------------------------------------------------- boot and sign-in

async function boot() {
  try {
    state.user = await api("/api/me");
    renderApp();
  } catch (e) {
    if (e.status === 401) renderLogin(); else root.replaceChildren(h("p", { class: "error" }, e.message));
  }
}

function renderLogin() {
  const err = h("p", { class: "error", role: "alert", hidden: true });
  const submit = h("button", { class: "btn", type: "submit" }, "Sign in");
  const form = h("form", { novalidate: true },
    h("div", {}, h("p", { class: "wordmark" }, "Bitewing"), h("h1", {}, "Sign in")),
    h("div", { class: "field" }, h("label", { for: "u" }, "Username"),
      h("input", { type: "text", id: "u", name: "username", autocomplete: "username", required: true })),
    h("div", { class: "field" }, h("label", { for: "p" }, "Password"),
      h("input", { type: "password", id: "p", name: "password", autocomplete: "current-password", required: true })),
    err, submit);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    err.hidden = true;
    busy(submit, true, "Signing in");
    try {
      await api("/api/login", { method: "POST", json: { username: form.username.value.trim().toLowerCase(), password: form.password.value } });
      boot();
    } catch (ex) {
      err.textContent = ex.message;
      err.hidden = false;
      form.classList.remove("shake");
      void form.offsetWidth; // restart the animation
      form.classList.add("shake");
      busy(submit, false, "Sign in");
    }
  });
  root.replaceChildren(h("main", { class: "login" }, form));
  form.username.focus();
}

function busy(button, on, label) {
  button.disabled = on;
  button.replaceChildren(...(on ? [h("span", { class: "spinner", "aria-hidden": "true" })] : []), label);
}

async function signOut() {
  await api("/api/logout", { method: "POST" }).catch(() => {});
  location.reload();
}

// ---------------------------------------------------------------- shell

function renderApp() {
  const tab = (view, label, extra) => h("button", {
    class: "tab", "aria-current": state.view === view ? "page" : false,
    onclick: () => { state.view = view; renderApp(); },
  }, label, extra);
  const count = h("span", { class: "count num", id: "new-count", hidden: true });
  root.replaceChildren(
    h("header", { class: "topbar" },
      h("span", { class: "wordmark" }, "Bitewing"),
      h("nav", { "aria-label": "Sections" }, tab("patients", "Patients"), tab("requests", "Patient requests", count)),
      h("div", { class: "who" },
        h("button", { class: "btn btn-quiet btn-small", onclick: openHelp, "aria-keyshortcuts": "?" }, "Shortcuts"),
        h("span", {}, state.user.display_name),
        h("button", { class: "btn btn-quiet btn-small", onclick: signOut }, "Sign out"))),
    h("main", { id: "view" }));
  refreshNewCount();
  if (state.view === "patients") renderPatients(); else renderQueue();
}

async function refreshNewCount() {
  const el = document.getElementById("new-count");
  if (!el) return;
  try {
    state.queue = await api("/api/triage");
  } catch (e) {
    if (e.status === 401) location.reload();
    return;
  }
  const n = state.queue.filter((t) => t.status === "new").length;
  el.textContent = n;
  el.hidden = n === 0;
  el.setAttribute("aria-label", `${n} new`);
  if (state.lastNewCount !== null && n > state.lastNewCount) {
    el.classList.remove("pulse");
    void el.offsetWidth;
    el.classList.add("pulse");
    const more = n - state.lastNewCount;
    toast(`${more} new patient request${more > 1 ? "s" : ""}`, state.view === "requests" ? {} : {
      action: { label: "View", fn: () => { state.view = "requests"; renderApp(); } },
    });
    if (state.view === "requests") renderQueueBody();
  }
  state.lastNewCount = n;
}
setInterval(refreshNewCount, 60_000);

function openHelp() {
  const keys = [
    ["J", "Next finding"], ["K", "Previous finding"], ["C", "Confirm the selected finding"],
    ["X", "Reject the selected finding"], ["U", "Undo the decision on the selected finding"],
    ["F", "Zoom to the selected finding"], ["+ and -", "Zoom in and out"], ["0", "Fit the X-ray to the screen"],
    ["Esc", "Clear the selection"], ["/", "Search patients"], ["?", "Show this list"],
  ];
  const d = h("dialog", { class: "help", "aria-labelledby": "help-title" },
    h("div", { class: "panel-head" }, h("h2", { id: "help-title" }, "Keyboard shortcuts"),
      h("button", { class: "btn btn-quiet btn-small", onclick: () => d.close() }, "Close")),
    h("table", {}, h("tbody", {}, keys.map(([k, what]) => h("tr", {}, h("td", {}, h("kbd", {}, k)), h("td", {}, what))))));
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  d.showModal();
}

// ---------------------------------------------------------------- patients

async function renderPatients() {
  const list = h("ul", { id: "patient-list", "aria-busy": "true" },
    [1, 2, 3, 4].map(() => h("li", { class: "skeleton", "aria-hidden": "true" })));
  const search = h("input", { type: "search", placeholder: "Search by name", "aria-label": "Search patients",
    "aria-keyshortcuts": "/", oninput: (e) => loadPatients(e.target.value) });
  const addForm = h("form", { class: "add-patient", hidden: true, novalidate: true },
    h("div", { class: "field" }, h("label", { for: "np-name" }, "Full name"), h("input", { type: "text", id: "np-name", name: "name", required: true, maxlength: "120" })),
    h("div", { class: "pair" },
      h("div", { class: "field" }, h("label", { for: "np-year" }, "Birth year"), h("input", { type: "number", id: "np-year", name: "birth_year", min: "1900", max: "2100" })),
      h("div", { class: "field" }, h("label", { for: "np-phone" }, "Phone"), h("input", { type: "tel", id: "np-phone", name: "phone" }))),
    h("p", { class: "error", role: "alert", hidden: true }),
    h("button", { class: "btn", type: "submit" }, "Save patient"));
  addForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = addForm.elements;
    const err = addForm.querySelector(".error");
    err.hidden = true;
    if (!f.name.value.trim()) { err.textContent = "Enter the patient's name."; err.hidden = false; f.name.focus(); return; }
    try {
      const { id } = await api("/api/patients", { method: "POST", json: {
        name: f.name.value, birth_year: f.birth_year.value ? Number(f.birth_year.value) : null, phone: f.phone.value || null } });
      toast(`Added ${f.name.value.trim()}`);
      addForm.reset();
      addForm.hidden = true;
      await loadPatients(search.value);
      openPatient(id);
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });

  const chart = h("section", { class: "chart", id: "chart" });
  wireDrop(chart);
  document.getElementById("view").replaceChildren(
    h("div", { class: "workspace" },
      h("aside", { class: "roster", "aria-label": "Patients" },
        h("div", { class: "field" }, search),
        h("button", { class: "btn btn-quiet", "aria-expanded": "false", onclick: (e) => {
          addForm.hidden = !addForm.hidden;
          e.currentTarget.setAttribute("aria-expanded", String(!addForm.hidden));
          if (!addForm.hidden) addForm.elements.name.focus();
        } }, "Add patient"),
        addForm, list),
      chart));
  await loadPatients("");
  if (state.patient) openPatient(state.patient.id); else renderNoPatient();
}

async function loadPatients(q) {
  state.patients = await api(`/api/patients?q=${encodeURIComponent(q)}`);
  const list = document.getElementById("patient-list");
  if (!list) return;
  list.removeAttribute("aria-busy");
  list.replaceChildren(...state.patients.map((p) => h("li", {},
    h("button", { "aria-current": state.patient?.id === p.id ? "true" : false, onclick: () => openPatient(p.id) },
      h("span", {}, p.name),
      h("small", {}, p.study_count ? `${p.study_count} X-ray${p.study_count > 1 ? "s" : ""}` : "No X-rays yet")))));
  if (!state.patients.length) list.replaceChildren(h("li", { class: "muted roster-empty" }, q ? "No patient matches that name." : "No patients yet. Add your first one above."));
}

function renderNoPatient() {
  state.study = null;
  document.getElementById("chart").replaceChildren(h("div", { class: "empty" },
    h("h2", {}, "Choose a patient"),
    h("p", { class: "muted" }, "Pick someone from the list, or add a new patient to upload their panoramic X-ray.")));
}

async function openPatient(id) {
  state.patient = await api(`/api/patients/${id}`);
  state.study = null;
  loadPatients(document.querySelector(".roster input[type=search]")?.value || "");
  const p = state.patient;
  const fileInput = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true,
    onchange: (e) => { if (e.target.files[0]) uploadXray(e.target.files[0]); e.target.value = ""; } });
  const facts = [p.birth_year && `Born ${p.birth_year}`, p.phone].filter(Boolean).join(", ");
  document.getElementById("chart").replaceChildren(
    h("div", { class: "drop-overlay", "aria-hidden": "true" }, h("p", {}, `Drop the X-ray to add it to ${p.name}'s chart`)),
    h("div", { class: "chart-head" },
      h("div", {}, h("h1", {}, p.name), facts && h("p", { class: "facts" }, facts)),
      h("div", { class: "actions" }, fileInput,
        h("span", { class: "hint drop-hint" }, "or drop a file here"),
        h("button", { class: "btn", id: "upload-btn", onclick: () => fileInput.click() }, "Upload X-ray"))),
    h("div", { class: "visits", id: "visits" }),
    h("div", { id: "study" }));
  renderVisits();
  if (p.studies.length) openStudy(p.studies[0].id);
  else document.getElementById("study").replaceChildren(h("div", { class: "empty" },
    h("h2", {}, "No X-rays yet"),
    h("p", { class: "muted" }, "Upload or drop a panoramic X-ray. Teeth are numbered and possible problems are marked for you to confirm or reject.")));
}

function wireDrop(zone) {
  let depth = 0;
  const has = (e) => state.patient && [...(e.dataTransfer?.types || [])].includes("Files");
  zone.addEventListener("dragenter", (e) => { if (has(e)) { depth++; zone.classList.add("dropping"); } });
  zone.addEventListener("dragover", (e) => { if (has(e)) e.preventDefault(); });
  zone.addEventListener("dragleave", () => { if (--depth <= 0) { depth = 0; zone.classList.remove("dropping"); } });
  zone.addEventListener("drop", (e) => {
    if (!has(e)) return;
    e.preventDefault();
    depth = 0;
    zone.classList.remove("dropping");
    const file = e.dataTransfer.files[0];
    if (file) uploadXray(file);
  });
}

function renderVisits() {
  const v = document.getElementById("visits");
  v.replaceChildren(...state.patient.studies.map((s) => h("button", {
    "aria-current": state.study?.id === s.id ? "true" : false, onclick: () => openStudy(s.id),
  }, fmtDate(s.created_at))));
}

async function uploadXray(file) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
    toast("That file isn't an X-ray image. Use PNG, JPEG or WebP.", { tone: "error" });
    return;
  }
  const btn = document.getElementById("upload-btn");
  const previous = state.study;
  busy(btn, true, "Reading");
  const stop = showReading(file);
  try {
    const form = new FormData();
    form.append("xray", file);
    const study = await api(`/api/patients/${state.patient.id}/studies`, { method: "POST", form });
    state.patient.studies.unshift({ id: study.id, created_at: study.created_at });
    stop();
    state.fresh = true;
    showStudy(study);
    const n = study.findings.length;
    toast(n ? `${study.teeth.length} teeth numbered, ${n} finding${n > 1 ? "s" : ""} to review` : `${study.teeth.length} teeth numbered, nothing flagged`);
  } catch (e) {
    stop();
    if (previous) showStudy(previous); else openPatient(state.patient.id);
    toast(e.message, { tone: "error" });
  } finally {
    busy(btn, false, "Upload X-ray");
  }
}

// The panoramic sweep: shown while the models read the X-ray
function showReading(file) {
  const url = URL.createObjectURL(file);
  const elapsed = h("span", { class: "num" }, "0 s");
  const t0 = Date.now();
  const timer = setInterval(() => { elapsed.textContent = `${Math.round((Date.now() - t0) / 1000)} s`; }, 1000);
  document.getElementById("study").replaceChildren(
    h("div", { class: "film reading", "aria-busy": "true" },
      h("div", { class: "film-frame" },
        h("img", { src: url, alt: "" }),
        h("div", { class: "sweep", "aria-hidden": "true" }),
        h("p", { class: "reading-status", role: "status" }, "Numbering teeth and looking for findings ", elapsed))));
  return () => { clearInterval(timer); URL.revokeObjectURL(url); };
}

async function openStudy(id) {
  try {
    showStudy(await api(`/api/studies/${id}`));
  } catch (e) { toast(e.message, { tone: "error" }); }
}

// ---------------------------------------------------------------- one X-ray: lightbox, tooth chart, findings, report

function showStudy(study) {
  state.study = study;
  state.selectedTooth = null;
  state.activeFinding = null;
  state.zoom = { s: 1, x: 0, y: 0 };
  renderVisits();
  const toggle = (key, label) => h("label", {},
    h("input", { type: "checkbox", checked: state[key], onchange: (e) => { state[key] = e.target.checked; drawOverlay(); } }), label);
  const slider = (key, label) => h("label", {}, label,
    h("input", { type: "range", min: "50", max: "180", value: String(state.look[key]), "aria-label": label,
      oninput: (e) => { state.look[key] = Number(e.target.value); applyLook(); } }));
  const img = h("img", { src: `/api/images/${study.image_file}`, alt: `Panoramic X-ray of ${state.patient.name}`, draggable: "false" });
  // Only the image is scaled; the overlay's viewBox follows it, so outlines and labels stay sharp at any zoom
  const frame = h("div", { class: "film-frame", id: "film-frame" }, img,
    h("svg", { id: "overlay", viewBox: `0 0 ${study.width} ${study.height}`, preserveAspectRatio: "none", "aria-hidden": "true" }));
  wireZoom(frame);
  document.getElementById("study").replaceChildren(
    h("div", { class: "film" },
      h("div", { class: "film-tools" },
        h("div", { class: "tool-group" }, toggle("showFindings", "Findings"), toggle("showTeeth", "Tooth numbers")),
        h("div", { class: "tool-group" }, slider("brightness", "Brightness"), slider("contrast", "Contrast"),
          h("label", {}, h("input", { type: "checkbox", checked: state.look.invert, onchange: (e) => { state.look.invert = e.target.checked; applyLook(); } }), "Invert")),
        h("div", { class: "tool-group zoom-tools" },
          h("button", { class: "icon-btn", "aria-label": "Zoom out", onclick: () => zoomBy(1 / 1.5) }, "−"),
          h("span", { class: "num", id: "zoom-level" }, "100%"),
          h("button", { class: "icon-btn", "aria-label": "Zoom in", onclick: () => zoomBy(1.5) }, "+"),
          h("button", { class: "btn btn-small film-btn", onclick: fit }, "Fit"))),
      frame),
    h("div", { class: "split" },
      h("div", { class: "panel odontogram" },
        h("div", { class: "panel-head" }, h("h2", {}, "Tooth chart"), h("span", { class: "hint" }, "Select a tooth to zoom to it")),
        h("div", { id: "odontogram" }), legend()),
      h("div", { class: "panel" },
        h("div", { class: "panel-head" }, h("h2", {}, "Findings to review"), h("span", { class: "hint num", id: "review-progress" })),
        h("div", { class: "progress", "aria-hidden": "true" }, h("span", { id: "progress-bar" })),
        h("div", { id: "findings" }),
        h("p", { class: "hint keys" }, h("kbd", {}, "J"), " ", h("kbd", {}, "K"), " move, ",
          h("kbd", {}, "C"), " confirm, ", h("kbd", {}, "X"), " reject, ", h("kbd", {}, "F"), " zoom"))),
    h("div", { class: "panel printable", id: "report-panel" }));
  applyLook();
  redraw();
  if (state.fresh) setTimeout(() => { state.fresh = false; }, 1600);
}

function legend() {
  return h("ul", { class: "legend" }, Object.entries(FINDING_WORDS).map(([k, w]) =>
    h("li", {}, h("span", { class: "swatch", style: `background:${FINDING_COLORS[k]}` }), w)),
    h("li", {}, h("span", { class: "swatch swatch-unseen" }), "Not seen on X-ray"));
}

function redraw() {
  drawOverlay();
  drawOdontogram();
  drawFindings();
  drawReport();
}

const live = (f) => f.status !== "rejected";
const PRIORITY = Object.keys(FINDING_COLORS); // listed most serious first: the chart colours a tooth by its worst finding
const ordered = () => [...state.study.findings].sort((a, b) => (a.fdi ?? 99) - (b.fdi ?? 99) || a.id - b.id);
const findingById = (id) => state.study.findings.find((f) => f.id === id);

function applyLook() {
  const img = document.querySelector("#film-frame img");
  const l = state.look;
  if (img) img.style.filter = `brightness(${l.brightness}%) contrast(${l.contrast}%)${l.invert ? " invert(1)" : ""}`;
}

function drawOverlay() {
  const svg = document.getElementById("overlay");
  if (!svg) return;
  const s = state.study, W = s.width, H = s.height;
  const active = state.activeFinding, sel = state.selectedTooth;
  const label = "font-size:var(--fs);stroke-width:var(--sw)"; // set per zoom level in positionLabels()
  const nodes = [];
  if (state.showTeeth) for (const t of s.teeth) {
    const dim = sel && sel !== t.fdi ? " dim" : "";
    nodes.push(h("rect", { x: t.box[0] * W, y: t.box[1] * H, width: (t.box[2] - t.box[0]) * W, height: (t.box[3] - t.box[1]) * H, class: `tooth-box${dim}` }),
      h("text", { "data-kind": "tooth", "data-bx": t.box[0] * W, "data-by": t.box[1] * H, class: dim.trim(), style: `fill:#dbe6e2;${label}` }, t.fdi));
  }
  if (state.showFindings) for (const f of s.findings) {
    const isLit = active != null ? f.id === active : sel ? f.fdi === sel : false;
    const dim = (active != null || sel) && !isLit ? " dim" : "";
    const color = FINDING_COLORS[f.label];
    const rect = h("rect", {
      x: f.box[0] * W, y: f.box[1] * H, width: (f.box[2] - f.box[0]) * W, height: (f.box[3] - f.box[1]) * H,
      class: `finding-box ${f.status}${dim}${isLit ? " lit" : ""}${state.fresh ? " enter" : ""}`, "data-id": f.id,
      style: `stroke:${color}${state.fresh ? `;animation-delay:${(0.15 + f.box[0] * 0.9).toFixed(2)}s` : ""}`,
      onmouseenter: () => linkHover(f.id, true), onmouseleave: () => linkHover(f.id, false),
      onclick: () => { if (!drag.moved) setActive(f.id); },
    });
    nodes.push(rect);
    if (live(f)) nodes.push(h("text", { "data-kind": "finding", "data-bx": f.box[0] * W, "data-by": f.box[1] * H, class: `${dim.trim()}${state.fresh ? " enter-text" : ""}`,
      style: `fill:${color};${label}${state.fresh ? `;animation-delay:${(0.3 + f.box[0] * 0.9).toFixed(2)}s` : ""}` },
      isLit ? `${f.fdi ?? "?"} ${FINDING_WORDS[f.label] || f.label}` : `${f.fdi ?? "?"}`));
  }
  svg.replaceChildren(...nodes);
  positionLabels();
}

// Keeps label text and its offset from the box the same size on screen at every zoom level
function positionLabels() {
  const svg = document.getElementById("overlay");
  if (!svg) return;
  const W = state.study.width, z = state.zoom.s;
  svg.style.setProperty("--fs", `${W / 75 / z}px`);
  svg.style.setProperty("--sw", `${W / 300 / z}px`);
  for (const t of svg.querySelectorAll("text")) {
    const bx = Number(t.dataset.bx), by = Number(t.dataset.by);
    const tooth = t.dataset.kind === "tooth";
    t.setAttribute("x", tooth ? bx + W / 300 / z : bx);
    t.setAttribute("y", tooth ? by + W / 70 / z : by - W / 250 / z);
  }
}

// Hovering a row lights its box on the X-ray and the other way round
function linkHover(id, on) {
  document.querySelectorAll(`[data-id="${id}"]`).forEach((el) => el.classList.toggle("hover", on));
}

// ---------------------------------------------------------------- zoom and pan

const drag = { on: false, moved: false, sx: 0, sy: 0, ox: 0, oy: 0 };

function frameRect() { return document.getElementById("film-frame").getBoundingClientRect(); }

function clamped({ s, x, y }) {
  const r = frameRect(), ns = clamp(s, 1, 8);
  return { s: ns, x: clamp(x, r.width * (1 - ns), 0), y: clamp(y, r.height * (1 - ns), 0) };
}

function applyZoom() {
  const frame = document.getElementById("film-frame");
  if (!frame) return;
  const z = state.zoom, r = frameRect(), st = state.study;
  frame.querySelector("img").style.transform = `translate(${z.x}px, ${z.y}px) scale(${z.s})`;
  // the overlay shows the same window of the X-ray as the scaled image
  document.getElementById("overlay").setAttribute("viewBox",
    `${(-z.x / z.s) * (st.width / r.width)} ${(-z.y / z.s) * (st.height / r.height)} ${st.width / z.s} ${st.height / z.s}`);
  positionLabels();
  document.getElementById("zoom-level").textContent = `${Math.round(z.s * 100)}%`;
  frame.classList.toggle("zoomed", z.s > 1.001);
}

let zoomFrame = 0;
function zoomTo(target, animate = true) {
  cancelAnimationFrame(zoomFrame);
  target = clamped(target);
  if (!animate || reduceMotion) { state.zoom = target; return applyZoom(); }
  const from = { ...state.zoom }, t0 = performance.now(), D = 340;
  const tick = (now) => {
    const k = Math.min(1, (now - t0) / D), e = 1 - (1 - k) ** 3; // ease-out
    state.zoom = { s: from.s + (target.s - from.s) * e, x: from.x + (target.x - from.x) * e, y: from.y + (target.y - from.y) * e };
    applyZoom();
    if (k < 1) zoomFrame = requestAnimationFrame(tick);
  };
  zoomFrame = requestAnimationFrame(tick);
}

function zoomAt(px, py, factor, animate) {
  const z = state.zoom, ns = clamp(z.s * factor, 1, 8);
  zoomTo({ s: ns, x: px - (px - z.x) * (ns / z.s), y: py - (py - z.y) * (ns / z.s) }, animate);
}

function zoomBy(factor) {
  const r = frameRect();
  zoomAt(r.width / 2, r.height / 2, factor, true);
}

function fit() {
  zoomTo({ s: 1, x: 0, y: 0 });
}

function focusBox(b) {
  const r = frameRect();
  const s = clamp(Math.min(0.3 / (b[2] - b[0]), 0.5 / (b[3] - b[1])), 1, 5);
  zoomTo({ s, x: r.width / 2 - ((b[0] + b[2]) / 2) * r.width * s, y: r.height / 2 - ((b[1] + b[3]) / 2) * r.height * s });
}
addEventListener("resize", () => { if (document.getElementById("film-frame")) zoomTo(state.zoom, false); });

function wireZoom(frame) {
  frame.addEventListener("wheel", (e) => {
    e.preventDefault();
    const r = frame.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.2 : 1 / 1.2, false);
  }, { passive: false });
  frame.addEventListener("pointerdown", (e) => {
    drag.moved = false;
    if (state.zoom.s <= 1 || e.button !== 0) return;
    Object.assign(drag, { on: true, sx: e.clientX, sy: e.clientY, ox: state.zoom.x, oy: state.zoom.y });
    frame.setPointerCapture(e.pointerId);
    frame.classList.add("panning");
  });
  frame.addEventListener("pointermove", (e) => {
    if (!drag.on) return;
    const dx = e.clientX - drag.sx, dy = e.clientY - drag.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) drag.moved = true;
    zoomTo({ s: state.zoom.s, x: drag.ox + dx, y: drag.oy + dy }, false);
  });
  const end = () => { drag.on = false; frame.classList.remove("panning"); };
  frame.addEventListener("pointerup", end);
  frame.addEventListener("pointercancel", end);
  frame.addEventListener("dblclick", (e) => {
    if (state.zoom.s > 1) return fit();
    const r = frame.getBoundingClientRect();
    zoomAt(e.clientX - r.left, e.clientY - r.top, 2.5, true);
  });
}

// ---------------------------------------------------------------- selection

function setActive(id, { zoom = false, scroll = true } = {}) {
  const f = findingById(id);
  if (!f) return;
  state.activeFinding = id;
  state.selectedTooth = f.fdi ?? null;
  drawOverlay();
  drawOdontogram();
  drawFindings();
  if (scroll) document.querySelector(`tr[data-id="${id}"]`)?.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
  if (zoom) focusBox(f.box);
}

function clearSelection() {
  state.activeFinding = null;
  state.selectedTooth = null;
  fit();
  drawOdontogram();
  drawFindings();
}

function selectTooth(fdi, fromKeyboard = false) {
  const off = state.selectedTooth === fdi && state.activeFinding == null;
  state.selectedTooth = off ? null : fdi;
  state.activeFinding = null;
  const tooth = state.study.teeth.find((t) => t.fdi === fdi);
  const first = ordered().find((f) => f.fdi === fdi);
  if (off) fit(); else if (first) focusBox(first.box); else if (tooth) focusBox(tooth.box); else drawOverlay();
  drawOdontogram();
  drawFindings();
  if (fromKeyboard) document.querySelector(`.tooth[data-fdi="${fdi}"]`)?.focus();
}

function step(dir) {
  const list = ordered();
  if (!list.length) return;
  const i = list.findIndex((f) => f.id === state.activeFinding);
  const next = i < 0 ? list[dir > 0 ? 0 : list.length - 1] : list[clamp(i + dir, 0, list.length - 1)];
  setActive(next.id, { zoom: state.zoom.s > 1 });
}

function reviewActive(status) {
  if (state.activeFinding == null) {
    const first = ordered().find((f) => f.status === "pending") || ordered()[0];
    if (!first) return;
    return setActive(first.id);
  }
  const id = state.activeFinding;
  review(id, status, { advance: status !== "pending" });
}

// ---------------------------------------------------------------- tooth chart

// Tooth outlines are drawn upper-arch style (roots up), lower arch is the same shape flipped.
function toothPath(w, n) {
  const roots = n >= 6
    ? `M${.05 * w},34 L${.12 * w},6 Q${.22 * w},0 ${.32 * w},6 L${.45 * w},26 Q${.5 * w},29 ${.55 * w},26 L${.68 * w},6 Q${.78 * w},0 ${.88 * w},6 L${.95 * w},34`
    : `M${.08 * w},34 L${.3 * w},4 Q${.5 * w},-2 ${.7 * w},4 L${.92 * w},34`;
  const sideR = `C${w + 1},44 ${w},56 ${.9 * w},62`;
  const edge = n <= 2 ? `L${.1 * w},64` : n === 3 ? `L${.5 * w},71 L${.1 * w},62` : `Q${.5 * w},70 ${.1 * w},62`;
  const start = n >= 6 ? .05 * w : .08 * w;
  return `${roots} ${sideR} ${edge} C0,56 -1,44 ${start},34 Z`;
}

const WIDTH = { 1: 24, 2: 20, 3: 22, 4: 21, 5: 21, 6: 30, 7: 29, 8: 27 };
const GAP = 3;
const QUADRANT_WORDS = { 1: "upper right", 2: "upper left", 3: "lower left", 4: "lower right" };
const TOOTH_WORDS = { 1: "central incisor", 2: "lateral incisor", 3: "canine", 4: "first premolar", 5: "second premolar", 6: "first molar", 7: "second molar", 8: "wisdom tooth" };
const toothWords = (fdi) => `${QUADRANT_WORDS[Math.floor(fdi / 10)]} ${TOOTH_WORDS[fdi % 10]}`;

function drawOdontogram() {
  const s = state.study;
  const seen = new Set(s.teeth.map((t) => t.fdi));
  const byTooth = {};
  for (const f of s.findings.filter(live)) (byTooth[f.fdi] ||= []).push(f);
  const side = Object.values(WIDTH).reduce((a, b) => a + b + GAP, 0);
  const PAD = 38; // room for the Right / Left markers beside the arches
  const mid = PAD + side + 7, total = mid + 7 + side + PAD;
  const svg = h("svg", { viewBox: `0 0 ${total} 214`, role: "group", "aria-label": "Tooth chart, patient's right on the left" });
  svg.append(h("line", { class: "midline", x1: mid, y1: 4, x2: mid, y2: 210 }),
    h("text", { class: "side", x: PAD - 8, y: 114, "text-anchor": "end" }, "Right"),
    h("text", { class: "side", x: total - PAD + 8, y: 114 }, "Left"));

  const place = (q, n) => { // x of tooth n in quadrant q; patient's right is drawn on the viewer's left
    let off = 0;
    for (let i = 1; i < n; i++) off += WIDTH[i] + GAP;
    return q === 1 || q === 4 ? mid - 7 - off - WIDTH[n] : mid + 7 + off;
  };
  for (const q of [1, 2, 3, 4]) for (let n = 1; n <= 8; n++) {
    const fdi = q * 10 + n, w = WIDTH[n], x = place(q, n), upper = q <= 2;
    const fs = (byTooth[fdi] || []).sort((a, b) => PRIORITY.indexOf(a.label) - PRIORITY.indexOf(b.label));
    const top = fs[0];
    const shape = h("path", { d: toothPath(w, n),
      transform: upper ? `translate(${x},8)` : `translate(${x},206) scale(1,-1)`,
      style: top ? `fill:${FINDING_COLORS[top.label]};fill-opacity:${top.status === "confirmed" ? 1 : 0.45}` : false });
    const label = h("text", { x: x + w / 2, y: upper ? 96 : 124 }, fdi);
    const names = fs.map((f) => FINDING_WORDS[f.label]);
    const lines = [`Tooth ${fdi}, ${toothWords(fdi)}`, ...(names.length ? names : [seen.has(fdi) ? "No findings" : "Not seen on X-ray"])];
    const g = h("g", {
      class: `tooth${seen.has(fdi) || fs.length ? "" : " unseen"}${state.selectedTooth === fdi ? " selected" : ""}`,
      tabindex: "0", role: "button", "data-fdi": fdi, "aria-pressed": state.selectedTooth === fdi ? "true" : "false",
      "aria-label": lines.join(", "),
      onclick: () => selectTooth(fdi),
      onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectTooth(fdi, true); } },
      onmouseenter: (e) => showTip(lines, e.clientX, e.clientY),
      onmousemove: (e) => showTip(lines, e.clientX, e.clientY),
      onmouseleave: hideTip,
    }, shape, label);
    svg.append(g);
  }
  document.getElementById("odontogram").replaceChildren(svg);
}

// ---------------------------------------------------------------- findings table and review

function drawFindings() {
  const s = state.study;
  const box = document.getElementById("findings");
  const done = s.findings.filter((f) => f.status !== "pending").length;
  document.getElementById("review-progress").textContent = s.findings.length ? `${done} of ${s.findings.length} reviewed` : "";
  document.getElementById("progress-bar").style.width = s.findings.length ? `${(100 * done) / s.findings.length}%` : "0";
  if (!s.findings.length) {
    box.replaceChildren(h("p", { class: "muted" }, "Nothing was flagged on this X-ray. Check it yourself before telling the patient it's clear."));
    return;
  }
  const rows = ordered().map((f) => {
    const btn = (status, cls, text) => h("button", { class: cls, "aria-pressed": f.status === status ? "true" : "false",
      onclick: (e) => { e.stopPropagation(); review(f.id, f.status === status ? "pending" : status); } }, text);
    const isActive = state.activeFinding === f.id;
    const inTooth = state.activeFinding == null && state.selectedTooth && f.fdi === state.selectedTooth;
    return h("tr", {
      class: `${f.status}${isActive || inTooth ? " active" : ""}`, "data-id": f.id,
      onclick: () => setActive(f.id, { zoom: true, scroll: false }),
      onmouseenter: () => linkHover(f.id, true), onmouseleave: () => linkHover(f.id, false),
    },
      h("td", { class: "num" }, h("span", { class: "tooth-chip" }, f.fdi ?? "?")),
      h("td", {}, h("span", { class: "finding-name" },
        h("span", { class: "swatch", style: `background:${FINDING_COLORS[f.label]}` }), FINDING_WORDS[f.label] || f.label)),
      h("td", { class: "num" }, h("span", { class: "conf" },
        h("span", { class: "conf-bar", "aria-hidden": "true" }, h("span", { style: `width:${Math.round(f.conf * 100)}%` })),
        h("span", { class: "muted" }, `${Math.round(f.conf * 100)}%`))),
      h("td", {}, h("div", { class: "review" }, btn("confirmed", "yes", "Confirm"), btn("rejected", "no", "Reject"))));
  });
  box.replaceChildren(h("table", {},
    h("thead", {}, h("tr", {}, h("th", {}, "Tooth"), h("th", {}, "Finding"), h("th", {}, "Confidence"), h("th", {}, h("span", { class: "sr-only" }, "Review")))),
    h("tbody", {}, rows)));
}

const VERB = { confirmed: "Confirmed", rejected: "Rejected", pending: "Undid" };

async function review(fid, status, { advance = false, quiet = false } = {}) {
  const f = findingById(fid);
  const prev = f.status;
  if (prev === status) return;
  f.status = status; // optimistic: the table reacts instantly, the server catches up
  if (advance) {
    const next = ordered().find((x) => x.status === "pending" && x.id !== fid);
    if (next) state.activeFinding = next.id;
  }
  redraw();
  if (advance && state.activeFinding !== fid) setActive(state.activeFinding, { zoom: state.zoom.s > 1 });
  try {
    const study = await api(`/api/studies/${state.study.id}/findings/${fid}`, { method: "PATCH", json: { status } });
    state.study.report = study.report;
    drawReport();
  } catch (e) {
    f.status = prev;
    redraw();
    toast(e.message, { tone: "error" });
    return;
  }
  if (!quiet) {
    const what = `${FINDING_WORDS[f.label] || f.label}${f.fdi ? ` on ${f.fdi}` : ""}`;
    toast(`${VERB[status]} ${status === "pending" ? "decision on " : ""}${what}`,
      status === "pending" ? {} : { action: { label: "Undo", fn: () => review(fid, prev, { quiet: true }) } });
  }
  if (!state.study.findings.some((x) => x.status === "pending") && status !== "pending") {
    toast("All findings reviewed. The patient summary is ready.");
  }
}

function drawReport() {
  const s = state.study;
  const pending = s.findings.filter((f) => f.status === "pending").length;
  const copy = h("button", { class: "btn btn-quiet btn-small", onclick: async () => {
    try {
      await navigator.clipboard.writeText(s.report.join("\n\n"));
      toast("Summary copied");
    } catch { toast("Copying isn't allowed here. Select the text instead.", { tone: "error" }); }
  } }, "Copy text");
  document.getElementById("report-panel").replaceChildren(
    h("div", { class: "panel-head" }, h("h2", {}, "Summary for the patient"),
      h("div", { class: "report-actions" }, copy, h("button", { class: "btn btn-quiet btn-small", onclick: () => print() }, "Print"))),
    pending ? h("p", { class: "hint" }, `Only confirmed findings appear here. ${pending} still need${pending === 1 ? "s" : ""} your review.`) : null,
    h("div", { class: "report" }, s.report.map((line) => h("p", {}, line))));
}

// ---------------------------------------------------------------- keyboard

document.addEventListener("keydown", (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || !state.user) return;
  const typing = e.target.closest?.("input, select, textarea");
  if (document.querySelector("dialog[open]")) return;
  if (e.key === "Escape" && !typing && state.study && (state.activeFinding != null || state.selectedTooth)) return clearSelection();
  if (typing) return;
  if (e.key === "?") return openHelp();
  if (state.view !== "patients") return;
  if (e.key === "/") { e.preventDefault(); document.querySelector(".roster input[type=search]")?.focus(); return; }
  if (!state.study || !document.getElementById("film-frame")) return;
  const actions = {
    j: () => step(1), k: () => step(-1),
    c: () => reviewActive("confirmed"), x: () => reviewActive("rejected"), u: () => reviewActive("pending"),
    f: () => { const f = findingById(state.activeFinding); if (f) focusBox(f.box); },
    "0": fit, "+": () => zoomBy(1.5), "=": () => zoomBy(1.5), "-": () => zoomBy(1 / 1.5),
  };
  const act = actions[e.key.toLowerCase()];
  if (act) { e.preventDefault(); act(); }
});

// ---------------------------------------------------------------- patient requests

const URGENCY_WORDS = { emergency: "Emergency", urgent: "Today", soon: "This week", routine: "Routine" };
const STATUS_WORDS = { new: "New", contacted: "Called", booked: "Booked", closed: "Closed" };

function ago(unix) {
  const s = Math.max(0, Date.now() / 1000 - unix);
  if (s < 60) return "Just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return fmtDate(unix);
}

async function renderQueue() {
  const view = document.getElementById("view");
  view.replaceChildren(h("section", { class: "queue" },
    h("div", {}, h("h1", {}, "Patient requests"),
      h("p", { class: "muted" }, "Call each patient back, then mark the request as booked or closed.")),
    h("div", { class: "chips", role: "group", "aria-label": "Filter by urgency", id: "chips" }),
    h("div", { id: "queue-body" }, [1, 2, 3].map(() => h("div", { class: "skeleton skeleton-row", "aria-hidden": "true" }))),
    h("dialog", { id: "photo-dialog", "aria-label": "Patient photo" })));
  await refreshNewCount();
  renderQueueBody();
}

function renderQueueBody() {
  const chips = document.getElementById("chips");
  const body = document.getElementById("queue-body");
  if (!chips || !body) return;
  const q = state.queue;
  const counts = { all: q.length };
  for (const t of q) counts[t.urgency] = (counts[t.urgency] || 0) + 1;
  chips.replaceChildren(...["all", "emergency", "urgent", "soon", "routine"].map((k) => h("button", {
    class: "chip", "aria-pressed": state.queueFilter === k ? "true" : "false", "data-level": k,
    onclick: () => { state.queueFilter = k; renderQueueBody(); },
  }, k === "all" ? "All" : URGENCY_WORDS[k], h("span", { class: "num chip-count" }, counts[k] || 0))));
  const shown = state.queueFilter === "all" ? q : q.filter((t) => t.urgency === state.queueFilter);
  body.replaceChildren(!shown.length
    ? h("div", { class: "empty" }, h("h2", {}, q.length ? "Nothing in this group" : "No open requests"),
        h("p", { class: "muted" }, q.length ? "Choose another filter to see the other requests."
          : "Requests that patients send from the clinic's public page appear here, most urgent first."))
    : h("table", {},
        h("thead", {}, h("tr", {}, ["How soon", "Patient", "Why", "Photo", "Received", "Status"].map((t) => h("th", {}, t)))),
        h("tbody", {}, shown.map(queueRow))));
}

async function setRequestStatus(t, status, row, { quiet = false } = {}) {
  const prev = t.status;
  try {
    await api(`/api/triage/${t.id}`, { method: "PATCH", json: { status } });
  } catch (ex) {
    toast(ex.message, { tone: "error" });
    return renderQueueBody();
  }
  t.status = status;
  const leaves = status === "booked" || status === "closed";
  if (leaves && row) {
    row.classList.add("leaving");
    await new Promise((r) => setTimeout(r, reduceMotion ? 0 : 260));
  }
  await refreshNewCount();
  renderQueueBody();
  if (!quiet) toast(`${t.name}: ${STATUS_WORDS[status].toLowerCase()}`, {
    action: { label: "Undo", fn: () => setRequestStatus(t, prev, null, { quiet: true }) },
  });
}

function queueRow(t) {
  const row = h("tr", { "data-level": t.urgency });
  const status = h("select", { "aria-label": `Status for ${t.name}`, onchange: (e) => setRequestStatus(t, e.target.value, row) },
    Object.entries(STATUS_WORDS).map(([v, w]) => h("option", { value: v, selected: t.status === v }, w)));
  row.append(
    h("td", {}, h("span", { class: "badge", "data-level": t.urgency }, URGENCY_WORDS[t.urgency])),
    h("td", {}, h("div", { class: "who-cell" }, t.name), h("a", { href: `tel:${t.phone}`, class: "num call" }, t.phone)),
    h("td", {}, h("ul", {}, t.reasons.map((r) => h("li", {}, r)))),
    h("td", {}, t.image_file
      ? h("button", { class: "thumb", onclick: () => showPhoto(t), "aria-label": `Open photo from ${t.name}` },
          h("img", { src: `/api/images/${t.image_file}`, alt: "", loading: "lazy" }))
      : h("span", { class: "muted" }, "None")),
    h("td", { class: "num muted" }, h("time", { datetime: new Date(t.created_at * 1000).toISOString(), title: fmtTime(t.created_at) }, ago(t.created_at))),
    h("td", {}, status));
  return row;
}

function showPhoto(t) {
  const d = document.getElementById("photo-dialog");
  const kinds = [...new Set(t.findings.map((f) => f.plain))];
  d.replaceChildren(
    h("button", { class: "btn btn-small close", onclick: () => d.close() }, "Close"),
    h("div", { class: "photo-check" }, h("img", { src: `/api/images/${t.image_file}`, alt: `Photo from ${t.name}` }), photoOverlay(t.findings)),
    kinds.length ? h("ul", { class: "legend dialog-legend" },
      kinds.map((k) => h("li", {}, h("span", { class: "swatch", style: `background:${PHOTO_COLORS[k]}` }), k))) : null);
  d.showModal();
}

boot();
