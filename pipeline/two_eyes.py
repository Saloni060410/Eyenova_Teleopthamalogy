"""Eye photo check: a close-up of both eyes only (no whole face).

The photo is split in two along its long side, so each half holds one eye
(side by side when the phone is sideways, one above the other when it is
upright). The same eye-finding model and rules as the anterior photo run on
each half, plus checks on the pair: distance, centring, level and gaze.
A whole-face photo fails as "move closer", because the eyes are too small.

Thresholds: "whole_eye" in rules_config.json, which replaces the anterior
values it names. webapp/step2/wholeeye.js is the phone copy of this file.
"""
import numpy as np

import rules


def halves(bgr):
    """Two halves along the long side, with each half's top-left corner in the photo."""
    h, w = bgr.shape[:2]
    if w >= h:
        return [(bgr[:, : w // 2], (0, 0)), (bgr[:, w // 2:], (w // 2, 0))], 0   # axis 0 = x
    return [(bgr[: h // 2], (0, 0)), (bgr[h // 2:], (0, h // 2))], 1             # axis 1 = y


def merged_config(cfg):
    r = dict(cfg)
    r.update({k: v for k, v in cfg["whole_eye"].items() if k != "messages"})
    r["messages"] = {**cfg["messages"], **cfg["whole_eye"]["messages"]}
    return r


def each(eyes, rule, r):
    """Run an anterior rule on both eyes; values for both, and the first eye that fails gives the message."""
    out = [rule(p, r) for p, _ in eyes]
    values = [o[2] for o in out]
    for ok, key, _ in out:
        if not ok:
            return False, key, values
    return True, None, values


def check_two_eyes(bgr, finder, fit_cornea, cfg, final=True):
    r = merged_config(cfg)
    H, W = bgr.shape[:2]
    parts, axis = halves(bgr)
    eyes = []
    for half, off in parts:
        masks, confidence = finder(half)
        eyes.append((rules.Photo(half, masks, fit_cornea(masks["cornea"]), confidence), off))
    centres = [(p.cornea["cx"] + ox, p.cornea["cy"] + oy) if p.cornea else None for p, (ox, oy) in eyes]

    def found():
        return each(eyes, rules.eye_found, r)

    def distance():
        lo, hi = r["cornea_width_frac"]
        fr = [round(p.cornea["major"] / max(W, H), 3) for p, _ in eyes]
        if min(fr) < lo:
            return False, "too_far", fr
        if max(fr) > hi:
            return False, "too_close", fr
        return True, None, fr

    def resolution():
        px = min(p.cornea["major"] for p, _ in eyes)
        return px >= r["min_cornea_px"], "low_resolution", round(px)

    def position():
        lo, hi = r["centre_box"]
        x = (centres[0][0] + centres[1][0]) / 2 / W
        y = (centres[0][1] + centres[1][1]) / 2 / H
        for v, low, high in ((x, "move_left", "move_right"), (y, "move_up", "move_down")):
            if v < lo:
                return False, low, [round(x, 3), round(y, 3)]
            if v > hi:
                return False, high, [round(x, 3), round(y, 3)]
        return True, None, [round(x, 3), round(y, 3)]

    def level():
        a, b = centres
        along, across = abs(b[axis] - a[axis]), abs(b[1 - axis] - a[1 - axis])
        t = across / max(along, 1)
        return t <= r["max_tilt"], "tilted", round(t, 3)

    def gaze():
        """Where the cornea sits between the ends of the visible white, along the eye's long axis."""
        ts = []
        for p, _ in eyes:
            pts = np.argwhere(p.masks["conjunctiva"])        # rows (y), cols (x)
            col = 1 - axis                                   # x is column 1, y is column 0
            if len(pts) == 0:
                ts.append(0.5)
                continue
            lo, hi = pts[:, col].min(), pts[:, col].max()
            c = p.cornea["cx"] if axis == 0 else p.cornea["cy"]
            ts.append(round(float((c - lo) / max(hi - lo, 1)), 3))
        lo, hi = r["gaze_centre"]
        return all(lo <= t <= hi for t in ts), "not_straight", ts

    checks = [
        ("eye_found", found), ("distance", distance), ("resolution", resolution),
        ("position", position), ("level", level),
        ("straight", lambda: each(eyes, rules.straight, r)), ("gaze", gaze),
        ("eyelid", lambda: each(eyes, rules.eyelid, r)), ("focus", lambda: each(eyes, rules.focus, r)),
        ("brightness", lambda: each(eyes, rules.brightness, r)), ("washed_out", lambda: each(eyes, rules.washed_out, r)),
        ("shadow", lambda: each(eyes, rules.shadow, r)), ("glare", lambda: each(eyes, rules.glare, r)),
        ("colour", lambda: each(eyes, rules.colour, r)),
    ]
    results, problems = {}, []
    for name, fn in checks:
        if name == "resolution" and not final:
            continue
        ok, key, value = fn()
        results[name] = value
        if not ok:
            problems.append((name, r["messages"][key]))
            if name == "eye_found":
                break
    return {"passed": not problems, "message": problems[0][1] if problems else "Photo OK.",
            "results": results, "problems": problems}
