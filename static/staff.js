"use strict";

const root = document.getElementById("root");
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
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
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const recordNo = (id) => String(id).padStart(4, "0");

// Charting ink, the convention dentists already use: red needs treatment, blue is existing work.
const INK = {
  "Tooth Fracture": "red", "Periapical Lesion": "red", "Retained Root": "red", "Dental Caries": "red",
  "Impacted Third Molar": "red", "Endodontically Treated Tooth": "blue", "Missing Tooth": "missing",
};
const ABBR = {
  "Tooth Fracture": "Fx", "Periapical Lesion": "PA", "Retained Root": "RR", "Dental Caries": "C",
  "Impacted Third Molar": "Imp", "Endodontically Treated Tooth": "RCT", "Missing Tooth": "M",
};
const FILM_INK = { red: "var(--film-red)", blue: "var(--film-blue)", missing: "var(--film-grey)" };
const CHART_INK = { red: "var(--red)", blue: "var(--blue)", missing: "var(--ink-2)" };
const PRIORITY = Object.keys(INK); // most serious first: a tooth is drawn in the ink of its worst finding

// ---------------------------------------------------------------- toasts and tooltip

const toasts = h("div", { class: "toasts", role: "status", "aria-live": "polite" });
const tip = h("div", { class: "tip", role: "tooltip", hidden: true });
const dropOverlay = h("div", { class: "drop-overlay", "aria-hidden": "true" }, h("p", {}, "Drop the X-ray to file it"));
document.body.append(toasts, tip, dropOverlay);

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
function withTip(el, label) {
  const show = () => { const r = el.getBoundingClientRect(); showTip([label], r.left - 10, r.bottom - 10); };
  el.addEventListener("mouseenter", show);
  el.addEventListener("focus", show);
  el.addEventListener("mouseleave", hideTip);
  el.addEventListener("blur", hideTip);
  return el;
}

function busy(button, on, label, iconName) {
  button.disabled = on;
  button.replaceChildren(on ? h("span", { class: "spinner", "aria-hidden": "true" }) : (iconName ? icon(iconName) : ""), label);
}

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
  const form = h("form", { class: "body", novalidate: true },
    h("h1", {}, "Clinic sign-in"), h("p", { class: "lede" }, "For dentists and clinic staff."),
    h("label", { class: "cell" }, h("span", { class: "cap" }, "Username"),
      h("input", { type: "text", name: "username", autocomplete: "username", required: true })),
    h("label", { class: "cell" }, h("span", { class: "cap" }, "Password"),
      h("input", { type: "password", name: "password", autocomplete: "current-password", required: true })),
    err, submit);
  const card = h("div", { class: "login-card" },
    h("div", { class: "top" }, h("span", { class: "wordmark" }, brandMark(), "Bitewing"), h("span", { class: "cap" }, "Staff only")),
    form, h("p", { class: "login-foot" }, "Records and X-rays are stored on this clinic's own server."));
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
      card.classList.remove("shake");
      void card.offsetWidth; // restart the animation
      card.classList.add("shake");
      busy(submit, false, "Sign in");
    }
  });
  root.replaceChildren(h("main", { class: "login" }, card));
  form.username.focus();
}

async function signOut() {
  await api("/api/logout", { method: "POST" }).catch(() => {});
  location.reload();
}

// ---------------------------------------------------------------- frame

function renderApp() {
  const tab = (view, label, extra) => h("button", { class: "tab", "aria-current": state.view === view ? "page" : false, onclick: () => go(view) }, label, extra);
  const count = h("span", { class: "count num", id: "new-count", hidden: true });
  root.replaceChildren(h("div", { class: "app" },
    h("header", { class: "topbar" },
      h("span", { class: "wordmark" }, brandMark(), "Bitewing"),
      h("nav", { class: "tabs", "aria-label": "Sections" }, tab("patients", "Patient file"), tab("requests", "Requests", count)),
      h("div", { class: "top-actions" },
        h("button", { class: "search-btn", onclick: openPalette, "aria-keyshortcuts": "Control+K" }, icon("search"), h("span", {}, "Find a patient or action"), h("kbd", {}, isMac ? "⌘K" : "Ctrl K")),
        withTip(h("button", { class: "icon-btn", "aria-label": "Keyboard shortcuts", onclick: openHelp }, icon("keyboard")), "Keyboard shortcuts"),
        h("span", { class: "who" }, state.user.display_name),
        h("button", { class: "btn btn-text btn-sm", onclick: signOut }, "Sign out"))),
    h("main", { id: "view", class: "view" })));
  refreshNewCount();
  if (state.view === "patients") renderPatients(); else renderQueue();
}

function go(view) {
  state.view = view;
  hideTip();
  renderApp();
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
  if (state.lastNewCount !== null && n > state.lastNewCount) {
    el.classList.remove("pulse");
    void el.offsetWidth;
    el.classList.add("pulse");
    const more = n - state.lastNewCount;
    toast(`${more} new patient request${more > 1 ? "s" : ""}`, state.view === "requests" ? {} : { action: { label: "View", fn: () => go("requests") } });
    if (state.view === "requests") renderQueueBody();
  }
  state.lastNewCount = n;
}
setInterval(refreshNewCount, 60_000);

