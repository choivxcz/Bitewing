"""Score the three trained models on images they were not trained on and write models/report.json,
which the staff app shows on its "AI report" page.

    .venv\\Scripts\\python tools\\report.py            # all three models, ~2-5 minutes on a laptop GPU
    .venv\\Scripts\\python tools\\report.py findings   # just one (the others keep their last scores)

Uses the test split when the dataset has one (never seen in training), otherwise the validation split
(not trained on, but used to pick the best epoch, so its scores lean slightly optimistic).
Everything is scored at IoU 0.5 and at the same confidence cut-offs the app uses (app/ml.py CONF).
"""
import json
import random
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import torch
import torchvision

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from app import ml, vision  # noqa: E402
from tools.train import YoloDataset  # noqa: E402

OUT = ROOT / "models" / "report.json"
DATASETS = {
    "teeth": dict(title="Tooth numbering", source="UFBA-425", license="CC BY 4.0",
                  url="https://figshare.com/articles/dataset/UFBA-425/29827475"),
    "findings": dict(title="X-ray findings", source="PanoraDent", license="CC BY 4.0",
                     url="https://data.mendeley.com/datasets/2w8ppb94s4",
                     also=dict(source="DENTEX", note="root infections and impacted wisdom teeth", url="https://zenodo.org/records/7812323")),
    "photo": dict(title="Phone photo check", source="AlphaDent", license="CC BY 4.0",
                  url="https://zenodo.org/records/16582489"),
}
THRESHOLDS = [round(t, 2) for t in np.arange(0.05, 0.96, 0.05)]
BOOTSTRAP = 500


def counts(scored, n_gt, t):
    tp = sum(1 for s, h in scored if s >= t and h)
    fp = sum(1 for s, h in scored if s >= t and not h)
    return tp, fp, n_gt - tp


def prf(tp, fp, fn):
    p = tp / (tp + fp) if tp + fp else None
    r = tp / (tp + fn) if tp + fn else None
    f = 2 * p * r / (p + r) if p and r else 0.0 if p is not None and r is not None else None
    return p, r, f


def mean_ap(per_image, idx, n):
    aps = [vision.average_precision([s for i in idx for s in per_image[i][c][0]], sum(per_image[i][c][1] for i in idx))
           for c in range(n)]
    seen = [a for a in aps if a is not None]
    return (sum(seen) / len(seen) if seen else 0.0), aps


def confusion(preds, gts, n, conf):
    """Rows: what is really there (last row: nothing). Columns: what the model said (last column: nothing).
    Boxes pair up by IoU >= 0.5 whatever their class, so a wrong label shows up off the diagonal."""
    m = np.zeros((n + 1, n + 1), dtype=int)
    for p, g in zip(preds, gts):
        keep = p["scores"] >= conf
        if "known" in g:  # a class this image's dataset never labels is neither a hit nor a false alarm
            keep &= g["known"][p["labels"]]
        pb, pl, gb, gl = p["boxes"][keep], p["labels"][keep] - 1, g["boxes"], g["labels"] - 1
        pairs = []
        if len(pb) and len(gb):
            iou = torchvision.ops.box_iou(gb, pb)
            pairs = sorted(((float(iou[i, j]), i, j) for i, j in (iou >= 0.5).nonzero().tolist()), reverse=True)
        used_g, used_p = set(), set()
        for _, i, j in pairs:
            if i not in used_g and j not in used_p:
                used_g.add(i), used_p.add(j)
                m[gl[i], pl[j]] += 1
        for i in set(range(len(gb))) - used_g:
            m[gl[i], n] += 1  # missed
        for j in set(range(len(pb))) - used_p:
            m[n, pl[j]] += 1  # false alarm
    return m.tolist()


