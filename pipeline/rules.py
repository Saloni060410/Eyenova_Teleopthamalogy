"""Step 2 photo rules: everything except finding the eye.

Each rule looks at the photo, the model's masks and the fitted cornea oval,
and returns (passed, message_key, value). Rules run in a fixed order. Every
rule is run and every failing one is listed; the first one that fails gives the
main message the health worker sees, so "move closer" comes before "too dark",
and so on.

Thresholds live in rules_config.json. They are starting values to tune on
real iPhone + macro lens photos.
"""
import cv2
import numpy as np


class Photo:
    """One photo plus everything the rules need, at the photo's full resolution."""

    def __init__(self, bgr, masks, cornea, confidence):
        self.bgr = bgr
        self.gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
        self.h, self.w = self.gray.shape
        self.masks = masks          # dict of bool arrays: conjunctiva, cornea, pupil
        self.cornea = cornea        # dict cx, cy, major, minor, angle, or None
        self.confidence = confidence
        self._oval = None

    def oval(self):
        """Filled cornea oval (the whole cornea, also the part under a lid or off the photo edge)."""
        if self._oval is None:
            c = self.cornea
            self._oval = np.zeros((self.h, self.w), np.uint8)
            cv2.ellipse(self._oval, (round(c["cx"]), round(c["cy"])),
                        (round(c["major"] / 2), round(c["minor"] / 2)), c["angle"], 0, 360, 1, -1)
            self._oval = self._oval.astype(bool)
        return self._oval

    def iris(self):
        """Cornea oval without the pupil: where brightness, washed-out, shadow and glare are measured."""
        return self.oval() & ~self.masks["pupil"]


# ---------------------------------------------------------------- the rules

def eye_found(p, cfg):
    """Reject photos with no proper cornea (laptops, phones, faces, closed eyes)."""
    r = cfg["eye_found"]
    area = p.masks["cornea"].sum() / (p.h * p.w)
    ok = p.cornea is not None and area >= r["min_cornea_area_frac"] and p.confidence >= r["min_confidence"]
    return ok, "eye_found", {"cornea_area_frac": round(float(area), 4), "confidence": round(p.confidence, 3)}


def white_sides(p):
    """Share of white-of-eye pixels just outside the cornea, on both sides.

    Looks in a band on each side of the cornea (1.05 to 1.6 radii out, one radius
    wide), left/right and up/down. The weaker side of a pair counts; the better
    pair wins. A band that falls off the photo cannot be judged and counts as 1.
    """
    c, h, w = p.cornea, p.h, p.w
    r, conj = c["major"] / 2, p.masks["conjunctiva"]

    def band(dx, dy):
        x0, x1 = (c["cx"] + dx * r * 1.05, c["cx"] + dx * r * 1.6) if dx else (c["cx"] - r * 0.5, c["cx"] + r * 0.5)
        y0, y1 = (c["cy"] + dy * r * 1.05, c["cy"] + dy * r * 1.6) if dy else (c["cy"] - r * 0.5, c["cy"] + r * 0.5)
        x0, x1 = sorted((x0, x1))
        y0, y1 = sorted((y0, y1))
        X0, X1, Y0, Y1 = max(0, int(x0)), min(w, int(x1)), max(0, int(y0)), min(h, int(y1))
        if X1 <= X0 or Y1 <= Y0:
            return 1.0
        return float(conj[Y0:Y1, X0:X1].mean())

    return max(min(band(-1, 0), band(1, 0)), min(band(0, -1), band(0, 1)))


def looks_like_eye(p, cfg):
    """Parts a real eye has and a round object (coin, cap, button, clock) does not:
    a pupil inside the cornea, near its centre, and white of the eye on both sides."""
    r = cfg["looks_like_eye"]
    oval = p.oval()
    pupil = p.masks["pupil"] & oval
    frac = pupil.sum() / max(oval.sum(), 1)
    if pupil.any():
        ys, xs = np.nonzero(pupil)
        off = float(np.hypot(xs.mean() - p.cornea["cx"], ys.mean() - p.cornea["cy"]) / p.cornea["major"])
    else:
        off = 1.0
    white = white_sides(p)
    ok = frac >= r["min_pupil_frac"] and off <= r["max_pupil_offset"] and white >= r["min_white_sides"]
    return ok, "not_an_eye", {"pupil": round(float(frac), 3), "pupil_offset": round(off, 3), "white_sides": round(white, 3)}


def distance(p, cfg, lens):
    """Cornea width as a share of the photo's long side tells the distance for this lens.

    The long side, so the answer is the same whether the phone is held upright or sideways.
    """
    lo, hi = cfg["lenses"][lens]["cornea_width_frac"]
    frac = p.cornea["major"] / max(p.w, p.h)
    if frac < lo:
        return False, "too_far", round(frac, 3)
    if frac > hi:
        return False, "too_close", round(frac, 3)
    return True, None, round(frac, 3)


def resolution(p, cfg):
    """Cornea at least min_cornea_px pixels wide in the final photo."""
    px = p.cornea["major"]
    return px >= cfg["min_cornea_px"], "low_resolution", round(px)


def position(p, cfg):
    """Cornea centre inside the centre box of the photo (centre_box, both ways)."""
    lo, hi = cfg["centre_box"]
    x, y = p.cornea["cx"] / p.w, p.cornea["cy"] / p.h
    # Back camera, no mirroring: an eye left of centre in the picture means move the phone left.
    if x < lo:
        return False, "move_left", round(x, 3)
    if x > hi:
        return False, "move_right", round(x, 3)
    if y < lo:
        return False, "move_up", round(y, 3)
    if y > hi:
        return False, "move_down", round(y, 3)
    return True, None, [round(x, 3), round(y, 3)]