function dialogHead(title, d) {
  return h("div", { class: "dialog-head" }, h("h2", { id: `${d.id}-title` }, title),
    h("button", { class: "icon-btn", "aria-label": "Close", onclick: () => d.close() }, icon("x")));
}

function openHelp() {
  const keys = [
    [isMac ? "⌘ K" : "Ctrl K", "Find a patient or action"], ["J  /  K", "Next / previous finding"],
    ["C", "Confirm the selected finding"], ["X", "Reject the selected finding"], ["U", "Undo the decision"],
    ["F", "Zoom to the selected finding"], ["+  /  -", "Zoom in / out"], ["0", "Fit the X-ray"],
    ["[", "Show or hide the patient file"], ["Esc", "Clear the selection"], ["?", "This list"],
  ];
  const d = h("dialog", { class: "help", id: "help", "aria-labelledby": "help-title" });
  d.append(dialogHead("Keyboard shortcuts", d),
    h("table", {}, h("tbody", {}, keys.map(([k, what]) => h("tr", {}, h("td", {}, h("kbd", {}, k)), h("td", {}, what))))));
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  d.showModal();
}

// ---------------------------------------------------------------- command palette

function openPalette() {
  hideTip();
  if (document.querySelector("dialog.palette")) return;
  const input = h("input", { type: "text", placeholder: "Patient name or command", "aria-label": "Search", autocomplete: "off" });
  const list = h("ul", { role: "listbox" });
  const d = h("dialog", { class: "palette", "aria-label": "Find" },
    h("div", { class: "palette-input" }, icon("search"), input, h("kbd", {}, "Esc")), list);
  let items = [], sel = 0, timer, found = [];
  const commands = () => [
    { label: "Open the patient file", iconName: "users", run: () => go("patients") },
    { label: "Open patient requests", iconName: "inbox", run: () => go("requests") },
    state.patient?.name && state.view === "patients" && { label: `Upload an X-ray for ${state.patient.name}`, iconName: "upload", run: () => document.getElementById("upload-input")?.click() },
    { label: "Keyboard shortcuts", iconName: "keyboard", run: openHelp },
  ].filter(Boolean);
  const paint = () => {
    const q = input.value.trim().toLowerCase();
    const cmds = commands().filter((c) => !q || c.label.toLowerCase().includes(q));
    items = [...found.map((p) => ({ label: p.name, sub: `No. ${recordNo(p.id)}`, run: () => { state.view = "patients"; state.patient = { id: p.id }; renderApp(); } })), ...cmds];
    sel = clamp(sel, 0, Math.max(0, items.length - 1));
    const row = (it, i) => h("li", { role: "option", "aria-selected": i === sel ? "true" : "false",
      onmousemove: () => { if (sel !== i) { sel = i; paint(); } }, onclick: () => pick(i) },
      it.iconName ? icon(it.iconName) : icon("users"), h("span", { class: "grow" }, it.label), it.sub ? h("span", { class: "hint num" }, it.sub) : null);
    const out = [];
    if (found.length) out.push(h("li", { class: "group", role: "presentation" }, "Patients"), ...found.map((_, i) => row(items[i], i)));
    if (cmds.length) out.push(h("li", { class: "group", role: "presentation" }, "Actions"), ...cmds.map((_, j) => row(items[found.length + j], found.length + j)));
    if (!items.length) out.push(h("li", { class: "group", role: "presentation" }, "Nothing matches that name."));
    list.replaceChildren(...out);
  };
  const search = async () => {
    try { found = (await api(`/api/patients?q=${encodeURIComponent(input.value.trim())}`)).slice(0, 6); } catch { found = []; }
    sel = 0;
    paint();
  };
  const pick = (i) => { const it = items[i]; if (!it) return; d.close(); it.run(); };
  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(search, 120); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); sel = (sel + 1) % Math.max(1, items.length); paint(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); sel = (sel - 1 + items.length) % Math.max(1, items.length); paint(); }
    else if (e.key === "Enter") { e.preventDefault(); pick(sel); }
  });
  d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
  d.addEventListener("close", () => d.remove());
  document.body.append(d);
  d.showModal();
  search();
}

// ---------------------------------------------------------------- patient file

