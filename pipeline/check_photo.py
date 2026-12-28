"""Step 2 full pipeline: photo -> eye-finding model -> cornea oval -> rules -> PASS, or the first message plus every failing rule.

Uses the exported ONNX model (the same file the phone will run), so results
here match the phone.

    python pipeline/check_photo.py --model eye_finder.onnx --lens 30 photo1.jpg photo2.jpg
    python pipeline/check_photo.py --model eye_finder.onnx --lens 30 --csv results.csv photos/*.jpg
    python pipeline/check_photo.py --model eye_finder.onnx --photo eye left_eye.jpg   # eye photo (one eye, whole eye with eyelids)
"""
import argparse, csv, json, os, sys

import cv2
import numpy as np
import onnxruntime as ort

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rules import Photo, run_rules
from whole_eye import check_whole_eye

CLASSES = ("conjunctiva", "cornea", "pupil")
HERE = os.path.dirname(os.path.abspath(__file__))


class EyeFinder:
    """Runs the ONNX model and returns the three masks at the photo's own size."""

    def __init__(self, model_path, width=384, height=288):
        self.sess = ort.InferenceSession(model_path, providers=["CPUExecutionProvider"])
        self.W, self.H = width, height

    def __call__(self, bgr):
        h, w = bgr.shape[:2]
        s = min(self.W / w, self.H / h)
        nw, nh = round(w * s), round(h * s)
        px, py = (self.W - nw) // 2, (self.H - nh) // 2
        canvas = np.zeros((self.H, self.W, 3), np.uint8)
        canvas[py:py + nh, px:px + nw] = cv2.resize(bgr, (nw, nh), interpolation=cv2.INTER_AREA)
        rgb = cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB).astype(np.float32)
        prob = self.sess.run(None, {"rgb": rgb.transpose(2, 0, 1)[None]})[0][0]  # 3 x H x W, 0-1
        prob = prob[:, py:py + nh, px:px + nw]
        prob = np.stack([cv2.resize(p, (w, h), interpolation=cv2.INTER_LINEAR) for p in prob])
        masks = {c: prob[i] > 0.5 for i, c in enumerate(CLASSES)}
        confidence = float(prob[1][masks["cornea"]].mean()) if masks["cornea"].any() else 0.0
        return masks, confidence


def fit_cornea(mask):
    """Fit an oval to the biggest cornea blob. Edge points on the photo border are left out,
    because there the cornea is cut off by the frame, not ending."""
    h, w = mask.shape
    cs, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    if not cs:
        return None
    c = max(cs, key=cv2.contourArea)
    p = c[:, 0, :]
    keep = (p[:, 0] > 2) & (p[:, 0] < w - 3) & (p[:, 1] > 2) & (p[:, 1] < h - 3)
    pts = p[keep] if keep.sum() >= 20 else p
    if len(pts) < 5:
        return None
    (cx, cy), (a, b), angle = cv2.fitEllipse(pts.reshape(-1, 1, 2).astype(np.float32))
    major, minor = max(a, b), min(a, b)
    if a < b:  # keep the angle pointing along the long axis
        angle += 90
    return {"cx": cx, "cy": cy, "major": major, "minor": minor, "angle": angle}


def check_photo(bgr, finder, cfg, lens, final=True):
    masks, confidence = finder(bgr)
    cornea = fit_cornea(masks["cornea"])
    passed, message, results, problems = run_rules(Photo(bgr, masks, cornea, confidence), cfg, lens, final)
    return {"passed": passed, "message": message, "results": results, "problems": problems}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("photos", nargs="+")
    ap.add_argument("--model", required=True, help="eye_finder.onnx from training/export_onnx.py")
    ap.add_argument("--photo", default="anterior", choices=["anterior", "eye"], help="anterior close-up, or eye photo (one eye with its eyelids)")
    ap.add_argument("--lens", choices=["10", "20", "25", "30", "40", "50"], help="macro lens power in dioptres (anterior photo)")
    ap.add_argument("--config", default=os.path.join(HERE, "rules_config.json"))
    ap.add_argument("--csv", help="also save one row per photo here")
    args = ap.parse_args()
    if args.photo == "anterior" and not args.lens:
        ap.error("--lens is needed for the anterior photo")

    cfg = json.load(open(args.config))
    finder = EyeFinder(args.model)
    rows = []
    for path in args.photos:
        bgr = cv2.imread(path, cv2.IMREAD_COLOR)  # applies the photo's EXIF rotation
        if bgr is None:
            print(f"{path}: could not read")
            continue
        r = check_photo(bgr, finder, cfg, args.lens) if args.photo == "anterior" else check_whole_eye(bgr, finder, fit_cornea, cfg)
        print(f"{os.path.basename(path)}: {'PASS' if r['passed'] else 'RETAKE'} - {r['message']}  {json.dumps(r['results'])}")
        for name, text in r["problems"][1:]:
            print(f"    also failed {name}: {text}")
        rows.append({"photo": os.path.basename(path), "passed": r["passed"], "message": r["message"],
                     "failed_rules": " ".join(n for n, _ in r["problems"]), **r["results"]})
    if args.csv and rows:
        keys = list(dict.fromkeys(k for row in rows for k in row))
        with open(args.csv, "w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=keys)
            w.writeheader()
            w.writerows(rows)


if __name__ == "__main__":
    main()
