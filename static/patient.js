"use strict";

const EMERGENCY_NUMBER = "911"; // Philippines and US; change for other countries
const form = document.getElementById("triage");
const capture = document.getElementById("capture");
const photoInput = form.elements.photo;
const errorBox = document.getElementById("form-error");
const sendBtn = document.getElementById("send");
const touched = new Set();
let photo = null; // { blob, url, dark }
let painPicked = false;

// static icons in the markup
document.querySelectorAll("[data-icon]").forEach((el) => el.replaceWith(icon(el.dataset.icon)));
document.querySelectorAll("[data-brand]").forEach((el) => el.replaceWith(brandMark()));

// ---------------------------------------------------------------- section progress

const sections = {
  photo: document.querySelector('[data-sec="photo"]'),
  feel: document.querySelector('[data-sec="feel"]'),
  contact: document.querySelector('[data-sec="contact"]'),
};
function markDone() {
  const done = {
    photo: Boolean(photo),
    feel: painPicked,
    contact: !fieldError("name") && !fieldError("phone") && form.elements.consent.checked,
  };
  let n = 0;
  for (const [k, ok] of Object.entries(done)) { sections[k].classList.toggle("done", ok); n += ok; }
  document.getElementById("done-count").textContent = `${n} of 3 done`;
}

// ---------------------------------------------------------------- photo: preview, light check, shrink before upload

photoInput.addEventListener("change", async () => {
  const file = photoInput.files[0];
  if (photo) URL.revokeObjectURL(photo.url);
  photo = null;
  capture.querySelector("img")?.remove();
  document.getElementById("photo-note").hidden = true;
  if (file) {
    capture.classList.add("loading");
    try {
      photo = await preparePhoto(file);
    } catch {
      photo = { blob: file, url: URL.createObjectURL(file), dark: false }; // e.g. HEIC on some browsers: send as is
    }
    capture.classList.remove("loading");
    capture.prepend(h("img", { src: photo.url, alt: "Your photo" }));
    capture.querySelector(".capture-text").textContent = "Retake photo";
    if (photo.dark) {
      const note = document.getElementById("photo-note");
      note.textContent = "This photo looks dark. If you can, retake it near a window or with the flash on.";
      note.hidden = false;
    }
  }
  markDone();
});

async function preparePhoto(file) {
  const bmp = await createImageBitmap(file); // applies the phone's rotation
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bmp.width * scale);
  canvas.height = Math.round(bmp.height * scale);
  canvas.getContext("2d").drawImage(bmp, 0, 0, canvas.width, canvas.height);
  const tiny = document.createElement("canvas");
  tiny.width = 48;
  tiny.height = Math.max(1, Math.round((48 * canvas.height) / canvas.width));
  const tctx = tiny.getContext("2d", { willReadFrequently: true });
  tctx.drawImage(canvas, 0, 0, tiny.width, tiny.height);
  const px = tctx.getImageData(0, 0, tiny.width, tiny.height).data;
  let sum = 0;
  for (let i = 0; i < px.length; i += 4) sum += 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
  if (!blob) throw new Error("could not encode");
  return { blob, url: URL.createObjectURL(blob), dark: sum / (px.length / 4) < 70 };
}

// ---------------------------------------------------------------- pain: a printed 0-10 scale

const PAIN = [[0, "No pain", "var(--form)"], [1, "Mild", "var(--form)"], [4, "Moderate", "var(--soon)"], [7, "Severe", "var(--urgent)"], [9, "Worst", "var(--emergency)"]];
const scale = document.getElementById("pain-scale");
scale.append(...Array.from({ length: 11 }, (_, v) => h("label", {},
  h("input", { type: "radio", name: "pain", value: String(v), "aria-label": `Pain ${v} out of 10` }), v)));
scale.addEventListener("change", () => {
  const v = Number(form.elements.pain.value);
  const [, word, color] = PAIN.filter(([min]) => v >= min).pop();
  painPicked = true;
  const fs = scale.closest("fieldset");
  fs.style.setProperty("--pain", color);
  document.getElementById("pain-word").textContent = `${v}, ${word.toLowerCase()}`;
  scale.querySelectorAll("label").forEach((l, i) => l.classList.toggle("on", i < v)); // fill up to the ticked box
  markDone();
});

const emergency = document.getElementById("emergency-alert");
const emergencyCall = document.getElementById("emergency-call");
emergencyCall.href = `tel:${EMERGENCY_NUMBER}`;
emergencyCall.textContent = `Call ${EMERGENCY_NUMBER}`;
form.elements.breathing.addEventListener("change", (e) => { emergency.hidden = !e.target.checked; });

// ---------------------------------------------------------------- contact: errors next to the field, shown after leaving it