async function renderPatients() {
  const list = h("ul", { class: "index-list", id: "patient-list", "aria-busy": "true" }, [1, 2, 3, 4].map(() => h("li", { class: "skeleton", "aria-hidden": "true" })));
  const search = h("input", { type: "search", placeholder: "Search by name", "aria-label": "Search patients", oninput: (e) => loadPatients(e.target.value) });
  const addForm = h("form", { class: "add-patient", hidden: true, novalidate: true },
    h("label", { class: "cell" }, h("span", { class: "cap" }, "Full name"), h("input", { type: "text", name: "name", required: true, maxlength: "120" })),
    h("div", { class: "pair" },
      h("label", { class: "cell" }, h("span", { class: "cap" }, "Birth year"), h("input", { type: "number", name: "birth_year", min: "1900", max: "2100" })),
      h("label", { class: "cell" }, h("span", { class: "cap" }, "Phone"), h("input", { type: "tel", name: "phone" }))),
    h("p", { class: "error", role: "alert", hidden: true }),
    h("div", { class: "actions" },
      h("button", { class: "btn btn-line btn-sm", type: "button", onclick: () => toggleAdd(false) }, "Cancel"),
      h("button", { class: "btn btn-sm", type: "submit" }, "Open a record")));
  const addBtn = withTip(h("button", { class: "icon-btn", "aria-label": "New patient", "aria-expanded": "false", onclick: () => toggleAdd(addForm.hidden) }, icon("plus")), "New patient");
  function toggleAdd(open) {
    addForm.hidden = !open;
    addBtn.setAttribute("aria-expanded", String(open));
    if (open) addForm.elements.name.focus(); else addForm.reset();
  }
  addForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = addForm.elements;
    const err = addForm.querySelector(".error");
    err.hidden = true;
    if (!f.name.value.trim()) { err.textContent = "Enter the patient's name."; err.hidden = false; f.name.focus(); return; }
    try {
      const { id } = await api("/api/patients", { method: "POST", json: {
        name: f.name.value, birth_year: f.birth_year.value ? Number(f.birth_year.value) : null, phone: f.phone.value || null } });
      toast(`Opened record No. ${recordNo(id)} for ${f.name.value.trim()}`);
      toggleAdd(false);
      await loadPatients(search.value);
      openPatient(id);
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });

  document.getElementById("view").replaceChildren(h("div", { class: "desk", id: "desk" },
    h("aside", { class: "index", "aria-label": "Patient file" },
      h("div", { class: "index-head" }, h("div", { class: "row" }, h("h2", {}, "Patient file"), addBtn),
        h("div", { class: "search" }, icon("search"), search), addForm),
      list),
    h("div", { class: "sheet-wrap", id: "sheet" })));
  await loadPatients("");
  if (state.patient) openPatient(state.patient.id); else renderNoPatient();
}

async function loadPatients(q) {
  state.patients = await api(`/api/patients?q=${encodeURIComponent(q)}`);
  const list = document.getElementById("patient-list");
  if (!list) return;
  list.removeAttribute("aria-busy");
  list.replaceChildren(...state.patients.map((p) => h("li", {},
    h("button", { class: "card-row", "aria-current": state.patient?.id === p.id ? "true" : false, onclick: () => openPatient(p.id) },
      h("span", { class: "card-no num" }, recordNo(p.id)),
      h("span", {}, h("span", { class: "who-name" }, p.name),
        h("small", {}, p.study_count ? `${p.study_count} X-ray${p.study_count > 1 ? "s" : ""} on file` : "No X-rays yet"))))));
  if (!state.patients.length) list.replaceChildren(h("li", { class: "list-empty" }, q ? "No patient matches that name." : "No records yet. Open one with the plus button."));
}

function blank(title, text, action) {
  return h("div", { class: "blank" }, h("h2", {}, title), h("p", {}, text), action || null);
}

// The patient file folds away to give the record room. Your choice is remembered; by default it
// folds on screens narrower than 1500 px once a patient is open, and is always shown when none is.
function applyIndex() {
  const desk = document.getElementById("desk");
  if (!desk) return;
  const pref = localStorage.getItem("bw.index");
  const open = !state.patient?.name || pref === "open" || (pref === null && innerWidth >= 1500);
  desk.classList.toggle("index-closed", !open);
  desk.querySelector(".index").inert = !open;
  document.getElementById("index-toggle")?.setAttribute("aria-pressed", String(open));
}
function toggleIndex() {
  const opening = document.getElementById("desk")?.classList.contains("index-closed");
  localStorage.setItem("bw.index", opening ? "open" : "closed");
  applyIndex();
  setTimeout(() => { if (state.study) zoomTo(state.zoom, false); }, 260);
}

function renderNoPatient() {
  state.study = null;
  applyIndex();
  document.getElementById("sheet").replaceChildren(h("article", { class: "record" },
    blank("Choose a patient record", "Pick a card from the patient file, or open a new record with the plus button.")));
}

async function openPatient(id) {
  state.patient = await api(`/api/patients/${id}`);
  state.study = null;
  loadPatients(document.querySelector(".index input[type=search]")?.value || "");
  const p = state.patient;
  const fileInput = h("input", { type: "file", id: "upload-input", accept: "image/png,image/jpeg,image/webp", hidden: true,
    onchange: (e) => { if (e.target.files[0]) uploadXray(e.target.files[0]); e.target.value = ""; } });
  const cell = (label, value) => h("div", { class: "cell" }, h("span", { class: "cap" }, label), h("span", { class: "value num" }, value || "Not recorded"));
  document.getElementById("sheet").replaceChildren(h("article", { class: "record" },
    h("header", { class: "record-head" },
      withTip(h("button", { class: "toggle-index", id: "index-toggle", "aria-label": "Show the patient file", onclick: toggleIndex }, icon("panel")), "Patient file  ( [ )"),
      h("div", { class: "cell" }, h("span", { class: "cap" }, "Patient"), h("h1", { class: "name" }, p.name)),
      cell("Born", p.birth_year), cell("Phone", p.phone), cell("Record no.", recordNo(p.id)),
      h("div", { class: "actions" }, h("div", { class: "visits", id: "visits", role: "tablist", "aria-label": "X-rays by date" }), fileInput,
        h("button", { class: "btn btn-sm", id: "upload-btn", onclick: () => fileInput.click() }, icon("upload"), "Upload X-ray"))),
    h("div", { id: "study" })));
  applyIndex();
  renderVisits();
  if (p.studies.length) openStudy(p.studies[0].id);
  else document.getElementById("study").replaceChildren(blank("No X-rays on file",
    "Upload a panoramic X-ray, or drop the file anywhere on this page. The teeth are numbered and possible problems are charted for you to confirm or reject.",
    h("button", { class: "btn", onclick: () => fileInput.click() }, icon("upload"), "Upload X-ray")));
}

