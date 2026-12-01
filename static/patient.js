"use strict";

const form = document.getElementById("triage");
const capture = document.getElementById("capture");
const photoInput = form.elements.photo;
const errorBox = document.getElementById("form-error");

const pain = document.getElementById("pain");
const painOut = document.getElementById("pain-out");
pain.addEventListener("input", () => { painOut.textContent = pain.value; });

let previewUrl = null;
photoInput.addEventListener("change", () => {
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  capture.querySelector("img")?.remove();
  const file = photoInput.files[0];
  if (!file) return;
  previewUrl = URL.createObjectURL(file);
  capture.prepend(h("img", { src: previewUrl, alt: "Your photo" }));
  capture.querySelector(".capture-text").firstChild.textContent = "Retake photo";
});

const VERDICT = {
  emergency: ["Go to the nearest emergency room now.", "Trouble breathing or swallowing can be life-threatening. Don't wait for our call."],
  urgent: ["Please come in today.", "We'll call you as soon as possible to fit you in. If it gets worse, call the clinic."],
  soon: ["Book a visit in the next few days.", "We'll call you to choose a time."],
  routine: ["A regular check-up is fine.", "We'll call you to choose a time that suits you."],
};

function showError(msg) {
  errorBox.textContent = msg;
  errorBox.hidden = false;
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  errorBox.hidden = true;
  if (!form.elements.name.value.trim()) return showError("Enter your full name.");
  if (!form.elements.phone.checkValidity() || !form.elements.phone.value) return showError("Enter a mobile number we can call.");
  if (!form.elements.consent.checked) return showError("Tick the consent box so we can store your request.");

  const data = new FormData(form);
  if (!photoInput.files.length) data.delete("photo");
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  button.textContent = "Sending";
  try {
    const result = await api("/api/triage", { method: "POST", form: data });
    showAnswer(result, photoInput.files[0]);
  } catch (err) {
    showError(err.message);
  } finally {
    button.disabled = false;
    button.textContent = "Send to the clinic";
  }
});

function showAnswer(r, file) {
  const [title, line] = VERDICT[r.urgency];
  const answer = document.getElementById("answer");
  const kinds = [...new Set(r.findings.map((f) => f.plain))];
  answer.replaceChildren(
    h("div", { class: "verdict", "data-level": r.urgency }, h("h2", {}, title), h("p", {}, line)),
    h("section", {},
      h("h3", {}, "Why we said this"),
      h("ul", { class: "reasons" }, r.reasons.map((x) => h("li", {}, x)))),
    !file ? "" : !r.photo_checked
      ? h("section", {}, h("h3", {}, "Your photo"), h("p", {}, "We received your photo. A dentist will look at it before calling you."))
      : h("section", {},
        h("h3", {}, "What the photo check noticed"),
        h("div", { class: "photo-check" }, h("img", { src: previewUrl, alt: "Your photo with marked areas" }), photoOverlay(r.findings)),
        kinds.length
          ? h("ul", { class: "legend" }, kinds.map((k) => h("li", {}, h("span", { class: "swatch", style: `background:${PHOTO_COLORS[k] || "#fff"}` }), k)))
          : h("p", { class: "muted" }, "Nothing stood out in the photo. A dentist will still look at it."),
        h("p", { class: "hint" }, "This is an automatic screening, not a diagnosis. Only a dentist can tell you what's wrong.")),
    h("p", { class: "ref" }, `Your request number is ${r.ref}. Mention it if you call us.`),
  );
  document.getElementById("ask").hidden = true;
  answer.hidden = false;
  answer.focus();
  window.scrollTo(0, 0);
}
