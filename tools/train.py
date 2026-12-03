"""Train one of the three models and save the best one (by validation AP50) to models/<kind>.pt.

    .venv\\Scripts\\python tools\\train.py teeth
    .venv\\Scripts\\python tools\\train.py findings
    .venv\\Scripts\\python tools\\train.py photo

Defaults fit a 6 GB laptop GPU (RTX 4050). Lower --batch if you run out of GPU memory.
--scratch skips torchvision's COCO starting weights (much lower accuracy, see README "Licenses").
"""
import argparse
import json
import math
import sys
import time
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageDraw
from torch.utils.data import DataLoader, Dataset
from torch.nn import functional as nnF
from torchvision import tv_tensors
from torchvision.models.detection import roi_heads
from torchvision.transforms import v2
from torchvision.transforms.v2 import functional as F

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from app import vision  # noqa: E402

CONFIG = {
    # Mirroring a panoramic X-ray swaps the patient's left and right, which would teach wrong tooth numbers.
    "teeth": dict(arch="fasterrcnn_resnet50_fpn_v2", min_size=640, max_size=640, flip=0.0, masks=False, epochs=40, batch=4),
    "findings": dict(arch="fasterrcnn_resnet50_fpn_v2", min_size=800, max_size=1600, flip=0.5, masks=False, epochs=30, batch=2),
    "photo": dict(arch="maskrcnn_resnet50_fpn_v2", min_size=800, max_size=1333, flip=0.5, masks=True, epochs=30, batch=2),
}


def parse_label(text, w, h):
    """YOLO lines -> (class ids, xyxy pixel boxes, polygons in pixels or None)."""
    classes, boxes, polys = [], [], []
    for line in text.splitlines():
        p = line.split()
        if len(p) < 5:
            continue
        v = np.array(p[1:], dtype=np.float64)
        if len(v) == 4:  # box: cx cy w h
            cx, cy, bw, bh = v * [w, h, w, h]
            boxes.append([cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2])
            polys.append(None)
        else:  # polygon: x1 y1 x2 y2 ...
            pts = v.reshape(-1, 2) * [w, h]
            boxes.append([*pts.min(0), *pts.max(0)])
            polys.append(pts)
        classes.append(int(p[0]))
    return classes, boxes, polys


class YoloDataset(Dataset):
    def __init__(self, root: Path, split: str, masks: bool, flip: float, train: bool):
        self.images = sorted((root / "images" / split).glob("*.jpg"))
        self.labels = root / "labels" / split
        self.masks = masks
        self.tf = v2.Compose([v2.RandomHorizontalFlip(flip), v2.ColorJitter(0.25, 0.25)]) if train else None
        # partial.json: {"file name prefix": [classes those images label]}; other classes are unknown there, not absent
        self.known = {}
        if (root / "partial.json").exists():
            classes = (root / "classes.txt").read_text().splitlines()
            partial = json.loads((root / "partial.json").read_text())
            self.known = {pre: torch.tensor([True] + [c in names for c in classes]) for pre, names in partial.items()}
            self.all_known = torch.ones(len(classes) + 1, dtype=torch.bool)

    def known_for(self, stem):
        return next((k for pre, k in self.known.items() if stem.startswith(pre)), self.all_known)

    def __len__(self):
        return len(self.images)

    def __getitem__(self, i):
        img = Image.open(self.images[i]).convert("RGB")
        w, h = img.size
        lbl = self.labels / f"{self.images[i].stem}.txt"
        classes, boxes, polys = parse_label(lbl.read_text() if lbl.exists() else "", w, h)
        target = {
            "boxes": tv_tensors.BoundingBoxes(torch.tensor(boxes, dtype=torch.float32).reshape(-1, 4),
                                              format="XYXY", canvas_size=(h, w)),
            "labels": torch.tensor(classes, dtype=torch.int64) + 1,  # 0 is background in torchvision
        }
        if self.masks:
            stack = np.zeros((len(polys), h, w), dtype=np.uint8)
            for k, pts in enumerate(polys):
                m = Image.new("L", (w, h))
                if pts is not None:
                    ImageDraw.Draw(m).polygon([tuple(p) for p in pts], fill=1)
                stack[k] = np.asarray(m)
            target["masks"] = tv_tensors.Mask(torch.from_numpy(stack))
        image = tv_tensors.Image(F.pil_to_tensor(img))
        if self.tf:
            image, target = self.tf(image, target)
        b = target["boxes"]
        ok = ((b[:, 2] - b[:, 0]) > 1) & ((b[:, 3] - b[:, 1]) > 1)  # torchvision rejects zero-size boxes
        target = {k: v[ok] for k, v in target.items()}
        if self.known:
            target["known"] = self.known_for(self.images[i].stem)
        return F.to_dtype(image, torch.float32, scale=True), target


def use_partial_label_loss(model):
    """For images whose dataset labels only some classes (DENTEX), a proposal on no labelled box is scored as
    "background OR any class this image does not label", so an unlabelled root canal there is never taught as nothing.
    With every class known this equals the usual cross-entropy."""
    heads, sample, plain = model.roi_heads, model.roi_heads.select_training_samples, roi_heads.fastrcnn_loss
    state = {}

    def select(proposals, targets):
        out = sample(proposals, targets)
        state["known"] = torch.cat([t["known"].expand(len(lab), -1) for t, lab in zip(targets, out[2])])
        return out

    def loss(class_logits, box_regression, labels, regression_targets):
        _, box_loss = plain(class_logits, box_regression, labels, regression_targets)
        return partial_ce(class_logits, torch.cat(labels), state["known"]), box_loss

    heads.select_training_samples = select
    roi_heads.fastrcnn_loss = loss  # RoIHeads.forward looks this name up in its module on every call