// drop an X-ray file anywhere on the page while a record is open
let dragDepth = 0;
const hasFile = (e) => state.view === "patients" && state.patient?.name && [...(e.dataTransfer?.types || [])].includes("Files");
document.addEventListener("dragenter", (e) => { if (hasFile(e)) { dragDepth++; document.body.classList.add("dropping"); } });
document.addEventListener("dragover", (e) => { if (hasFile(e)) e.preventDefault(); });
document.addEventListener("dragleave", () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove("dropping"); } });
document.addEventListener("drop", (e) => {
  if (!hasFile(e)) return;
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove("dropping");
  if (e.dataTransfer.files[0]) uploadXray(e.dataTransfer.files[0]);
});

function renderVisits() {
  const v = document.getElementById("visits");
  if (!v) return;
  v.hidden = !state.patient.studies.length;
  v.replaceChildren(...state.patient.studies.slice(0, 4).map((s) => h("button", {
    role: "tab", "aria-selected": state.study?.id === s.id ? "true" : "false", "aria-current": state.study?.id === s.id ? "true" : false,
    onclick: () => openStudy(s.id),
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
    toast(n ? `${study.teeth.length} teeth numbered, ${n} finding${n > 1 ? "s" : ""} charted for review` : `${study.teeth.length} teeth numbered, nothing flagged`);
  } catch (e) {
    stop();
    if (previous) showStudy(previous); else openPatient(state.patient.id);
    toast(e.message, { tone: "error" });
  } finally {
    busy(btn, false, "Upload X-ray", "upload");
  }
}

// The panoramic sweep: shown while the models read the X-ray
function showReading(file) {
  const url = URL.createObjectURL(file);
  const elapsed = h("span", { class: "num" }, "0 s");
  const t0 = Date.now();
  const timer = setInterval(() => { elapsed.textContent = `${Math.round((Date.now() - t0) / 1000)} s`; }, 1000);
  document.getElementById("study").replaceChildren(h("div", { class: "record-body" },
    h("section", { class: "film-col reading", "aria-busy": "true" },
      h("div", { class: "col-title" }, h("h2", {}, "Panoramic X-ray")),
      h("div", { class: "film-mount" }, h("div", { class: "film-frame" }, h("img", { src: url, alt: "" }), h("div", { class: "sweep", "aria-hidden": "true" }))),
      h("p", { class: "reading-status", role: "status" }, h("span", { class: "spinner", "aria-hidden": "true" }), "Numbering teeth and charting findings, ", elapsed)),
    h("section", { class: "findings-col" }, h("div", { class: "col-title" }, h("h2", {}, "Findings")),
      h("div", { style: "display:grid;gap:0.4rem;padding:0 1rem" }, [1, 2, 3, 4, 5].map(() => h("div", { class: "skeleton" }))))));
  return () => { clearInterval(timer); URL.revokeObjectURL(url); };
}

async function openStudy(id) {
  try {
    showStudy(await api(`/api/studies/${id}`));
  } catch (e) { toast(e.message, { tone: "error" }); }
}

// ---------------------------------------------------------------- one X-ray: film, findings, chart, patient copy

function showStudy(study) {
  state.study = study;
  state.selectedTooth = null;
  state.activeFinding = null;
  state.zoom = { s: 1, x: 0, y: 0 };
  renderVisits();

  const img = h("img", { src: `/api/images/${study.image_file}`, alt: `Panoramic X-ray of ${state.patient.name}`, draggable: "false" });
  // Only the image is scaled; the overlay's viewBox follows it, so outlines and labels stay sharp at any zoom
  const frame = h("div", { class: "film-frame", id: "film-frame" }, img,
    h("svg", { id: "overlay", viewBox: `0 0 ${study.width} ${study.height}`, preserveAspectRatio: "none", "aria-hidden": "true" }));
  wireZoom(frame);
  const check = (key, label) => h("label", {}, h("input", { type: "checkbox", class: "box", checked: state[key],
    onchange: (e) => { state[key] = e.target.checked; drawOverlay(); } }), label);
  const slider = (key, label) => h("label", {}, label, h("input", { type: "range", min: "50", max: "180", value: String(state.look[key]),
    "aria-label": label, oninput: (e) => { state.look[key] = Number(e.target.value); applyLook(); } }));
  const tool = (iconName, label, fn) => withTip(h("button", { class: "tool", "aria-label": label, onclick: fn }, icon(iconName)), label);

  document.getElementById("study").replaceChildren(
    h("div", { class: "record-body" },
      h("section", { class: "film-col", "aria-label": "X-ray" },
        h("div", { class: "col-title" }, h("h2", {}, "Panoramic X-ray"), h("span", { class: "hint" }, "Scroll to zoom, drag to move, double-click to fit")),
        h("div", { class: "film-mount" }, frame),
        h("div", { class: "film-tools" },
          h("div", { class: "group" }, check("showFindings", "Findings"), h("span", { style: "width:0.6rem" }), check("showTeeth", "Tooth numbers")),
          h("span", { class: "sep" }),
          h("div", { class: "group" }, tool("minus", "Zoom out", () => zoomBy(1 / 1.5)), h("span", { class: "zoom-level num", id: "zoom-level" }, "100%"),
            tool("plus", "Zoom in", () => zoomBy(1.5)), tool("fit", "Fit  (0)", fit)),
          h("span", { class: "sep" }),
          h("div", { class: "group" }, slider("brightness", "Light"), slider("contrast", "Contrast"),
            h("label", {}, h("input", { type: "checkbox", class: "box", checked: state.look.invert, onchange: (e) => { state.look.invert = e.target.checked; applyLook(); } }), "Invert")))),
      h("section", { class: "findings-col", "aria-label": "Findings" },
        h("div", { class: "col-title" }, h("h2", {}, "Findings"), h("span", { class: "hint" }, "Suggested by the AI, decided by you")),
        h("table", { class: "chart-table" },
          h("thead", {}, h("tr", {}, h("th", {}, h("span", { class: "cap" }, "Tooth")), h("th", {}, h("span", { class: "cap" }, "Finding")),
            h("th", {}, h("span", { class: "cap" }, "AI")), h("th", {}, h("span", { class: "cap" }, "Confirmed?")))),
          h("tbody", { id: "findings" })),
        h("div", { class: "review-meta" },
          h("span", { class: "num", id: "review-progress" }),
          h("div", { class: "progress", "aria-hidden": "true" }, h("span", { id: "progress-bar" })),
          h("span", { class: "keys" }, h("kbd", {}, "J"), h("kbd", {}, "K"), "move", h("kbd", {}, "C"), "yes", h("kbd", {}, "X"), "no")))),
    h("section", { class: "chart-section", "aria-label": "Tooth chart" },
      h("div", { class: "col-title" }, h("h2", {}, "Tooth chart"), h("span", { class: "hint" }, "FDI numbering, patient's right on the left. Select a tooth to find it on the film.")),
      h("div", { class: "odontogram", id: "odontogram" }),
      h("ul", { class: "key" },
        h("li", { class: "ink-red" }, h("span", { class: "sw fill" }), h("span", {}, "Needs treatment, confirmed")),
        h("li", { class: "ink-blue" }, h("span", { class: "sw fill" }), h("span", {}, "Existing work (root canal)")),
        h("li", { class: "ink-red" }, h("span", { class: "sw" }), h("span", {}, "Suggested, not yet confirmed")),
        h("li", { class: "ink-missing" }, h("span", { class: "sw dash" }), h("span", {}, "Not seen on this X-ray")),
        h("li", {}, h("span", { class: "abbr" }, "C PA Fx RR"), h("span", {}, "Caries, periapical lesion, fracture, retained root")),
        h("li", {}, h("span", { class: "abbr" }, "Imp RCT M"), h("span", {}, "Impacted, root canal treated, missing")))),
    h("div", { class: "slip-wrap" }, h("section", { class: "slip printable", id: "report-panel" })));
  applyLook();
  redraw();
  if (state.fresh) setTimeout(() => { state.fresh = false; }, 1600);
}

function redraw() {
  drawOverlay();
  drawOdontogram();
  drawFindings();
  drawReport();
}

const live = (f) => f.status !== "rejected";
const ordered = () => [...state.study.findings].sort((a, b) => (a.fdi ?? 99) - (b.fdi ?? 99) || a.id - b.id);
const findingById = (id) => state.study.findings.find((f) => f.id === id);
const WORDS = (label) => FINDING_WORDS[label] || label;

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
      h("text", { "data-kind": "tooth", "data-bx": t.box[0] * W, "data-by": t.box[1] * H, class: dim.trim(), style: `fill:#e1ebe8;${label}` }, t.fdi));
  }
  if (state.showFindings) for (const f of s.findings) {
    const isLit = active != null ? f.id === active : sel ? f.fdi === sel : false;
    const dim = (active != null || sel) && !isLit ? " dim" : "";
    const color = FILM_INK[INK[f.label] || "red"];
    nodes.push(h("rect", {
      x: f.box[0] * W, y: f.box[1] * H, width: (f.box[2] - f.box[0]) * W, height: (f.box[3] - f.box[1]) * H,
      class: `finding-box ${f.status}${dim}${isLit ? " lit" : ""}${state.fresh ? " enter" : ""}`, "data-id": f.id,
      style: `stroke:${color}${state.fresh ? `;animation-delay:${(0.15 + f.box[0] * 0.9).toFixed(2)}s` : ""}`,
      onmouseenter: () => linkHover(f.id, true), onmouseleave: () => linkHover(f.id, false),
      onclick: () => { if (!drag.moved) setActive(f.id); },
    }));
    if (live(f)) nodes.push(h("text", { "data-kind": "finding", "data-bx": f.box[0] * W, "data-by": f.box[1] * H, class: `${dim.trim()}${state.fresh ? " enter-text" : ""}`,
      style: `fill:${color};${label}${state.fresh ? `;animation-delay:${(0.3 + f.box[0] * 0.9).toFixed(2)}s` : ""}` },
      `${f.fdi ?? ""} ${isLit ? WORDS(f.label) : ABBR[f.label] || ""}`.trim()));
  }
  svg.replaceChildren(...nodes);
  positionLabels();
}

