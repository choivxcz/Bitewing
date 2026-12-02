"""Download the three CC BY 4.0 datasets and convert them to one YOLO-style layout.

    .venv\\Scripts\\python tools\\prepare_data.py            # all three
    .venv\\Scripts\\python tools\\prepare_data.py findings   # or just one: teeth | findings | photo

Result: datasets/<kind>/{images,labels}/{train,val}/ plus classes.txt
  teeth     UFBA-425   (Figshare 10.6084/m9.figshare.29827475)   about 25 MB
  findings  PanoraDent (Mendeley 10.17632/2w8ppb94s4)             about 600 MB
            + DENTEX   (Zenodo 10.5281/zenodo.7812323)              about 11 GB, root infections and impacted wisdom teeth
  photo     AlphaDent  (Zenodo 10.5281/zenodo.16582489, read from the authors' Hugging Face copy)  about 4.3 GB
All CC BY 4.0: free for any use, including commercial, as long as you credit the authors (see README).
Downloads resume: finished files are skipped on the next run.
"""
import io
import json
import random
import shutil
import sys
import urllib.request
import zipfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent / "datasets"
DOWNLOADS = ROOT / "_downloads"

UFBA_IMAGES = "https://ndownloader.figshare.com/files/56911727"
UFBA_BOXES = "https://ndownloader.figshare.com/files/56911724"
PANORADENT = ("https://data.mendeley.com/public-files/datasets/2w8ppb94s4/files/"
              "5101eae6-e1e7-4871-9547-72743c36e70a/file_downloaded")
ALPHADENT = "datasets/ZFTurbo/AlphaDent/AlphaDent.zip"
DENTEX = "https://zenodo.org/records/7812323/files/training_data.zip?download=1"
# DENTEX boxes the whole tooth. That matches PanoraDent for these two, but PanoraDent boxes caries as the lesion only,
# so DENTEX's caries and deep caries are left unlabelled (not taught as "nothing", see partial.json and tools/train.py).
DENTEX_USE = {"Periapical Lesion": "Periapical Lesion", "Impacted": "Impacted Third Molar"}

TEETH_CLASSES = [str(q * 10 + t) for q in range(1, 5) for t in range(1, 9)]  # UFBA ids 0-31 -> FDI 11-48
# PanoraDent: keep the 7 target classes; Attrition, Cyst, Periapical Abnormality, Periodontal Pocket have too few boxes
FINDINGS_FROM = {2: "Dental Caries", 3: "Endodontically Treated Tooth", 4: "Impacted Third Molar",
                 5: "Missing Tooth", 7: "Periapical Lesion", 9: "Retained Root", 10: "Tooth Fracture"}
FINDINGS_CLASSES = list(FINDINGS_FROM.values())
PHOTO_CLASSES = ["Abrasion", "Filling", "Crown", "Caries"]  # AlphaDent ids 3-8 are caries subtypes -> 3


def fetch(url, name):
    dest = DOWNLOADS / name
    if not dest.exists():
        DOWNLOADS.mkdir(parents=True, exist_ok=True)
        dest.parent.mkdir(parents=True, exist_ok=True)
        print(f"Downloading {name}...")
        tmp = dest.with_suffix(".part")
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (dataset download)"})  # Mendeley refuses urllib's default
        with urllib.request.urlopen(req) as r, open(tmp, "wb") as f:
            shutil.copyfileobj(r, f, 1 << 20)
        tmp.replace(dest)
    return dest


def remap(text, mapping):
    """Rewrite YOLO label lines with new class ids; lines whose class is not in mapping are dropped."""
    out = []
    for line in text.splitlines():
        parts = line.split()
        if parts and int(parts[0]) in mapping:
            out.append(" ".join([str(mapping[int(parts[0])])] + parts[1:]))
    return "\n".join(out)


def save_image(data: bytes, dest: Path, max_side: int):
    """Shrink very large images once here instead of on every training step (labels are fractions, so they stay valid)."""
    img = Image.open(io.BytesIO(data)).convert("RGB")
    if max(img.size) > max_side:
        img.thumbnail((max_side, max_side))
    dest.parent.mkdir(parents=True, exist_ok=True)
    img.save(dest, "JPEG", quality=92)


def write(kind, split, stem, image_bytes, label_text, max_side):
    out = ROOT / kind
    save_image(image_bytes, out / "images" / split / f"{stem}.jpg", max_side)
    lbl = out / "labels" / split / f"{stem}.txt"
    lbl.parent.mkdir(parents=True, exist_ok=True)
    lbl.write_text(label_text)


def start(kind, classes):
    shutil.rmtree(ROOT / kind, ignore_errors=True)
    (ROOT / kind).mkdir(parents=True)
    (ROOT / kind / "classes.txt").write_text("\n".join(classes) + "\n")


def teeth():
    start("teeth", TEETH_CLASSES)
    with zipfile.ZipFile(fetch(UFBA_IMAGES, "ufba_images.zip")) as zi, zipfile.ZipFile(fetch(UFBA_BOXES, "ufba_boxes.zip")) as zb:
        labels = {Path(n).stem: zb.read(n).decode() for n in zb.namelist()
                  if n.startswith("boundinng_boxes/") and n.endswith(".txt")}
        images = sorted(n for n in zi.namelist() if n.startswith("numbering_xrays/") and n.endswith(".jpg"))
        random.Random(42).shuffle(images)
        n_val = len(images) // 7  # about 15 %, there is no official split
        for i, n in enumerate(images):
            stem = Path(n).stem
            if stem in labels:
                write("teeth", "val" if i < n_val else "train", stem, zi.read(n), labels[stem], 640)
    report("teeth")