def partial_ce(logits, labels, known):
    logp = nnF.log_softmax(logits, -1)
    allowed = ~known
    allowed[:, 0] = True  # background, plus every class this image does not label
    bg = -torch.logsumexp(logp.masked_fill(~allowed, float("-inf")), -1)
    pos = -logp.gather(1, labels[:, None]).squeeze(1)
    return torch.where(labels > 0, pos, bg).mean()


def collate(batch):
    return tuple(zip(*batch))


@torch.inference_mode()
def evaluate(model, loader, device, n_classes):
    model.eval()
    preds, gts = [], []
    for images, targets in loader:
        for out, t in zip(model([im.to(device) for im in images]), targets):
            preds.append({k: out[k].cpu() for k in ("boxes", "scores", "labels")})
            gts.append({"boxes": t["boxes"].as_subclass(torch.Tensor), **{k: t[k] for k in ("labels", "known") if k in t}})
    model.train()
    per_class = vision.ap50(preds, gts, n_classes)
    seen = [v for v in per_class.values() if v is not None]
    return (sum(seen) / len(seen) if seen else 0.0), per_class


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("kind", choices=list(CONFIG))
    ap.add_argument("--epochs", type=int)
    ap.add_argument("--batch", type=int)
    ap.add_argument("--lr", type=float, default=0.01)
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--scratch", action="store_true")
    ap.add_argument("--limit", type=int, default=0, help="use only N images per split (quick test run)")
    a = ap.parse_args()
    cfg = CONFIG[a.kind]
    sys.stdout.reconfigure(line_buffering=True)  # epoch lines show up at once even when output goes to a log file
    if sys.platform == "win32":  # idle sleep freezes a run for hours (closing the lid still sleeps the laptop)
        import ctypes
        ctypes.windll.kernel32.SetThreadExecutionState(0x80000001)  # ES_CONTINUOUS | ES_SYSTEM_REQUIRED, ends with the process
    epochs, batch = a.epochs or cfg["epochs"], a.batch or cfg["batch"]

    data = ROOT / "datasets" / a.kind
    if not (data / "classes.txt").exists():
        raise SystemExit(f"Run: python tools/prepare_data.py {a.kind}")
    classes = (data / "classes.txt").read_text().split("\n")[:-1]
    meta = {k: cfg[k] for k in ("arch", "min_size", "max_size")} | {"classes": classes}

    device = "cuda" if torch.cuda.is_available() else "cpu"
    train_ds = YoloDataset(data, "train", cfg["masks"], cfg["flip"], train=True)
    val_ds = YoloDataset(data, "val", cfg["masks"], 0, train=False)
    if a.limit:
        train_ds.images, val_ds.images = train_ds.images[: a.limit], val_ds.images[: a.limit]
    kw = dict(collate_fn=collate, num_workers=a.workers, persistent_workers=a.workers > 0)
    train_dl = DataLoader(train_ds, batch_size=batch, shuffle=True, drop_last=True, **kw)
    val_dl = DataLoader(val_ds, batch_size=batch, **kw)
    print(f"{a.kind}: {len(train_ds)} train / {len(val_ds)} val images, {len(classes)} classes, {device}")

    model = vision.build(meta, pretrained=not a.scratch).to(device)
    if train_ds.known:
        use_partial_label_loss(model)
        print("partial labels: " + ", ".join(f"{p}* images label {int(k.sum()) - 1} classes" for p, k in train_ds.known.items()))
    params = [p for p in model.parameters() if p.requires_grad]
    lr = a.lr * batch / 16  # linear scaling from the usual batch-16 recipe
    opt = torch.optim.SGD(params, lr=lr, momentum=0.9, weight_decay=1e-4)
    total, warm = epochs * len(train_dl), min(300, epochs * len(train_dl) // 10)
    sched = torch.optim.lr_scheduler.LambdaLR(opt, lambda s: (s + 1) / warm if s < warm
                                              else 0.5 * (1 + math.cos(math.pi * (s - warm) / max(1, total - warm))))
    scaler = torch.amp.GradScaler(device, enabled=device == "cuda")

    out = ROOT / "models" / f"{a.kind}.pt"
    out.parent.mkdir(exist_ok=True)
    best = -1.0
    model.train()
    for epoch in range(1, epochs + 1):
        t0, running = time.time(), 0.0
        for images, targets in train_dl:
            images = [im.to(device) for im in images]
            targets = [{k: v.to(device) for k, v in t.items()} for t in targets]
            with torch.autocast(device, enabled=device == "cuda"):
                loss = sum(model(images, targets).values())
            if not torch.isfinite(loss):
                raise SystemExit("Training diverged (loss is not a number). Try a lower --lr.")
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.step(opt)
            scaler.update()
            sched.step()
            running += loss.item()
        score, per_class = evaluate(model, val_dl, device, len(classes))
        print(f"epoch {epoch}/{epochs}  loss {running / max(1, len(train_dl)):.3f}  val mAP50 {score:.3f}  ({time.time() - t0:.0f}s)")
        if score > best:
            best = score
            vision.save(model, meta, out)
            print("  " + ", ".join(f"{classes[c]} {v:.2f}" for c, v in per_class.items() if v is not None))
    print(f"Best val mAP50 {best:.3f}, saved {out}")

    test = data / "images" / "test"
    if test.exists() and not a.limit:
        model, _ = vision.load(out, device)
        test_dl = DataLoader(YoloDataset(data, "test", cfg["masks"], 0, train=False), batch_size=batch, **kw)
        score, per_class = evaluate(model, test_dl, device, len(classes))
        print(f"Test mAP50 {score:.3f}: " + ", ".join(f"{classes[c]} {v:.2f}" for c, v in per_class.items() if v is not None))


if __name__ == "__main__":
    main()