// Keeps label text and its offset from the box the same size on screen at every zoom level
function positionLabels() {
  const svg = document.getElementById("overlay");
  if (!svg) return;
  const W = state.study.width, z = state.zoom.s;
  svg.style.setProperty("--fs", `${W / 58 / z}px`);
  svg.style.setProperty("--sw", `${W / 280 / z}px`);
  for (const t of svg.querySelectorAll("text")) {
    const bx = Number(t.dataset.bx), by = Number(t.dataset.by);
    const tooth = t.dataset.kind === "tooth";
    t.setAttribute("x", tooth ? bx + W / 300 / z : bx);
    t.setAttribute("y", tooth ? by + W / 60 / z : by - W / 250 / z);
  }
}

// Hovering a row lights its box on the film, and the other way round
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
addEventListener("resize", () => { if (document.getElementById("film-frame") && state.study) zoomTo(state.zoom, false); });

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
  document.getElementById("film-frame")?.scrollIntoView({ block: "nearest", behavior: reduceMotion ? "auto" : "smooth" });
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
    if (first) setActive(first.id);
    return;
  }
  review(state.activeFinding, status, { advance: status !== "pending" });
}

// ---------------------------------------------------------------- printed tooth chart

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
  const PAD = 30;
  const mid = PAD + side + 7, total = mid + 7 + side + PAD;
  const svg = h("svg", { viewBox: `0 0 ${total} 214`, role: "group", "aria-label": "Tooth chart, patient's right on the left" });
  svg.append(h("line", { class: "midline", x1: mid, y1: 2, x2: mid, y2: 212 }), h("line", { class: "occlusal", x1: PAD - 10, y1: 110, x2: total - PAD + 10, y2: 110 }),
    h("text", { class: "side", x: 4, y: 106 }, "R"), h("text", { class: "side", x: total - 4, y: 106, "text-anchor": "end" }, "L"));
  const place = (q, n) => { // x of tooth n in quadrant q; patient's right is drawn on the viewer's left
    let off = 0;
    for (let i = 1; i < n; i++) off += WIDTH[i] + GAP;
    return q === 1 || q === 4 ? mid - 7 - off - WIDTH[n] : mid + 7 + off;
  };
  for (const q of [1, 2, 3, 4]) for (let n = 1; n <= 8; n++) {
    const fdi = q * 10 + n, w = WIDTH[n], x = place(q, n), upper = q <= 2;
    const fs = (byTooth[fdi] || []).sort((a, b) => PRIORITY.indexOf(a.label) - PRIORITY.indexOf(b.label));
    const top = fs[0];
    const ink = top ? CHART_INK[INK[top.label] || "red"] : null;
    const style = top ? (top.status === "confirmed" ? `fill:${ink};stroke:${ink}` : `fill:color-mix(in srgb, ${ink} 16%, var(--paper));stroke:${ink};stroke-width:1.6`) : false;
    const shape = h("path", { d: toothPath(w, n), transform: upper ? `translate(${x},8)` : `translate(${x},206) scale(1,-1)`, style });
    const label = h("text", { x: x + w / 2, y: upper ? 96 : 128 }, fdi);
    const names = fs.map((f) => `${WORDS(f.label)}${f.status === "confirmed" ? ", confirmed" : ""}`);
    const lines = [`${fdi}, ${toothWords(fdi)}`, ...(names.length ? names : [seen.has(fdi) ? "Nothing charted" : "Not seen on this X-ray"])];
    svg.append(h("g", {
      class: `tooth${seen.has(fdi) || fs.length ? "" : " unseen"}${state.selectedTooth === fdi ? " selected" : ""}`,
      tabindex: "0", role: "button", "data-fdi": fdi, "aria-pressed": state.selectedTooth === fdi ? "true" : "false", "aria-label": lines.join(", "),
      onclick: () => selectTooth(fdi),
      onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); selectTooth(fdi, true); } },
      onmouseenter: (e) => showTip(lines, e.clientX, e.clientY), onmousemove: (e) => showTip(lines, e.clientX, e.clientY), onmouseleave: hideTip,
    }, shape, label));
  }
  document.getElementById("odontogram").replaceChildren(svg);
}

