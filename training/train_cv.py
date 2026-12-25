"""Train the eye-finding model (U-Net + MobileNetV2) on the cleaned SLID cache.

The model draws three masks for each photo: conjunctiva, cornea and pupil.
Everything else in the photo check (distance, position, light, glare, blur,
"looking straight") is done by rules on top of the cornea mask, so this
script also scores what those rules need: where the cornea centre is and how
wide the cornea is.

Two modes:
  --mode cv     5-fold cross-validation (train on 4/5, score on the other 1/5)
  --mode final  train on all photos once, for export to the phone

Input is the folder written by slid_prep.py (images/, masks/, index.csv).
Mask bits: 1 conjunctiva, 2 cornea, 4 pupil.
"""
import argparse, csv, json, math, os, random, time

import cv2
import numpy as np
import torch
import torch.nn as nn
import segmentation_models_pytorch as smp
from sklearn.model_selection import KFold

CLASSES = ("conjunctiva", "cornea", "pupil")
BITS = (1, 2, 4)
MEAN = np.array([0.485, 0.456, 0.406], np.float32)
STD = np.array([0.229, 0.224, 0.225], np.float32)


# ---------------------------------------------------------------- data

def read_index(cache):
    with open(os.path.join(cache, "index.csv")) as f:
        return list(csv.DictReader(f))


def load_pair(cache, name):
    img = cv2.imread(os.path.join(cache, "images", name + ".png"), cv2.IMREAD_COLOR)
    img = cv2.cvtColor(img, cv2.COLOR_BGR2RGB)
    mask = cv2.imread(os.path.join(cache, "masks", name + ".png"), cv2.IMREAD_GRAYSCALE)
    return img, mask


