"use strict";

const EMERGENCY_NUMBER = "911"; // Philippines and US; change for other countries
const form = document.getElementById("triage");
const capture = document.getElementById("capture");
const photoInput = form.elements.photo;
const errorBox = document.getElementById("form-error");
const steps = [...document.querySelectorAll(".step")];
const touched = new Set();
let photo = null; // { blob, url, dark }

// ---------------------------------------------------------------- step completion

function stepDone(i) {
  if (i === 0) return Boolean(photo);
  if (i === 1) return touched.has("feel");
  return fieldError("name") === "" && fieldError("phone") === "" && form.elements.consent.checked;
}
function markSteps() {
  steps.forEach((s, i) => s.classList.toggle("done", stepDone(i)));
}

// ---------------------------------------------------------------- photo: preview, light check, shrink before upload

photoInput.addEventListener("change", async () => {
  const file = photoInput.files[0];
  if (photo) URL.revokeObjectURL(photo.url);
  photo = null;
  capture.querySelector("img")?.remove();
  document.getElementById("photo-note").hidden = true;
  if (!file) return markSteps();
  capture.classList.add("loading");
  try {
    photo = await preparePhoto(file);
  } catch {
    photo = { blob: file, url: URL.createObjectURL(file), dark: false }; // e.g. HEIC on some browsers: send as is
  }
  capture.classList.remove("loading");
  capture.prepend(h("img", { src: photo.url, alt: "Your photo", class: "pop-in" }));
  capture.querySelector(".capture-text").textContent = "Retake photo";
  if (photo.dark) {
    const note = document.getElementById("photo-note");
    note.textContent = "This photo looks dark. If you can, retake it near a window or with the flash on.";
    note.hidden = false;
  }
  markSteps();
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

// ---------------------------------------------------------------- pain slider

const pain = document.getElementById("pain");
const painOut = document.getElementById("pain-out");
const painWord = document.getElementById("pain-word");
const PAIN = [[0, "No pain", "var(--drape)"], [1, "Mild", "var(--drape)"], [4, "Moderate", "var(--soon)"], [7, "Severe", "var(--urgent)"], [9, "Worst", "var(--emergency)"]];
function updatePain() {
  const v = Number(pain.value);
  const [, word, color] = PAIN.filter(([min]) => v >= min).pop();
  painOut.textContent = v;
  painWord.textContent = word;
  pain.style.setProperty("--fill", `${v * 10}%`);
  document.querySelector(".pain").style.setProperty("--pain-color", color);
}
pain.addEventListener("input", () => { touched.add("feel"); updatePain(); markSteps(); });
updatePain();

// ---------------------------------------------------------------- symptoms

const emergency = document.getElementById("emergency-alert");
form.addEventListener("change", (e) => {
  if (["swelling", "fever", "trauma", "bleeding", "breathing"].includes(e.target.name)) touched.add("feel");
  if (e.target.name === "breathing") emergency.hidden = !e.target.checked;
  markSteps();
});
emergency.querySelector("a").href = `tel:${EMERGENCY_NUMBER}`;
emergency.querySelector("a").textContent = `Call ${EMERGENCY_NUMBER}`;

// ---------------------------------------------------------------- contact fields: errors next to the field, shown after leaving it

function fieldError(name) {
  const el = form.elements[name];
  if (name === "name") return el.value.trim() ? "" : "Enter your full name.";
  if (!el.value.trim()) return "Enter a mobile number we can call.";
  return el.checkValidity() ? "" : "Use digits only, for example 0917 123 4567.";
}
function showFieldError(name) {
  const msg = fieldError(name);
  const el = form.elements[name];
  el.setAttribute("aria-invalid", msg ? "true" : "false");
  const box = document.getElementById(`${name}-error`);
  box.textContent = msg;
  box.hidden = !msg;
  return msg;
}
for (const name of ["name", "phone"]) {
  form.elements[name].addEventListener("blur", () => { touched.add(name); showFieldError(name); });
  form.elements[name].addEventListener("input", () => { if (touched.has(name)) showFieldError(name); markSteps(); });
}

// ---------------------------------------------------------------- send

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.hidden = false;
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorBox.hidden = true;
  const bad = ["name", "phone"].filter((n) => { touched.add(n); return showFieldError(n); });
  if (bad.length) return form.elements[bad[0]].focus();
  if (!form.elements.consent.checked) {
    showError("Tick the consent box so we can store your request.");
    return form.elements.consent.focus();
  }

  const data = new FormData(form);
  data.delete("photo");
  if (photo) data.append("photo", photo.blob, "photo.jpg");
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  button.replaceChildren(h("span", { class: "spinner", "aria-hidden": "true" }), "Sending");
  try {
    showAnswer(await api("/api/triage", { method: "POST", form: data }));
  } catch (err) {
    showError(err.message);
  } finally {
    button.disabled = false;
    button.replaceChildren("Send to the clinic");
  }
});

const VERDICT = {
  emergency: ["Go to the nearest emergency room now.", "Trouble breathing or swallowing can be life-threatening. Don't wait for our call."],
  urgent: ["Please come in today.", "We'll call you as soon as possible to fit you in. If it gets worse, call the clinic."],
  soon: ["Book a visit in the next few days.", "We'll call you to choose a time."],
  routine: ["A regular check-up is fine.", "We'll call you to choose a time that suits you."],
};

function showAnswer(r) {
  const [title, line] = VERDICT[r.urgency];
  const answer = document.getElementById("answer");
  const kinds = [...new Set(r.findings.map((f) => f.plain))];
  const clinicTel = document.querySelector(".clinic-bar a[href^='tel:']").getAttribute("href");
  answer.replaceChildren(
    h("div", { class: "verdict", "data-level": r.urgency },
      h("h2", {}, title), h("p", {}, line),
      h("div", { class: "verdict-actions" },
        r.urgency === "emergency" ? h("a", { class: "btn btn-light", href: `tel:${EMERGENCY_NUMBER}` }, `Call ${EMERGENCY_NUMBER}`) : null,
        h("a", { class: r.urgency === "emergency" ? "btn btn-outline-light" : "btn btn-light", href: clinicTel }, "Call the clinic"))),
    h("section", { class: "reveal" },
      h("h3", {}, "Why we said this"),
      h("ul", { class: "reasons" }, r.reasons.map((x) => h("li", {}, x)))),
    !photo ? "" : !r.photo_checked
      ? h("section", { class: "reveal" }, h("h3", {}, "Your photo"), h("p", {}, "We received your photo. A dentist will look at it before calling you."))
      : h("section", { class: "reveal" },
        h("h3", {}, "What the photo check noticed"),
        h("div", { class: "photo-check" }, h("img", { src: photo.url, alt: "Your photo with marked areas" }), photoOverlay(r.findings)),
        kinds.length
          ? h("ul", { class: "legend" }, kinds.map((k) => h("li", {}, h("span", { class: "swatch", style: `background:${PHOTO_COLORS[k] || "#fff"}` }), k)))
          : h("p", { class: "muted" }, "Nothing stood out in the photo. A dentist will still look at it."),
        h("p", { class: "hint" }, "This is an automatic screening, not a diagnosis. Only a dentist can tell you what's wrong.")),
    h("div", { class: "reveal after" },
      h("p", { class: "ref" }, `Your request number is ${r.ref}. Mention it if you call us.`),
      h("button", { class: "btn btn-quiet", onclick: () => location.reload() }, "Send another request")),
  );
  document.getElementById("ask").hidden = true;
  answer.hidden = false;
  answer.focus();
  window.scrollTo(0, 0);
}