// ---------------------------------------------------------------- findings table and review

function drawFindings() {
  const s = state.study;
  const body = document.getElementById("findings");
  const done = s.findings.filter((f) => f.status !== "pending").length;
  document.getElementById("review-progress").textContent = s.findings.length ? `${done} of ${s.findings.length} decided` : "";
  document.getElementById("progress-bar").style.width = s.findings.length ? `${(100 * done) / s.findings.length}%` : "0";
  if (!s.findings.length) {
    body.replaceChildren(h("tr", {}, h("td", { colspan: "4", class: "report-note" }, "Nothing was flagged on this X-ray. Read it yourself before telling the patient it's clear.")));
    return;
  }
  body.replaceChildren(...ordered().map((f) => {
    const word = WORDS(f.label), ink = INK[f.label] || "red";
    const decide = (status, cls, text) => h("button", { class: cls, "aria-label": `${text === "Yes" ? "Confirm" : "Reject"} ${word}${f.fdi ? ` on tooth ${f.fdi}` : ""}`,
      "aria-pressed": f.status === status ? "true" : "false",
      onclick: (e) => { e.stopPropagation(); review(f.id, f.status === status ? "pending" : status); } }, h("span", { class: "mark", "aria-hidden": "true" }), text);
    const isActive = state.activeFinding === f.id || (state.activeFinding == null && state.selectedTooth && f.fdi === state.selectedTooth);
    return h("tr", {
      class: `${f.status}${isActive ? " active" : ""}`, "data-id": f.id,
      onclick: () => setActive(f.id, { zoom: true, scroll: false }),
      onmouseenter: () => linkHover(f.id, true), onmouseleave: () => linkHover(f.id, false),
    },
      h("td", {}, h("span", { class: `tooth-no num ink-${ink}` }, f.fdi ?? "?")),
      h("td", {}, h("span", { class: "f-name" }, h("span", { class: `abbr ink-${ink}` }, ABBR[f.label]), word),
        h("span", { class: "f-where" }, f.fdi ? cap(toothWords(f.fdi)) : "Not linked to a tooth")),
      h("td", { class: "pct num", title: "How sure the AI is" }, `${Math.round(f.conf * 100)}%`),
      h("td", {}, h("div", { class: "decide" }, decide("confirmed", "yes", "Yes"), decide("rejected", "no", "No"))));
  }));
}

