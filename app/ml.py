"""Model loading, inference, tooth-number matching, triage rules and patient-facing wording."""
import threading
from functools import lru_cache
from pathlib import Path

MODEL_DIR = Path(__file__).resolve().parent.parent / "models"
MODELS = {
    "teeth": MODEL_DIR / "teeth.pt",        # UFBA-425 (CC BY 4.0): 32 FDI tooth numbers
    "findings": MODEL_DIR / "findings.pt",  # PanoraDent (CC BY 4.0): 7 X-ray findings
    "photo": MODEL_DIR / "photo.pt",        # AlphaDent (CC BY 4.0): 4 classes, with outlines
}
# Minimum confidence the app shows a detection at. tools/report.py scores the models at these same values.
CONF = {"teeth": 0.5, "findings": 0.35, "photo": 0.4}
TEETH_INPUT = 640  # UFBA-425 X-rays are squashed to 640x640, so the teeth model sees them that way too
_lock = threading.Lock()  # one inference at a time: keeps a 6 GB GPU from running out of memory


class ModelMissing(RuntimeError):
    pass


def _load(kind):
    path = MODELS[kind]
    if not path.exists():
        raise ModelMissing(f"{path.name} is not in the models folder yet. See README, section 'Models'.")
    return _load_file(str(path), path.stat().st_mtime)  # a retrained file has a new mtime, so it is reloaded


@lru_cache(maxsize=3)
def _load_file(path, mtime):
    import torch  # imported lazily so the web app starts fast
    from . import vision
    return vision.load(path, "cuda" if torch.cuda.is_available() else "cpu")


def models_status():
    return {k: p.exists() for k, p in MODELS.items()}


def _predict(kind, img, conf):
    from . import vision
    model, meta = _load(kind)
    with _lock:
        return vision.predict(model, meta, img, conf)


# ---------------------------------------------------------------- X-rays

QUADRANT = {1: "upper right", 2: "upper left", 3: "lower left", 4: "lower right"}
TOOTH = {1: "central incisor", 2: "lateral incisor", 3: "canine", 4: "first premolar",
         5: "second premolar", 6: "first molar", 7: "second molar", 8: "wisdom tooth"}
FDI = [q * 10 + t for q in range(1, 5) for t in range(1, 9)]  # teeth model class i -> FDI number


def tooth_name(fdi):
    return f"{QUADRANT[fdi // 10]} {TOOTH[fdi % 10]}" if fdi else "a tooth we could not number"


def overlap(finding, tooth):
    """Share of the finding box that lies inside the tooth box."""
    ax1, ay1, ax2, ay2 = finding
    bx1, by1, bx2, by2 = tooth
    iw, ih = max(0.0, min(ax2, bx2) - max(ax1, bx1)), max(0.0, min(ay2, by2) - max(ay1, by1))
    area = max((ax2 - ax1) * (ay2 - ay1), 1e-9)
    return iw * ih / area


def assign_teeth(findings, teeth, min_overlap=0.3):
    for f in findings:
        best = max(teeth, key=lambda t: overlap(f["box"], t["box"]), default=None)
        f["fdi"] = best["fdi"] if best and overlap(f["box"], best["box"]) >= min_overlap else None
    return findings


def analyze_xray(img):
    rgb = img.convert("RGB")
    # boxes come back as fractions of the image, so they are valid on the unsquashed X-ray too
    raw_teeth = _predict("teeth", rgb.resize((TEETH_INPUT, TEETH_INPUT)), conf=CONF["teeth"])
    findings = _predict("findings", rgb, conf=CONF["findings"])
    best = {}
    for t in raw_teeth:  # keep the most confident box per tooth number
        fdi = FDI[t["cls"]]
        if fdi not in best or t["conf"] > best[fdi]["conf"]:
            best[fdi] = {"fdi": fdi, "conf": t["conf"], "box": t["box"]}
    teeth = sorted(best.values(), key=lambda t: t["fdi"])
    findings = assign_teeth(findings, teeth)
    for i, f in enumerate(findings):
        f["id"], f["status"] = i, "pending"  # a dentist must confirm before it reaches the patient
        if f["label"] == "Missing Tooth":
            f["fdi"] = None  # a gap has no tooth to overlap; the tooth chart shows gaps as "not seen"
    return teeth, findings


