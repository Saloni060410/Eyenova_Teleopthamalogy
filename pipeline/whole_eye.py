"""Eye photo check: one eye at a time (left, then right), the whole eye with its eyelids.

This is the zoomed-out photo, taken without going as close as the anterior
close-up. The same eye-finding model and rules as the anterior photo run on it,
with the "whole_eye" values from rules_config.json, plus two checks of its own:
the whole eye is in the photo (the white of the eye is not cut off at the
photo edge), and the patient looks straight (the cornea sits in the middle of
the visible white).

The app cannot tell a left eye from a right eye; the health worker picks
"Take left" or "Take right". webapp/step2/wholeeye.js is the phone copy of this file.
"""
import numpy as np

import rules


def merged_config(cfg):
    r = dict(cfg)
    r.update({k: v for k, v in cfg["whole_eye"].items() if k != "messages"})
    r["messages"] = {**cfg["messages"], **cfg["whole_eye"]["messages"]}
    return r


def white_extent(p):
    """The visible white's box, and which way the eye lies (0: across, x; 1: up-down, y)."""
    pts = np.argwhere(p.masks["conjunctiva"])            # rows (y), cols (x)
    if len(pts) == 0:
        return None, 0
    y0, x0 = pts.min(0)
    y1, x1 = pts.max(0)
    return (x0, y0, x1, y1), 0 if x1 - x0 >= y1 - y0 else 1


def check_whole_eye(bgr, finder, fit_cornea, cfg, final=True):
    r = merged_config(cfg)
    masks, confidence = finder(bgr)
    p = rules.Photo(bgr, masks, fit_cornea(masks["cornea"]), confidence)
    box, axis = white_extent(p)

    def distance():
        lo, hi = r["cornea_width_frac"]
        fr = round(p.cornea["major"] / max(p.w, p.h), 3)
        if fr < lo:
            return False, "too_far", fr
        if fr > hi:
            return False, "too_close", fr
        return True, None, fr

    def in_frame():
        """Both ends of the white, along the eye's long side, stay off the photo edge."""
        if box is None:
            return True, None, None
        size = p.w if axis == 0 else p.h
        lo, hi = box[axis], box[axis + 2]
        m = round(min(lo, size - 1 - hi) / size, 3)
        return m >= r["min_edge_margin"], "cut_off", m

    def gaze():
        """Where the cornea sits between the ends of the visible white, along the eye's long side."""
        if box is None:
            return True, None, 0.5
        lo, hi = box[axis], box[axis + 2]
        c = p.cornea["cx"] if axis == 0 else p.cornea["cy"]
        t = round(float((c - lo) / max(hi - lo, 1)), 3)
        a, b = r["gaze_centre"]
        return a <= t <= b, "not_straight", t

    checks = [
        ("eye_found", lambda: rules.eye_found(p, r)), ("looks_like_eye", lambda: rules.looks_like_eye(p, r)), ("distance", distance), ("in_frame", in_frame),
        ("resolution", lambda: rules.resolution(p, r)), ("position", lambda: rules.position(p, r)),
        ("straight", lambda: rules.straight(p, r)), ("gaze", gaze), ("eyelid", lambda: rules.eyelid(p, r)),
        ("focus", lambda: rules.focus(p, r)), ("brightness", lambda: rules.brightness(p, r)),
        ("washed_out", lambda: rules.washed_out(p, r)), ("shadow", lambda: rules.shadow(p, r)),
        ("glare", lambda: rules.glare(p, r)), ("colour", lambda: rules.colour(p, r)),
    ]
    results, problems = {}, []
    for name, fn in checks:
        if name == "resolution" and not final:
            continue
        ok, key, value = fn()
        results[name] = value
        if not ok:
            problems.append((name, r["messages"][key]))
            if name in ("eye_found", "looks_like_eye"):
                break
    return {"passed": not problems, "message": problems[0][1] if problems else "Photo OK.",
            "results": results, "problems": problems}
