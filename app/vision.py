"""Detection models on torchvision (BSD-3): building, saving, loading, predicting and scoring.
Shared by the web app and tools/train.py."""
import os

import numpy as np
import torch
import torchvision
from torchvision.models.detection import (fasterrcnn_mobilenet_v3_large_fpn, fasterrcnn_resnet50_fpn_v2,
                                          maskrcnn_resnet50_fpn_v2)
from torchvision.models.detection.faster_rcnn import FastRCNNPredictor
from torchvision.models.detection.mask_rcnn import MaskRCNNPredictor
from torchvision.transforms.v2 import functional as F

ARCHS = {
    "fasterrcnn_resnet50_fpn_v2": fasterrcnn_resnet50_fpn_v2,
    "fasterrcnn_mobilenet_v3_large_fpn": fasterrcnn_mobilenet_v3_large_fpn,  # small, used by the tests
    "maskrcnn_resnet50_fpn_v2": maskrcnn_resnet50_fpn_v2,
}


def build(meta, pretrained=False):
    """meta: {"arch", "classes", "min_size", "max_size"}. pretrained=True starts from torchvision's COCO weights."""
    model = ARCHS[meta["arch"]](weights="DEFAULT" if pretrained else None, weights_backbone=None,
                                min_size=meta["min_size"], max_size=meta["max_size"])
    n = len(meta["classes"]) + 1  # +1: torchvision reserves class 0 for background
    box_in = model.roi_heads.box_predictor.cls_score.in_features
    model.roi_heads.box_predictor = FastRCNNPredictor(box_in, n)
    if model.roi_heads.has_mask():
        mask_in = model.roi_heads.mask_predictor.conv5_mask.in_channels
        model.roi_heads.mask_predictor = MaskRCNNPredictor(mask_in, 256, n)
    return model


def save(model, meta, path):
    tmp = str(path) + ".part"
    torch.save({"meta": meta, "state_dict": model.state_dict()}, tmp)
    os.replace(tmp, path)  # the running app never sees a half-written model


def load(path, device="cpu"):
    # weights_only=True: tensors and plain data only, so a model file cannot run code when loaded
    ckpt = torch.load(path, map_location=device, weights_only=True)
    model = build(ckpt["meta"])
    model.load_state_dict(ckpt["state_dict"])
    return model.to(device).eval(), ckpt["meta"]


def mask_to_polygon(mask: np.ndarray, max_points=48):
    """Outline of the largest blob in a boolean mask, as normalized [x, y] points."""
    import cv2
    contours, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None
    c = max(contours, key=cv2.contourArea)[:, 0, :]
    c = c[:: max(1, len(c) // max_points)]
    h, w = mask.shape
    return [[round(float(x) / w, 4), round(float(y) / h, 4)] for x, y in c]


@torch.inference_mode()
def predict(model, meta, img, conf=0.4):
    """img: PIL RGB. Returns [{"cls", "label", "conf", "box": [x1, y1, x2, y2] as fractions, "polygon"?}]."""
    device = next(model.parameters()).device
    w, h = img.size
    out = model([F.to_dtype(F.to_image(img), torch.float32, scale=True).to(device)])[0]
    keep = out["scores"] >= conf
    results = []
    for i in keep.nonzero().flatten().tolist():
        x1, y1, x2, y2 = out["boxes"][i].tolist()
        cls = int(out["labels"][i]) - 1
        r = {"cls": cls, "label": meta["classes"][cls], "conf": round(float(out["scores"][i]), 3),
             "box": [round(x1 / w, 5), round(y1 / h, 5), round(x2 / w, 5), round(y2 / h, 5)]}
        if "masks" in out:
            r["polygon"] = mask_to_polygon((out["masks"][i, 0] > 0.5).cpu().numpy())
        results.append(r)
    return results


def ap50(preds, gts, num_classes):
    """Average precision at IoU 0.5, per class (all-point interpolation, as in Pascal VOC / COCO AP50).
    preds: per image {"boxes": Tensor[N,4], "scores": Tensor[N], "labels": Tensor[N]} (labels 1..num_classes)
    gts:   per image {"boxes": Tensor[M,4], "labels": Tensor[M]}
    Returns {class_index: AP or None when the class never appears in gts}."""
    result = {}
    for c in range(1, num_classes + 1):
        scored, n_gt = [], 0
        for p, g in zip(preds, gts):
            gb = g["boxes"][g["labels"] == c]
            n_gt += len(gb)
            pm = p["labels"] == c
            pb, ps = p["boxes"][pm], p["scores"][pm]
            used = torch.zeros(len(gb), dtype=torch.bool)
            iou = torchvision.ops.box_iou(pb, gb) if len(pb) and len(gb) else None
            for j in ps.argsort(descending=True).tolist():
                hit = False
                if iou is not None:
                    cand = iou[j].clone()
                    cand[used] = -1
                    k = int(cand.argmax())
                    if cand[k] >= 0.5:
                        used[k], hit = True, True
                scored.append((float(ps[j]), hit))
        if n_gt == 0:
            result[c - 1] = None
            continue
        scored.sort(key=lambda t: -t[0])
        tp = np.cumsum([s[1] for s in scored]) if scored else np.array([])
        fp = np.cumsum([not s[1] for s in scored]) if scored else np.array([])
        recall = np.concatenate([[0], tp / n_gt, [1]]) if scored else np.array([0, 1])
        precision = np.concatenate([[1], tp / np.maximum(tp + fp, 1), [0]]) if scored else np.array([1, 0])
        precision = np.maximum.accumulate(precision[::-1])[::-1]
        result[c - 1] = float(np.sum((recall[1:] - recall[:-1]) * precision[1:]))
    return result