const VERB = { confirmed: "Confirmed", rejected: "Rejected", pending: "Cleared the decision on" };

async function review(fid, status, { advance = false, quiet = false } = {}) {
  const f = findingById(fid);
  const prev = f.status;
  if (prev === status) return;
  f.status = status; // optimistic: the chart reacts instantly, the server catches up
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
    const what = `${WORDS(f.label).toLowerCase()}${f.fdi ? ` on ${f.fdi}` : ""}`;
    toast(`${VERB[status]} ${what}`, status === "pending" ? {} : { action: { label: "Undo", fn: () => review(fid, prev, { quiet: true }) } });
  }
  if (status !== "pending" && !state.study.findings.some((x) => x.status === "pending")) toast("Every finding is decided. The patient copy is ready to print.");
}

function drawReport() {
  const s = state.study;
  const pending = s.findings.filter((f) => f.status === "pending").length;
  const copy = withTip(h("button", { class: "icon-btn no-print", "aria-label": "Copy the text", onclick: async () => {
    try { await navigator.clipboard.writeText(s.report.join("\n\n")); toast("Copied the patient copy"); }
    catch { toast("Copying isn't allowed here. Select the text instead.", { tone: "error" }); }
  } }, icon("copy")), "Copy text");
  const printBtn = withTip(h("button", { class: "icon-btn no-print", "aria-label": "Print", onclick: () => print() }, icon("printer")), "Print");
  document.getElementById("report-panel").replaceChildren(
    h("span", { class: "cut", "aria-hidden": "true" }, "Patient copy, tear here"),
    h("div", { class: "slip-head" }, h("h2", {}, `For ${state.patient.name}`),
      h("div", { class: "no-print" }, h("span", { class: "hint num" }, `Record No. ${recordNo(state.patient.id)}, ${fmtDate(s.created_at)}  `), copy, printBtn)),
    pending ? h("p", { class: "report-note no-print" }, `Only confirmed findings are written here. ${pending} still need${pending === 1 ? "s" : ""} your decision.`) : null,
    h("div", { class: "report" }, s.report.map((line) => h("p", {}, line))));
}

// ---------------------------------------------------------------- keyboard

document.addEventListener("keydown", (e) => {
  if (!state.user) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); return openPalette(); }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (document.querySelector("dialog[open]")) return;
  if (e.key === "Escape" && document.querySelector(".drawer")) return closeDrawer();
  const typing = e.target.closest?.("input:not([type=checkbox]):not([type=range]), select, textarea");
  if (e.key === "Escape" && !typing && state.study && (state.activeFinding != null || state.selectedTooth)) return clearSelection();
  if (typing) return;
  if (e.key === "?") return openHelp();
  if (state.view !== "patients") return;
  if (e.key === "[" && state.patient?.name) { e.preventDefault(); return toggleIndex(); }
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

// ---------------------------------------------------------------- requests log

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
  document.getElementById("view").replaceChildren(h("div", { class: "log-wrap" }, h("section", { class: "log" },
    h("div", { class: "log-head" },
      h("div", {}, h("h1", {}, "Patient requests"), h("p", {}, "Sent from the clinic's public page, most urgent first. Call each patient back, then file the request.")),
      h("div", { class: "filters", role: "tablist", "aria-label": "Filter by urgency", id: "chips" })),
    h("div", { id: "queue-body" }, h("div", { style: "display:grid;gap:0.4rem;padding:1rem" }, [1, 2, 3].map(() => h("div", { class: "skeleton" })))))));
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
    role: "tab", "aria-selected": state.queueFilter === k ? "true" : "false", onclick: () => { state.queueFilter = k; renderQueueBody(); },
  }, k === "all" ? "All" : URGENCY_WORDS[k], h("span", { class: "num" }, counts[k] || 0))));
  const shown = state.queueFilter === "all" ? q : q.filter((t) => t.urgency === state.queueFilter);
  if (!shown.length) {
    body.replaceChildren(blank(q.length ? "Nothing in this group" : "No open requests",
      q.length ? "Choose another filter to see the other requests." : "Requests that patients send from the clinic's public page are logged here."));
    return;
  }
  body.replaceChildren(h("table", { class: "log-table" },
    h("thead", {}, h("tr", {}, ["How soon", "Patient", "Reason", "Photo", "Received", "Status"].map((t, i) => h("th", { class: i === 2 ? "why" : i === 3 ? "ph" : "" }, h("span", { class: "cap" }, t))))),
    h("tbody", {}, shown.map((t) => h("tr", { "data-level": t.urgency, "data-id": `req-${t.id}`, tabindex: "0",
      "aria-label": `${t.name}, ${URGENCY_WORDS[t.urgency]}, ${STATUS_WORDS[t.status]}`,
      onclick: () => openDrawer(t), onkeydown: (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openDrawer(t); } } },
      h("td", {}, h("span", { class: "urg" }, URGENCY_WORDS[t.urgency])),
      h("td", {}, h("span", { class: "who-name" }, t.name), h("span", { class: "hint num" }, t.phone)),
      h("td", { class: "why" }, t.reasons.join(", ")),
      h("td", { class: "ph" }, t.image_file ? h("img", { class: "log-thumb", src: `/api/images/${t.image_file}`, alt: "", loading: "lazy" }) : h("span", { class: "hint" }, "None")),
      h("td", { class: "hint" }, h("time", { datetime: new Date(t.created_at * 1000).toISOString(), title: fmtTime(t.created_at) }, ago(t.created_at))),
      h("td", {}, h("span", { class: "status-tag" }, STATUS_WORDS[t.status])))))));
}