@torch.inference_mode()
def score(kind, device):
    data = ROOT / "datasets" / kind
    classes = (data / "classes.txt").read_text().split("\n")[:-1]
    split = "test" if any((data / "images" / "test").glob("*.jpg")) else "val"
    ds = YoloDataset(data, split, masks=False, flip=0, train=False)
    model, _ = vision.load(ml.MODELS[kind], device)
    n, conf = len(classes), ml.CONF[kind]

    preds, gts, times = [], [], []
    for k in range(len(ds)):
        image, target = ds[k]
        if device == "cuda":
            torch.cuda.synchronize()
        t0 = time.perf_counter()
        out = model([image.to(device)])[0]
        if device == "cuda":
            torch.cuda.synchronize()
        if k:  # the first image includes warm-up
            times.append(time.perf_counter() - t0)
        preds.append({key: out[key].cpu() for key in ("boxes", "scores", "labels")})
        gts.append({"boxes": target["boxes"].as_subclass(torch.Tensor), **{k: target[k] for k in ("labels", "known") if k in target}})
        print(f"\r{kind}: {k + 1}/{len(ds)} {split} images", end="", flush=True)
    print()

    per_image = [vision.match(p, g, n) for p, g in zip(preds, gts)]
    everything = range(len(per_image))
    map50, aps = mean_ap(per_image, everything, n)

    # 95% range: re-score on BOOTSTRAP resamples of the test images (with replacement)
    rng = random.Random(0)
    boots = [mean_ap(per_image, [rng.randrange(len(per_image)) for _ in everything], n) for _ in range(BOOTSTRAP)]
    ci = lambda xs: [round(float(np.percentile(xs, 2.5)), 3), round(float(np.percentile(xs, 97.5)), 3)] if xs else None

    pooled = [([s for m in per_image for s in m[c][0]], sum(m[c][1] for m in per_image)) for c in range(n)]
    rows = []
    for c, name in enumerate(classes):
        scored, n_gt = pooled[c]
        tp, fp, fn = counts(scored, n_gt, conf)
        p, r, f = prf(tp, fp, fn)
        rows.append({"name": name, "support": n_gt, "ap50": aps[c], "ap50_ci": ci([b[1][c] for b in boots if b[1][c] is not None]),
                     "precision": p, "recall": r, "f1": f, "tp": tp, "fp": fp, "fn": fn})

    sweep = []
    for t in THRESHOLDS + ([conf] if conf not in THRESHOLDS else []):
        tp, fp, fn = map(sum, zip(*(counts(s, g, t) for s, g in pooled)))
        p, r, f = prf(tp, fp, fn)
        sweep.append({"t": t, "precision": p, "recall": r, "f1": f})
    sweep.sort(key=lambda x: x["t"])
    tp, fp, fn = map(sum, zip(*(counts(s, g, conf) for s, g in pooled)))
    p, r, f = prf(tp, fp, fn)

    splits = {s: len(list((data / "images" / s).glob("*.jpg"))) for s in ("train", "val", "test")}
    return {**DATASETS[kind], "split": split, "held_out": split == "test", "images": len(ds), "splits": splits,
            "conf": conf, "map50": map50, "map50_ci": ci([b[0] for b in boots]),
            "ms_per_image": round(1000 * float(np.median(times)), 1) if times else None,
            "overall": {"precision": p, "recall": r, "f1": f, "tp": tp, "fp": fp, "fn": fn},
            "classes": rows, "sweep": sweep, "confusion": {"labels": classes, "matrix": confusion(preds, gts, n, conf)}}


def main():
    kinds = sys.argv[1:] or list(ml.MODELS)
    device = "cuda" if torch.cuda.is_available() else "cpu"
    report = json.loads(OUT.read_text()) if OUT.exists() else {"models": {}}
    for kind in kinds:
        report["models"][kind] = score(kind, device)
        m = report["models"][kind]
        print(f"  mAP50 {m['map50']:.3f} (95% range {m['map50_ci']}), precision {m['overall']['precision']:.2f}, "
              f"recall {m['overall']['recall']:.2f} at confidence {m['conf']}, {m['ms_per_image']} ms/image")
    report.update(generated_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
                  device=torch.cuda.get_device_name(0) if device == "cuda" else "CPU", iou=0.5)
    tmp = OUT.with_suffix(".part")
    tmp.write_text(json.dumps(report, indent=1))
    tmp.replace(OUT)
    print(f"Saved {OUT}")


if __name__ == "__main__":
    main()