def augment(img, mask, rng):
    """Phone-like changes. Masks follow every geometric change."""
    H, W = mask.shape
    if rng.random() < 0.5:
        img, mask = img[:, ::-1].copy(), mask[:, ::-1].copy()

    # Zoom out (eye small in frame, as when the phone is held too far),
    # slight zoom in, tilt and shift, all in one warp.
    r = rng.random()
    if r < 0.45:
        s = rng.uniform(0.35, 1.0)
    elif r < 0.75:
        s = rng.uniform(1.0, 1.25)
    else:
        s = 1.0
    angle = rng.uniform(-15, 15)
    cx = W / 2 + rng.uniform(-0.25, 0.25) * W * max(0.0, 1 - s)
    cy = H / 2 + rng.uniform(-0.25, 0.25) * H * max(0.0, 1 - s)
    M = cv2.getRotationMatrix2D((W / 2, H / 2), angle, s)
    M[0, 2] += cx - W / 2
    M[1, 2] += cy - H / 2
    warped = cv2.warpAffine(img, M, (W, H), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
    valid = cv2.warpAffine(np.full((H, W), 255, np.uint8), M, (W, H), flags=cv2.INTER_NEAREST, borderValue=0)
    mask = cv2.warpAffine(mask, M, (W, H), flags=cv2.INTER_NEAREST, borderValue=0)
    if (valid == 0).any():
        # Fill the empty edge with a heavy blur of the photo, so the model
        # does not learn "eye = the part surrounded by black".
        small = cv2.resize(img, (W // 8, H // 8), interpolation=cv2.INTER_AREA)
        bg = cv2.resize(cv2.GaussianBlur(small, (0, 0), 3), (W, H), interpolation=cv2.INTER_LINEAR)
        warped = np.where(valid[..., None] > 0, warped, bg)
    img = warped

    # Light and colour: exposure, contrast, white balance, saturation.
    x = img.astype(np.float32)
    x = x * rng.uniform(0.6, 1.4) + rng.uniform(-25, 25)
    x = (x - x.mean()) * rng.uniform(0.75, 1.25) + x.mean()
    x = x * np.array([rng.uniform(0.9, 1.1) for _ in range(3)], np.float32)
    gray = x.mean(axis=2, keepdims=True)
    x = gray + (x - gray) * rng.uniform(0.7, 1.3)
    img = np.clip(x, 0, 255).astype(np.uint8)

    # Out of focus or hand shake.
    r = rng.random()
    if r < 0.2:
        img = cv2.GaussianBlur(img, (0, 0), rng.uniform(0.5, 2.0))
    elif r < 0.3:
        k = rng.choice([5, 7, 9])
        kern = np.zeros((k, k), np.float32)
        kern[k // 2, :] = 1.0 / k
        kern = cv2.warpAffine(kern, cv2.getRotationMatrix2D((k / 2 - 0.5, k / 2 - 0.5), rng.uniform(0, 180), 1.0), (k, k))
        kern /= max(kern.sum(), 1e-6)
        img = cv2.filter2D(img, -1, kern)
    if rng.random() < 0.3:
        noise = np.random.default_rng(rng.randrange(1 << 30)).normal(0, rng.uniform(2, 8), img.shape)
        img = np.clip(img.astype(np.float32) + noise, 0, 255).astype(np.uint8)
    return img, mask


def to_tensors(img, mask):
    x = (img.astype(np.float32) / 255.0 - MEAN) / STD
    x = torch.from_numpy(x.transpose(2, 0, 1).copy())
    y = np.stack([(mask & b) > 0 for b in BITS]).astype(np.float32)
    return x, torch.from_numpy(y)


class SlidSet(torch.utils.data.Dataset):
    def __init__(self, cache, names, train, seed=0):
        self.cache, self.names, self.train, self.seed = cache, list(names), train, seed
        self.epoch = 0

    def __len__(self):
        return len(self.names)

    def __getitem__(self, i):
        img, mask = load_pair(self.cache, self.names[i])
        if self.train:
            rng = random.Random(hash((self.seed, self.epoch, i)) & 0xFFFFFFFF)
            img, mask = augment(img, mask, rng)
        return to_tensors(img, mask)


# ---------------------------------------------------------------- scoring

def cornea_from_mask(m, pad_x, pad_y):
    """Centre and width of the cornea from a binary mask, as the phone rules will see it.

    Outline points on the photo edge (or on the black side bars) are dropped
    before fitting, because there the cornea is cut off, not ending.
    Returns (cx, cy, width) or None when no cornea is found.
    """
    H, W = m.shape
    cs, _ = cv2.findContours(m.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not cs:
        return None
    c = max(cs, key=cv2.contourArea)
    if cv2.contourArea(c) < 0.005 * H * W:
        return None
    p = c[:, 0, :]
    x0, x1 = pad_x + 2, W - 1 - pad_x - 2
    y0, y1 = pad_y + 2, H - 1 - pad_y - 2
    keep = (p[:, 0] > x0) & (p[:, 0] < x1) & (p[:, 1] > y0) & (p[:, 1] < y1)
    pts = p[keep] if keep.sum() >= 20 else p
    if len(pts) < 5:
        return None
    (cx, cy), (a, b), _ = cv2.fitEllipse(pts.reshape(-1, 1, 2).astype(np.float32))
    return float(cx), float(cy), float(max(a, b))


def dice(pred, gt):
    inter = (pred & gt).sum()
    s = pred.sum() + gt.sum()
    return 1.0 if s == 0 else 2.0 * inter / s


@torch.no_grad()
def predict(model, cache, names, device, batch=16):
    model.eval()
    for i in range(0, len(names), batch):
        chunk = names[i:i + batch]
        xs = []
        for n in chunk:
            img, _ = load_pair(cache, n)
            xs.append(to_tensors(img, np.zeros(img.shape[:2], np.uint8))[0])
        x = torch.stack(xs).to(device)
        with torch.autocast(device_type=device.type, enabled=device.type == "cuda"):
            p = torch.sigmoid(model(x)).float().cpu().numpy()
        for n, pi in zip(chunk, p):
            yield n, pi > 0.5


def score(model, cache, rows, device):
    """Dice per class, cornea centre and width error, and how often the cornea is missed."""
    by = {r["name"]: r for r in rows}
    d = {c: [] for c in CLASSES}
    cen, wid, missed, per_photo = [], [], 0, []
    for n, pm in predict(model, cache, list(by), device):
        r = by[n]
        _, gm = load_pair(cache, n)
        for k, (c, b) in enumerate(zip(CLASSES, BITS)):
            gt = (gm & b) > 0
            if c == "cornea" or gt.any():
                d[c].append(dice(pm[k], gt))
        f = cornea_from_mask(pm[1], int(r["pad_x"]), int(r["pad_y"]))
        gx, gy, gw = float(r["cornea_cx"]), float(r["cornea_cy"]), float(r["cornea_w"])
        if f is None:
            missed += 1
            per_photo.append({"name": n, "found": False})
            continue
        e_c = math.hypot(f[0] - gx, f[1] - gy) / gw  # as a share of the cornea width
        e_w = abs(f[2] - gw) / gw
        cen.append(e_c)
        wid.append(e_w)
        per_photo.append({"name": n, "found": True, "centre_err": round(e_c, 4), "width_err": round(e_w, 4),
                          "dice_cornea": round(d["cornea"][-1], 4)})
    q = lambda v, p: float(np.percentile(v, p)) if v else None
    return {
        "photos": len(rows),
        "dice": {c: float(np.mean(v)) if v else None for c, v in d.items()},
        "cornea_missed": missed,
        "centre_err_median": q(cen, 50), "centre_err_p90": q(cen, 90),
        "width_err_median": q(wid, 50), "width_err_p90": q(wid, 90),
        "centre_err_over_10pct": int(sum(e > 0.10 for e in cen)),
        "width_err_over_10pct": int(sum(e > 0.10 for e in wid)),
    }, per_photo


def reject_check(model, cache, rows, device):
    """The 44 photos with no cornea outline: how many does the model still call 'cornea found'?

    Many of them do show an eye (the outline was simply not drawn), so this is
    a look, not a pass mark.
    """
    found = []
    for n, pm in predict(model, cache, [r["name"] for r in rows], device):
        r = next(x for x in rows if x["name"] == n)
        if cornea_from_mask(pm[1], int(r["pad_x"]), int(r["pad_y"])) is not None:
            found.append(n)
    return {"photos": len(rows), "cornea_found_in": len(found), "names": found}


# ---------------------------------------------------------------- training

def build_model(pretrained):
    return smp.Unet("mobilenet_v2", encoder_weights="imagenet" if pretrained else None,
                    in_channels=3, classes=len(CLASSES))


def train_one(cache, train_names, args, device, log_prefix=""):
    torch.manual_seed(args.seed)
    model = build_model(not args.no_pretrained).to(device)
    ds = SlidSet(cache, train_names, train=True, seed=args.seed)
    dl = torch.utils.data.DataLoader(ds, batch_size=args.batch, shuffle=True, num_workers=args.workers,
                                     drop_last=len(ds) > args.batch, pin_memory=device.type == "cuda",
                                     persistent_workers=False)
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=1e-4)
    steps = max(1, args.epochs * len(dl))
    warm = min(len(dl), steps // 10 + 1)
    sched = torch.optim.lr_scheduler.LambdaLR(
        opt, lambda s: (s + 1) / warm if s < warm else 0.5 * (1 + math.cos(math.pi * (s - warm) / max(1, steps - warm))))
    bce = nn.BCEWithLogitsLoss()
    dloss = smp.losses.DiceLoss(mode="multilabel", from_logits=True)
    scaler = torch.amp.GradScaler(enabled=device.type == "cuda")
    for ep in range(args.epochs):
        ds.epoch = ep
        model.train()
        t0, tot, nb = time.time(), 0.0, 0
        for x, y in dl:
            x, y = x.to(device, non_blocking=True), y.to(device, non_blocking=True)
            opt.zero_grad(set_to_none=True)
            with torch.autocast(device_type=device.type, enabled=device.type == "cuda"):
                out = model(x)
                loss = bce(out, y) + dloss(out, y)
            scaler.scale(loss).backward()
            scaler.step(opt)
            scaler.update()
            sched.step()
            tot += loss.item()
            nb += 1
        print(f"{log_prefix}epoch {ep + 1}/{args.epochs} loss {tot / max(nb, 1):.4f} ({time.time() - t0:.0f}s)", flush=True)
    return model


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", required=True, help="folder written by slid_prep.py")
    ap.add_argument("--out", required=True, help="where results and model files go")
    ap.add_argument("--mode", choices=["cv", "final"], default="cv")
    ap.add_argument("--folds", type=int, default=5)
    ap.add_argument("--only-folds", default="", help="e.g. 0,1 to run some folds only")
    ap.add_argument("--epochs", type=int, default=40)
    ap.add_argument("--batch", type=int, default=16)
    ap.add_argument("--lr", type=float, default=1e-3)
    ap.add_argument("--workers", type=int, default=2)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--limit", type=int, default=0, help="use only N photos (quick test)")
    ap.add_argument("--no-pretrained", action="store_true", help="skip ImageNet weights (quick offline test)")
    args = ap.parse_args()

    os.makedirs(args.out, exist_ok=True)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print("device:", device, torch.cuda.get_device_name(0) if device.type == "cuda" else "")
    rows = read_index(args.cache)
    train_rows = [r for r in rows if r["has_cornea"] == "1"]
    reject_rows = [r for r in rows if r["has_cornea"] != "1"]
    if args.limit:
        train_rows = train_rows[:args.limit]
    with open(os.path.join(args.out, "settings.json"), "w") as f:
        json.dump(vars(args), f, indent=1)

    if args.mode == "final":
        model = train_one(args.cache, [r["name"] for r in train_rows], args, device, "final ")
        torch.save(model.state_dict(), os.path.join(args.out, "eye_finder_final.pt"))
        rep = reject_check(model, args.cache, reject_rows, device)
        with open(os.path.join(args.out, "final_reject_check.json"), "w") as f:
            json.dump(rep, f, indent=1)
        print("saved", os.path.join(args.out, "eye_finder_final.pt"))
        return

    kf = KFold(n_splits=args.folds, shuffle=True, random_state=args.seed)
    only = {int(x) for x in args.only_folds.split(",") if x.strip()}
    summary = []
    for k, (tr, va) in enumerate(kf.split(train_rows)):
        if only and k not in only:
            continue
        tr_names = [train_rows[i]["name"] for i in tr]
        va_rows = [train_rows[i] for i in va]
        model = train_one(args.cache, tr_names, args, device, f"fold {k} ")
        res, per_photo = score(model, args.cache, va_rows, device)
        res["fold"] = k
        res["reject_check"] = reject_check(model, args.cache, reject_rows, device)
        summary.append(res)
        torch.save(model.state_dict(), os.path.join(args.out, f"fold{k}.pt"))
        with open(os.path.join(args.out, f"fold{k}_photos.csv"), "w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=["name", "found", "centre_err", "width_err", "dice_cornea"])
            w.writeheader()
            w.writerows(per_photo)
        print(f"fold {k}:", json.dumps({x: res[x] for x in res if x != "reject_check"}), flush=True)

    keys = ["centre_err_median", "centre_err_p90", "width_err_median", "width_err_p90"]
    overall = {
        "folds": len(summary),
        "dice": {c: float(np.mean([s["dice"][c] for s in summary if s["dice"][c] is not None])) for c in CLASSES},
        **{x: float(np.mean([s[x] for s in summary if s[x] is not None])) for x in keys},
        "cornea_missed": int(sum(s["cornea_missed"] for s in summary)),
        "photos": int(sum(s["photos"] for s in summary)),
    }
    with open(os.path.join(args.out, "cv_results.json"), "w") as f:
        json.dump({"overall": overall, "folds": summary}, f, indent=1)
    print("overall:", json.dumps(overall, indent=1))


if __name__ == "__main__":
    main()