function closeDrawer() {
  const d = document.querySelector(".drawer");
  if (!d) return;
  document.querySelector(".scrim")?.remove();
  d.classList.add("out");
  setTimeout(() => d.remove(), reduceMotion ? 0 : 200);
}

function openDrawer(t) {
  closeDrawer();
  const sym = t.symptoms || {};
  const flags = [sym.fever && "fever", sym.trauma && "broken or knocked-out tooth", sym.bleeding && "bleeding that won't stop", sym.breathing && "trouble breathing or swallowing"].filter(Boolean);
  const kinds = [...new Set(t.findings.map((f) => f.plain))];
  const statusBtn = (status, label) => h("button", { class: "btn btn-line", disabled: t.status === status, onclick: () => setRequestStatus(t, status) }, label);
  const cell = (label, ...content) => h("div", { class: "cell" }, h("span", { class: "cap" }, label), ...content);
  const drawer = h("aside", { class: "drawer", role: "dialog", "aria-modal": "true", "aria-labelledby": "drawer-title" },
    h("div", { class: "drawer-head", "data-level": t.urgency },
      h("div", {}, h("h1", { id: "drawer-title" }, t.name), h("span", { class: "urg" }, URGENCY_WORDS[t.urgency]), h("span", { class: "hint" }, `, ${STATUS_WORDS[t.status].toLowerCase()}`)),
      h("button", { class: "icon-btn", "aria-label": "Close", onclick: closeDrawer }, icon("x"))),
    h("div", { class: "drawer-body" },
      cell("Phone", h("a", { href: `tel:${t.phone}`, class: "num" }, t.phone)),
      cell("Received", h("span", {}, `${fmtTime(t.created_at)}, ${ago(t.created_at).toLowerCase()}`)),
      cell("Why this urgency", h("ul", { class: "reasons" }, t.reasons.map((r) => h("li", {}, r)))),
      cell("What they told us", h("span", {}, cap([`pain ${sym.pain ?? 0} out of 10`, sym.swelling === "face" ? "face or jaw swollen" : sym.swelling === "gum" ? "gums swollen" : "no swelling", ...flags].join(", ")))),
      t.image_file ? cell("Photo",
        h("div", { class: "photo-check" }, h("img", { src: `/api/images/${t.image_file}`, alt: `Photo from ${t.name}` }), photoOverlay(t.findings)),
        kinds.length ? h("ul", { class: "legend" }, kinds.map((k) => h("li", {}, h("span", { class: "swatch", style: `background:${PHOTO_COLORS[k]}` }), k)))
          : h("span", { class: "hint" }, "The photo check found nothing, or it hasn't run.")) : null),
    h("div", { class: "drawer-foot" },
      h("a", { class: "btn", href: `tel:${t.phone}` }, icon("phone"), `Call ${t.name.split(" ")[0]}`),
      h("div", { class: "row" }, statusBtn("contacted", "Mark as called"), statusBtn("booked", "Mark as booked")),
      h("button", { class: "btn btn-text", disabled: t.status === "closed", onclick: () => setRequestStatus(t, "closed") }, "Close the request")));
  document.body.append(h("div", { class: "scrim", onclick: closeDrawer }), drawer);
  drawer.querySelector(".icon-btn").focus();
}

async function setRequestStatus(t, status, { quiet = false } = {}) {
  const prev = t.status;
  try {
    await api(`/api/triage/${t.id}`, { method: "PATCH", json: { status } });
  } catch (ex) {
    toast(ex.message, { tone: "error" });
    return;
  }
  t.status = status;
  closeDrawer();
  const row = document.querySelector(`[data-id="req-${t.id}"]`);
  if ((status === "booked" || status === "closed") && row) {
    row.classList.add("leaving");
    await new Promise((r) => setTimeout(r, reduceMotion ? 0 : 240));
  }
  await refreshNewCount();
  renderQueueBody();
  if (!quiet) toast(`${t.name}: ${STATUS_WORDS[status].toLowerCase()}`, { action: { label: "Undo", fn: () => setRequestStatus(t, prev, { quiet: true }) } });
}

boot();