function fieldError(name) {
  const el = form.elements[name];
  if (name === "name") return el.value.trim() ? "" : "Enter your full name.";
  if (!el.value.trim()) return "Enter a mobile number we can call.";
  return el.checkValidity() ? "" : "Use digits only, for example 0917 123 4567.";
}
function showFieldError(name) {
  const msg = fieldError(name);
  form.elements[name].setAttribute("aria-invalid", msg ? "true" : "false");
  document.getElementById(`${name}-cell`).classList.toggle("invalid", Boolean(msg));
  const box = document.getElementById(`${name}-error`);
  box.textContent = msg;
  box.hidden = !msg;
  return msg;
}
for (const name of ["name", "phone"]) {
  form.elements[name].addEventListener("blur", () => { touched.add(name); showFieldError(name); });
  form.elements[name].addEventListener("input", () => { if (touched.has(name)) showFieldError(name); markDone(); });
}
form.elements.consent.addEventListener("change", markDone);

// ---------------------------------------------------------------- send

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorBox.hidden = true;
  const bad = ["name", "phone"].filter((n) => { touched.add(n); return showFieldError(n); });
  if (bad.length) return form.elements[bad[0]].focus();
  if (!form.elements.consent.checked) {
    errorBox.textContent = "Tick the box above so we can keep your request.";
    errorBox.hidden = false;
    return form.elements.consent.focus();
  }
  const data = new FormData(form);
  data.delete("photo");
  if (!painPicked) data.set("pain", "0");
  if (photo) data.append("photo", photo.blob, "photo.jpg");
  sendBtn.disabled = true;
  sendBtn.replaceChildren(h("span", { class: "spinner", "aria-hidden": "true" }), "Sending");
  try {
    showReceipt(await api("/api/triage", { method: "POST", form: data }));
  } catch (err) {
    errorBox.textContent = err.message;
    errorBox.hidden = false;
  } finally {
    sendBtn.disabled = false;
    sendBtn.textContent = "Send to the clinic";
  }
});

const VERDICT = {
  emergency: ["Emergency", "Go to the nearest emergency room now.", "Trouble breathing or swallowing can be life-threatening. Don't wait for our call."],
  urgent: ["Today", "Please come in today.", "We'll call you as soon as we can to fit you in. If it gets worse, call the clinic."],
  soon: ["This week", "Book a visit in the next few days.", "We'll call you to choose a time."],
  routine: ["Routine", "A regular check-up is fine.", "We'll call you to choose a time that suits you."],
};

function showReceipt(r) {
  const [tag, title, line] = VERDICT[r.urgency];
  const kinds = [...new Set(r.findings.map((f) => f.plain))];
  const clinicTel = document.getElementById("clinic-call").getAttribute("href");
  const answer = document.getElementById("answer");
  answer.replaceChildren(h("article", { class: "receipt" },
    h("header", { class: "receipt-head", "data-level": r.urgency },
      h("div", { class: "row" }, h("span", { class: "wordmark" }, brandMark(), "Bitewing Dental"), h("span", { class: "cap num" }, `Request No. ${String(r.ref).padStart(4, "0")}`)),
      h("div", { class: "stamp" }, h("span", {}, "How soon"), h("b", {}, tag)),
      h("h1", {}, title), h("p", {}, line),
      h("div", { class: "actions" },
        r.urgency === "emergency" ? h("a", { class: "btn", href: `tel:${EMERGENCY_NUMBER}` }, icon("phone"), `Call ${EMERGENCY_NUMBER}`) : null,
        h("a", { class: `btn ${r.urgency === "emergency" ? "btn-line" : ""}`, href: clinicTel }, icon("phone"), "Call the clinic"))),
    h("section", { class: "receipt-sec" }, h("span", { class: "cap" }, "Why we said this"),
      h("ul", { class: "reasons" }, r.reasons.map((x) => h("li", {}, x)))),
    !photo ? "" : h("section", { class: "receipt-sec" },
      h("span", { class: "cap" }, r.photo_checked ? "What the photo check noticed" : "Your photo"),
      !r.photo_checked ? h("p", { class: "muted" }, "We received it. A dentist will look at it before calling you.") : [
        h("div", { class: "photo-check" }, h("img", { src: photo.url, alt: "Your photo with marked areas" }), photoOverlay(r.findings)),
        kinds.length ? h("ul", { class: "legend" }, kinds.map((k) => h("li", {}, h("span", { class: "swatch", style: `background:${PHOTO_COLORS[k] || "#000"}` }), k)))
          : h("p", { class: "muted" }, "Nothing stood out. A dentist will still look at it."),
        h("p", { class: "hint" }, "This is an automatic screening, not a diagnosis. Only a dentist can tell you what's wrong."),
      ]),
    h("section", { class: "receipt-sec" }, h("span", { class: "cap" }, "What happens next"),
      h("ol", { class: "steps-list" },
        h("li", {}, h("b", {}, "A dentist reads your request. "), "Your answers and photo go straight to the clinic."),
        h("li", {}, h("b", {}, "We call you "), `on ${form.elements.phone.value} to agree on a time.`),
        h("li", {}, h("b", {}, "Your visit. "), "Bring a list of any medicines you take."))),
    h("section", { class: "receipt-sec" },
      h("p", { class: "ref" }, "Keep this page or note your request number in case you call us."),
      h("div", {}, h("button", { class: "btn btn-line", onclick: () => location.reload() }, "Send another request")))));
  document.getElementById("ask").hidden = true;
  document.getElementById("submit-bar").hidden = true;
  answer.hidden = false;
  window.scrollTo(0, 0);
  answer.focus();
}

markDone();
