import numpy as np
import torch
from PIL import Image

from app import ml, vision
from tools.prepare_data import FINDINGS_FROM, remap
from tools.train import YoloDataset, parse_label


def test_checkpoint_roundtrip_is_code_free(tmp_path):
    meta = {"arch": "fasterrcnn_mobilenet_v3_large_fpn", "classes": ["a", "b"], "min_size": 320, "max_size": 320}
    model = vision.build(meta)
    path = tmp_path / "m.pt"
    vision.save(model, meta, path)
    loaded, meta2 = vision.load(path)  # weights_only=True inside: would raise on pickled objects
    assert meta2 == meta
    out = vision.predict(loaded, meta2, Image.new("RGB", (300, 200)), conf=0.0)
    for r in out:
        assert r["label"] in meta["classes"] and all(0 <= v <= 1.0001 for v in r["box"])


def test_ap50():
    gt = [{"boxes": torch.tensor([[0., 0, 10, 10], [20, 20, 30, 30]]), "labels": torch.tensor([1, 1])}]
    perfect = [{"boxes": gt[0]["boxes"], "scores": torch.tensor([0.9, 0.8]), "labels": torch.tensor([1, 1])}]
    half = [{"boxes": torch.tensor([[0., 0, 10, 10], [50, 50, 60, 60]]), "scores": torch.tensor([0.9, 0.8]),
             "labels": torch.tensor([1, 1])}]
    none = [{"boxes": torch.zeros((0, 4)), "scores": torch.zeros(0), "labels": torch.zeros(0, dtype=torch.long)}]
    assert vision.ap50(perfect, gt, 2) == {0: 1.0, 1: None}
    assert abs(vision.ap50(half, gt, 1)[0] - 0.5) < 1e-6
    assert vision.ap50(none, gt, 1)[0] == 0.0


def test_mask_outline():
    m = np.zeros((100, 200), dtype=bool)
    m[20:60, 50:150] = True
    poly = np.array(vision.mask_to_polygon(m))
    assert abs(poly[:, 0].min() - 0.25) < 0.01 and abs(poly[:, 1].max() - 0.59) < 0.02
    assert vision.mask_to_polygon(np.zeros((10, 10), dtype=bool)) is None


def test_label_parsing_and_class_mapping():
    classes, boxes, polys = parse_label("3 0.5 0.5 0.2 0.4\n1 0.1 0.1 0.3 0.1 0.3 0.3", 100, 50)
    assert classes == [3, 1] and polys[0] is None
    assert np.allclose(boxes[0], [40, 15, 60, 35]) and np.allclose(boxes[1], [10, 5, 30, 15])
    assert remap("5 0.1 0.1 0.1 0.1\n8 0.1 0.1 0.1 0.1", {o: n for n, o in enumerate(FINDINGS_FROM)}) == "3 0.1 0.1 0.1 0.1"
    assert ml.FDI[0] == 11 and ml.FDI[31] == 48


def test_dataset_builds_masks(tmp_path):
    (tmp_path / "images" / "train").mkdir(parents=True)
    (tmp_path / "labels" / "train").mkdir(parents=True)
    Image.new("RGB", (80, 40)).save(tmp_path / "images" / "train" / "a.jpg")
    (tmp_path / "labels" / "train" / "a.txt").write_text("2 0.1 0.1 0.5 0.1 0.5 0.9 0.1 0.9\n")
    img, t = YoloDataset(tmp_path, "train", masks=True, flip=0, train=False)[0]
    assert img.shape == (3, 40, 80) and img.max() <= 1
    assert t["labels"].tolist() == [3] and t["masks"].shape == (1, 40, 80) and t["masks"].sum() > 0


def test_unlabelled_classes_are_skipped():
    gt = {"boxes": torch.tensor([[0., 0, 10, 10]]), "labels": torch.tensor([1]), "known": torch.tensor([True, True, False])}
    pred = {"boxes": torch.tensor([[0., 0, 10, 10], [50, 50, 60, 60]]), "scores": torch.tensor([0.9, 0.8]), "labels": torch.tensor([1, 2])}
    assert vision.ap50([pred], [gt], 2) == {0: 1.0, 1: None}  # the class-2 box is neither a hit nor a false alarm


def test_partial_label_loss_matches_cross_entropy_when_everything_is_known():
    from tools.train import partial_ce
    logits, labels = torch.randn(6, 4), torch.tensor([0, 1, 0, 3, 0, 2])
    every = torch.ones(6, 4, dtype=torch.bool)
    assert torch.allclose(partial_ce(logits, labels, every), torch.nn.functional.cross_entropy(logits, labels))
    # class 3 unknown: a background proposal that looks like class 3 costs nothing extra
    logits = torch.tensor([[0.0, 0, 0, 10]]); known = torch.tensor([[True, True, True, False]])
    assert partial_ce(logits, torch.tensor([0]), known) < 0.01 < partial_ce(logits, torch.tensor([0]), torch.ones(1, 4, dtype=torch.bool))