EXPLAIN = {
    "Dental Caries": "There is a cavity in your {tooth}. A filling usually fixes this.",
    "Periapical Lesion": "There are signs of infection at the root tip of your {tooth}. This usually needs a root canal treatment or, in some cases, removal of the tooth.",
    "Tooth Fracture": "Your {tooth} has a crack or break. Treating it early gives the best chance of saving the tooth.",
    "Retained Root": "Only the root of your {tooth} is left. It usually needs to be removed or rebuilt.",
    "Impacted Third Molar": "Your {tooth} is stuck under the gum or bone and cannot come in fully. We will check whether it needs to be removed.",
    "Endodontically Treated Tooth": "Your {tooth} has had a root canal treatment before. We will keep an eye on it.",
    "Missing Tooth": "There is a gap where a tooth is missing. We can talk about options to fill it.",
}


def patient_report(patient_name, findings):
    confirmed = sorted((f for f in findings if f["status"] == "confirmed"), key=lambda f: f["fdi"] or 99)
    first = patient_name.split()[0] if patient_name.strip() else "there"
    if not confirmed:
        return [f"Hi {first}, your dentist reviewed your X-ray and did not confirm any problems that need treatment."]
    lines = [f"Hi {first}, here is what your dentist found on your X-ray:"]
    for f in confirmed:
        line = EXPLAIN.get(f["label"], "Your dentist noted something on your {tooth}.").format(tooth=tooth_name(f["fdi"]))
        if line not in lines:  # several missing-tooth gaps read as one sentence
            lines.append(line)
    lines.append("Your dentist will go through the treatment options and costs with you.")
    return lines


# ---------------------------------------------------------------- phone photos

def analyze_photo(img):
    out = _predict("photo", img.convert("RGB"), conf=CONF["photo"])
    return [f for f in out if f.get("polygon")]


def is_caries(label: str) -> bool:
    return label == "Caries"


def photo_label(label: str) -> str:
    return {"Abrasion": "Worn enamel", "Filling": "Existing filling", "Crown": "Existing crown",
            "Caries": "Possible cavity"}.get(label, label)


# ---------------------------------------------------------------- triage

URGENCY_ORDER = ["routine", "soon", "urgent", "emergency"]


def triage(symptoms: dict, photo_findings: list):
    """Rule-based on purpose: every outcome comes with the reasons that caused it."""
    level, reasons = "routine", []

    def raise_to(new, why):
        nonlocal level
        reasons.append(why)
        if URGENCY_ORDER.index(new) > URGENCY_ORDER.index(level):
            level = new

    if symptoms.get("breathing"):
        raise_to("emergency", "Trouble breathing or swallowing")
    if symptoms.get("swelling") == "face":
        raise_to("urgent", "Swelling in the face or jaw")
    if symptoms.get("fever"):
        raise_to("urgent", "Fever together with tooth pain")
    if symptoms.get("trauma"):
        raise_to("urgent", "Broken or knocked-out tooth")
    if symptoms.get("bleeding"):
        raise_to("urgent", "Bleeding that does not stop")
    pain = symptoms.get("pain", 0)
    if pain >= 7:
        raise_to("urgent", f"Severe pain ({pain} out of 10)")
    elif pain >= 4:
        raise_to("soon", f"Moderate pain ({pain} out of 10)")
    if symptoms.get("swelling") == "gum":
        raise_to("soon", "Swollen gums")
    cavities = sum(1 for f in photo_findings if is_caries(f["label"]))
    if cavities:
        raise_to("soon", f"Photo shows {cavities} possible {'cavity' if cavities == 1 else 'cavities'}")
    if not reasons:
        reasons.append("No warning signs reported")
    return level, reasons
