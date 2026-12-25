"""Clean SLID and cache it at training size.

Steps (agreed with the project owner, 25 Dec 2026):
  1. Mac junk files are ignored (only <number>.png files are read).
  2. The black anonymisation box in the top-left corner is filled by inpainting.
  3. Images with no cornea outline are set aside as a "should reject" test set.
  4. Outlines are clipped at the photo edge (happens when masks are drawn).
  5. Rotated ellipses are drawn with their rotation.
  6. Every image is letterboxed to one size (default 384 x 288, 4:3).
  (7. Zoom-out copies are made during training, in train_cv.py.)

Mask encoding: one uint8 PNG per image, bit 0 = conjunctiva, bit 1 = cornea,
bit 2 = pupil. The cornea is the full outline the annotators drew, even where
the lid hides it.

Usage: python slid_prep.py --slid datasets/SLID --out /content/cache
"""
import argparse, csv, json, math, os
from collections import defaultdict

import cv2
import numpy as np

CLASSES = ["conjunctiva", "cornea", "pupil"]
BIT = {"Conjunctiva": 1, "Cornea": 2, "Pupil": 4}


def read_annotations(csv_path):
    ann = defaultdict(list)
    with open(csv_path, encoding="utf-8-sig") as f:
        for r in csv.DictReader(f):
            a = json.loads(r["attributes"]) if r["attributes"] else {}
            s = json.loads(r["shape_coordinates"]) if r["shape_coordinates"] else {}
            ann[r["filename"]].append((a.get("region", ""), a.get("lesion", ""), s))
    return ann


def black_box(img):
    """Size (w, h) of the black anonymisation box at the top-left corner, or (0, 0).

    The box is near-pure black (0-3). A few images have a thin non-black first
    column, so the scan starts within the first 10 pixels. When a dark area
    touches the box from below, the column scan runs too far, so the height
    falls back to the usual box shape (height about 0.95 x width).
    """
    g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    H, W = g.shape
    dark = g <= 3
    y = min(5, H - 1)
    starts = np.flatnonzero(dark[y, :10])
    if len(starts) == 0:
        return 0, 0
    x0 = int(starts[0])
    run = dark[y, x0:]
    w = x0 + (int(np.argmin(run)) if not run.all() else len(run))
    xc = min(x0 + 5, W - 1)
    col = dark[:, xc]
    h = int(np.argmin(col)) if not col.all() else H
    if not 5 <= w <= int(W * 0.4):
        return 0, 0
    if not 5 <= h <= H // 3:
        h = int(round(w * 0.95))
    return w, h


def draw_shape(mask, s, scale, pad_x, pad_y, value):
    """Draw one VIA shape, scaled into the letterboxed frame, filled with value."""
    name = s.get("name")
    sh = 4  # sub-pixel bits for cv2 drawing
    f = float(1 << sh)
    tx = lambda x: int(round((x * scale + pad_x) * f))
    ty = lambda y: int(round((y * scale + pad_y) * f))
    if name == "circle":
        r = int(round(s["r"] * scale * f))
        cv2.circle(mask, (tx(s["cx"]), ty(s["cy"])), r, value, -1, cv2.LINE_8, sh)
    elif name == "ellipse":
        axes = (int(round(s["rx"] * scale * f)), int(round(s["ry"] * scale * f)))
        angle = math.degrees(s.get("theta", 0.0))
        cv2.ellipse(mask, (tx(s["cx"]), ty(s["cy"])), axes, angle, 0, 360, value, -1, cv2.LINE_8, sh)
    elif name == "polygon":
        pts = np.array([[tx(x), ty(y)] for x, y in zip(s["all_points_x"], s["all_points_y"])], np.int32)
        cv2.fillPoly(mask, [pts], value, cv2.LINE_8, sh)
    # rectangles are lesion boxes: not used for the eye-finding masks