def straight(p, cfg):
    """A cornea seen straight on is round; a turned eye or tilted phone makes it an oval."""
    roundness = p.cornea["minor"] / p.cornea["major"]
    return roundness >= cfg["min_roundness"], "not_straight", round(roundness, 3)


def eyelid(p, cfg):
    """At least min_visible_cornea of the cornea visible.

    First guess, to verify on real photos: the eye opening is taken as the
    convex outline of the conjunctiva (the visible white), so the part of the
    cornea oval outside it counts as covered by a lid. A lid arches, so this
    leans towards calling the cornea covered.
    """
    conj = p.masks["conjunctiva"].astype(np.uint8)
    pts = cv2.findNonZero(conj)
    oval = p.oval()
    if pts is None:
        return False, "eyelid", 0.0
    opening = np.zeros_like(conj)
    cv2.fillConvexPoly(opening, cv2.convexHull(pts), 1)
    visible = (oval & opening.astype(bool)).sum() / max(oval.sum(), 1)
    return visible >= cfg["min_visible_cornea"], "eyelid", round(float(visible), 3)


def focus(p, cfg):
    """Sharpness of the cornea edge (limbus): Laplacian variance in a ring around the oval.

    The ring is resized so the cornea is always the same width, so the number
    does not change with photo resolution or distance.
    """
    f = cfg["focus"]
    c = p.cornea
    s = f["cornea_width_px"] / c["major"]
    small = cv2.resize(p.gray, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    ring = np.zeros_like(small)
    centre = (round(c["cx"] * s), round(c["cy"] * s))
    for k, val in ((f["ring"][1], 1), (f["ring"][0], 0)):
        cv2.ellipse(ring, centre, (round(c["major"] * s * k / 2), round(c["minor"] * s * k / 2)), c["angle"], 0, 360, val, -1)
    lap = cv2.Laplacian(small, cv2.CV_64F)
    v = float(lap[ring > 0].var()) if (ring > 0).any() else 0.0
    return v >= f["min_laplacian_var"], "focus", round(v, 1)


def brightness(p, cfg):
    """Average brightness of the eye (cornea and white), leaving out the pupil."""
    region = (p.oval() | p.masks["conjunctiva"]) & ~p.masks["pupil"]
    m = float(p.gray[region].mean()) if region.any() else 0.0
    lo, hi = cfg["brightness_range"]
    if m < lo:
        return False, "too_dark", round(m, 1)
    if m > hi:
        return False, "too_bright", round(m, 1)
    return True, None, round(m, 1)


def washed_out(p, cfg):
    """No more than washed_out.max_frac of the cornea washed out (near white)."""
    r, region = cfg["washed_out"], p.iris()
    frac = float((p.gray[region] >= r["level"]).mean()) if region.any() else 0.0
    return frac <= r["max_frac"], "too_bright", round(frac, 3)


def shadow(p, cfg):
    """No more than shadow.max_frac of the cornea in deep shadow."""
    r, region = cfg["shadow"], p.iris()
    frac = float((p.gray[region] <= r["level"]).mean()) if region.any() else 0.0
    return frac <= r["max_frac"], "too_dark", round(frac, 3)


def glare(p, cfg):
    """Bright white reflections on the cornea: no more than glare.max_frac of it."""
    r, region = cfg["glare"], p.oval()
    hsv = cv2.cvtColor(p.bgr, cv2.COLOR_BGR2HSV)
    spot = (hsv[..., 2] >= r["level"]) & (hsv[..., 1] <= r["max_saturation"])
    frac = float(spot[region].mean()) if region.any() else 0.0
    return frac <= r["max_frac"], "glare", round(frac, 3)


def colour(p, cfg):
    """The white of the eye should look neutral; a yellow or blue cast means a tinted bulb.

    Uses the brighter half of the white (skips red vessels) and checks only
    the yellow-blue axis, because a red eye is a finding, not a colour fault.
    """
    white = p.masks["conjunctiva"] & ~p.oval()
    if white.sum() < 100:
        return True, None, None  # not enough white visible to judge
    lab = cv2.cvtColor(p.bgr, cv2.COLOR_BGR2LAB)
    L, b = lab[..., 0][white], lab[..., 2][white].astype(np.float32) - 128
    b_mean = float(b[L >= np.median(L)].mean())
    return abs(b_mean) <= cfg["colour"]["max_abs_b"], "colour", round(b_mean, 1)


# Fixed order: find the eye, frame it, then image quality.
RULES = [
    ("eye_found", eye_found),
    ("looks_like_eye", looks_like_eye),
    ("distance", distance),
    ("resolution", resolution),
    ("position", position),
    ("straight", straight),
    ("eyelid", eyelid),
    ("focus", focus),
    ("brightness", brightness),
    ("washed_out", washed_out),
    ("shadow", shadow),
    ("glare", glare),
    ("colour", colour),
]


def run_rules(p, cfg, lens, final=True):
    """Run every rule. Returns (passed, message, results, problems).

    final=False is for the live camera preview: it skips the resolution check,
    because the preview is lower resolution than the photo.
    The message is from the first failing rule (rules are in order of what to
    fix first); problems lists every failing rule as (rule, message), so the
    worker can see everything that is wrong at once; results holds every value
    measured, for tuning. If no eye is found, or it does not look like an eye,
    nothing else is measured.
    """
    results, problems = {}, []
    for name, rule in RULES:
        if name == "resolution" and not final:
            continue
        ok, key, value = rule(p, cfg, lens) if name == "distance" else rule(p, cfg)
        results[name] = value
        if not ok:
            problems.append((name, cfg["messages"][key]))
            if name in ("eye_found", "looks_like_eye"):
                break
    message = problems[0][1] if problems else "Photo OK."
    return not problems, message, results, problems