def findings():
    start("findings", FINDINGS_CLASSES)
    mapping = {old: new for new, old in enumerate(FINDINGS_FROM)}
    with zipfile.ZipFile(fetch(PANORADENT, "panoradent.zip")) as z:
        names = z.namelist()
        prefix = next(n[: -len("splits/train.txt")] for n in names if n.endswith("splits/train.txt"))
        # the official fixed split: 915 train / 191 valid / 189 test. Test stays untouched for your final report.
        for split, file in (("train", "train.txt"), ("val", "valid.txt"), ("test", "test.txt")):
            for line in z.read(prefix + "splits/" + file).decode().split():
                stem = Path(line).stem
                label = prefix + f"labels/{stem}.txt"
                text = z.read(label).decode() if label in names else ""
                write("findings", split, stem, z.read(prefix + f"images/{stem}.jpg"), remap(text, mapping), 2048)
    dentex()
    report("findings")


def dentex_labels(coco, image, classes):
    """YOLO lines for one DENTEX image, keeping only the DENTEX_USE diagnoses."""
    names = {c["id"]: c["name"] for c in coco["categories_3"]}
    w, h = image["width"], image["height"]
    lines = []
    for a in coco["annotations"]:
        ours = DENTEX_USE.get(names[a["category_id_3"]]) if a["image_id"] == image["id"] else None
        if ours:
            x, y, bw, bh = a["bbox"]
            lines.append(f"{classes.index(ours)} {(x + bw / 2) / w:.6f} {(y + bh / 2) / h:.6f} {bw / w:.6f} {bh / h:.6f}")
    return "\n".join(lines)


def dentex():
    """Adds DENTEX's 705 fully labelled X-rays (no official test labels are public): 75% train, 10% val, 15% test."""
    with zipfile.ZipFile(fetch(DENTEX, "dentex/training_data.zip")) as z:
        names = z.namelist()
        coco = json.loads(z.read(next(n for n in names if n.endswith("train_quadrant_enumeration_disease.json"))))
        files = {Path(n).name: n for n in names if "quadrant-enumeration-disease/xrays/" in n and n.endswith(".png")}
        images = sorted(coco["images"], key=lambda i: i["file_name"])
        random.Random(42).shuffle(images)
        n_val, n_test = len(images) // 10, len(images) * 15 // 100
        for k, image in enumerate(images):
            split = "val" if k < n_val else "test" if k < n_val + n_test else "train"
            write("findings", split, "dentex_" + Path(image["file_name"]).stem, z.read(files[image["file_name"]]),
                  dentex_labels(coco, image, FINDINGS_CLASSES), 2048)
    (ROOT / "findings" / "partial.json").write_text(json.dumps({"dentex_": sorted(set(DENTEX_USE.values()))}))


def photo():
    from huggingface_hub import HfFileSystem
    start("photo", PHOTO_CLASSES)
    mapping = {i: min(i, 3) for i in range(9)}
    with HfFileSystem().open(ALPHADENT, "rb", block_size=8 * 2**20) as f, zipfile.ZipFile(f) as z:
        names = set(z.namelist())
        todo = [n for n in sorted(names) if n.startswith(("images/train/", "images/valid/")) and not n.endswith("/")]
        for i, n in enumerate(todo, 1):  # images/test has no public labels, so it is skipped
            split, stem = ("val" if "/valid/" in n else "train"), Path(n).stem
            label = n.replace("images/", "labels/", 1).rsplit(".", 1)[0] + ".txt"
            text = z.read(label).decode() if label in names else ""
            write("photo", split, stem, z.read(n), remap(text, mapping), 1280)
            if i % 100 == 0 or i == len(todo):
                print(f"  photo {i}/{len(todo)}")
    report("photo")


def report(kind):
    counts = {s: len(list((ROOT / kind / "images" / s).glob("*.jpg"))) for s in ("train", "val", "test")}
    print(f"{kind}: " + ", ".join(f"{v} {k}" for k, v in counts.items() if v) + f" images -> {ROOT / kind}")


if __name__ == "__main__":
    assert remap("2 0.5 0.5 0.1 0.1\n0 0.1 0.1 0.1 0.1\n10 0.2 0.2 0.1 0.1",
                 {old: new for new, old in enumerate(FINDINGS_FROM)}) == "0 0.5 0.5 0.1 0.1\n6 0.2 0.2 0.1 0.1"
    assert remap("8 0.1 0.2 0.3 0.4", {i: min(i, 3) for i in range(9)}) == "3 0.1 0.2 0.3 0.4"
    _coco = {"categories_3": [{"id": 0, "name": "Impacted"}, {"id": 1, "name": "Caries"}],
             "annotations": [{"image_id": 1, "bbox": [10, 20, 30, 40], "category_id_3": 0}, {"image_id": 1, "bbox": [0, 0, 5, 5], "category_id_3": 1}]}
    assert dentex_labels(_coco, {"id": 1, "width": 100, "height": 200}, FINDINGS_CLASSES) == "2 0.250000 0.200000 0.300000 0.200000"
    jobs = {"teeth": teeth, "findings": findings, "photo": photo}
    for kind in sys.argv[1:] or jobs:
        jobs[kind]()