def ellipse_params(s, scale, pad_x, pad_y):
    """Cornea centre and width in the letterboxed frame, from the drawn shape."""
    name = s.get("name")
    if name == "circle":
        return s["cx"] * scale + pad_x, s["cy"] * scale + pad_y, 2 * s["r"] * scale
    if name == "ellipse":
        return s["cx"] * scale + pad_x, s["cy"] * scale + pad_y, 2 * max(s["rx"], s["ry"]) * scale
    return None  # polygons: measured from the mask instead


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--slid", required=True, help="folder holding Annotations.csv and Original_Slit-lamp_Images/")
    ap.add_argument("--out", required=True)
    ap.add_argument("--width", type=int, default=384)
    ap.add_argument("--height", type=int, default=288)
    ap.add_argument("--limit", type=int, default=0, help="only the first N images (for a quick test)")
    args = ap.parse_args()

    img_dir = os.path.join(args.slid, "Original_Slit-lamp_Images")
    ann = read_annotations(os.path.join(args.slid, "Annotations.csv"))
    names = sorted((f for f in os.listdir(img_dir) if f.endswith(".png") and f.split(".")[0].isdigit()),
                   key=lambda f: int(f.split(".")[0]))
    if args.limit:
        names = names[: args.limit]
    os.makedirs(os.path.join(args.out, "images"), exist_ok=True)
    os.makedirs(os.path.join(args.out, "masks"), exist_ok=True)

    W, H = args.width, args.height
    rows = []
    for i, name in enumerate(names):
        img = cv2.imread(os.path.join(img_dir, name), cv2.IMREAD_COLOR)
        if img is None:
            print("unreadable, skipped:", name)
            continue
        oh, ow = img.shape[:2]
        bw, bh = black_box(img)
        scale = min(W / ow, H / oh)
        nw, nh = int(round(ow * scale)), int(round(oh * scale))
        pad_x, pad_y = (W - nw) // 2, (H - nh) // 2
        small = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_AREA)
        if bw:
            box = np.zeros((nh, nw), np.uint8)
            box[: int(math.ceil(bh * scale)) + 2, : int(math.ceil(bw * scale)) + 2] = 255
            small = cv2.inpaint(small, box, 7, cv2.INPAINT_TELEA)
        canvas = np.zeros((H, W, 3), np.uint8)
        canvas[pad_y:pad_y + nh, pad_x:pad_x + nw] = small

        mask = np.zeros((H, W), np.uint8)
        cornea = None
        for region, _, s in ann.get(name, []):
            if region in BIT:
                layer = np.zeros((H, W), np.uint8)
                draw_shape(layer, s, scale, pad_x, pad_y, 1)
                mask |= (layer * BIT[region]).astype(np.uint8)
                if region == "Cornea":
                    cornea = ellipse_params(s, scale, pad_x, pad_y)
        has_cornea = bool((mask & 2).any())
        if has_cornea and cornea is None:  # polygon cornea: fit to the drawn mask
            m = ((mask & 2) > 0).astype(np.uint8)
            cs, _ = cv2.findContours(m, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
            c = max(cs, key=cv2.contourArea)
            if len(c) >= 5:
                (cx, cy), (a, b), _ = cv2.fitEllipse(c)
                cornea = (cx, cy, max(a, b))
        stem = name[:-4]
        cv2.imwrite(os.path.join(args.out, "images", stem + ".png"), canvas)
        cv2.imwrite(os.path.join(args.out, "masks", stem + ".png"), mask)
        rows.append({
            "name": stem, "orig_w": ow, "orig_h": oh, "scale": round(scale, 6),
            "pad_x": pad_x, "pad_y": pad_y, "black_box": int(bw > 0),
            "has_cornea": int(has_cornea),
            "cornea_cx": round(cornea[0], 2) if cornea else "",
            "cornea_cy": round(cornea[1], 2) if cornea else "",
            "cornea_w": round(cornea[2], 2) if cornea else "",
            "has_pupil": int(bool((mask & 4).any())), "has_conjunctiva": int(bool((mask & 1).any())),
        })
        if (i + 1) % 250 == 0:
            print(f"{i + 1}/{len(names)} done")

    with open(os.path.join(args.out, "index.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)
    n_rej = sum(1 for r in rows if not r["has_cornea"])
    print(f"cached {len(rows)} images at {W}x{H}; {len(rows) - n_rej} with cornea for training, "
          f"{n_rej} without cornea set aside as reject examples; black box filled in {sum(r['black_box'] for r in rows)}")


if __name__ == "__main__":
    main()
